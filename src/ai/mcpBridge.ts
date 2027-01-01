import { aiOffered } from 'src/app/aiAccess';
import { isReadOnly } from 'src/app/documentAccess';
import { documentRevision, STALE_REVISION_PROBLEM } from 'src/app/documentRevision';
import type { OperationsCheck } from 'src/app/operations';
import type { Application } from 'src/app/types';
import type { McpProposalDiagnostic, McpSessionSummary, McpTabRequest } from 'src/shared/mcp';
import { chatFor } from './chat';
import { inspectAppSnapshot } from './mcpInspect';
import { readOperation, type ProposedOperation } from './operations';

const POLL_WAIT_MS = 20_000;
const RETRY_DELAY_MS = 1_000;

export interface McpConnectionState {
    status: 'disconnected' | 'connecting' | 'connected';
    session?: McpSessionSummary;
    /** Returned once on pairing so the user can copy it into their external assistant. */
    token?: string;
    endpoint?: string;
    error?: string;
}

export interface McpBridgeDeps {
    getState: () => Application;
    checkOperations: (params: {
        documentId: string;
        operations: ProposedOperation[];
        revision?: string;
    }) => OperationsCheck;
    /** Opens the chat, where a proposal waits for review. */
    showChat: () => void;
}

const PAIRING_ENDED = 'The pairing ended. Pair this tab again to reconnect.';

function errorMessageForCode(code?: string): string {
    switch (code) {
        case 'AI_OFF':
            return 'AI is turned off for this workspace.';
        case 'FORBIDDEN':
        case 'NOT_FOUND':
            return 'You no longer have access to this document.';
        case 'TOKEN_EXPIRED':
            return 'The pairing token expired. Pair this tab again to reconnect.';
        case 'TOO_MANY_SESSIONS':
            return 'Too many paired sessions are open. Disconnect one and try again.';
        default:
            return 'Could not connect to the MCP server.';
    }
}

/**
 * Local, tab-scoped bridge between one paired editor document and `/api/mcp/sessions`.
 * Never stores tokens or proposals in shared Yjs state, deduplicates delivered requests,
 * and revokes the session on tab unload (`pagehide`).
 */
export class McpBridge {
    private state: McpConnectionState = { status: 'disconnected' };
    private listeners = new Set<() => void>();
    private controller?: AbortController;
    private deps?: McpBridgeDeps;
    private documentId: string;
    private handledRequests = new Set<string>();
    private removeUnload?: () => void;

    constructor(documentId: string) {
        this.documentId = documentId;
    }

    getSnapshot = () => this.state;

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);

        return () => this.listeners.delete(listener);
    };

    private publish(next: McpConnectionState) {
        this.state = next;
        this.listeners.forEach((listener) => listener());
    }

    async connect(clientName: string, deps: McpBridgeDeps): Promise<boolean> {
        if (this.state.status === 'connecting' || this.state.status === 'connected') {
            return true;
        }

        this.deps = deps;
        this.publish({ status: 'connecting' });

        try {
            const response = await fetch('/api/mcp/sessions', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    documentId: this.documentId,
                    clientName: clientName.trim() || undefined
                })
            });

            if (!response.ok) {
                const body = (await response.json().catch(() => ({}))) as { code?: string };
                this.publish({ status: 'disconnected', error: errorMessageForCode(body.code) });

                return false;
            }

            const { session, token, endpoint } = (await response.json()) as {
                session: McpSessionSummary;
                token: string;
                endpoint: string;
            };
            const controller = new AbortController();

            this.controller = controller;
            this.handledRequests.clear();
            this.installUnload(session.id);
            this.publish({
                status: 'connected',
                session,
                token,
                endpoint: new URL(endpoint, window.location.origin).toString()
            });
            void this.pollLoop(session, controller.signal);

            return true;
        } catch {
            this.publish({
                status: 'disconnected',
                error: 'Could not reach the server to pair this tab.'
            });

            return false;
        }
    }

    private end(error?: string) {
        this.controller?.abort();
        this.controller = undefined;
        this.removeUnload?.();
        this.removeUnload = undefined;
        this.publish({ status: 'disconnected', ...(error ? { error } : {}) });
    }

    disconnect = (error?: string) => {
        const sessionId = this.state.session?.id;

        this.end(error);

        if (sessionId) {
            void fetch(`/api/mcp/sessions/${encodeURIComponent(sessionId)}`, {
                method: 'DELETE',
                keepalive: true
            }).catch(() => {});
        }
    };

    private installUnload(sessionId: string) {
        this.removeUnload?.();
        // Not `beforeunload`: the person may still choose to stay on the page.
        const revokeOnClose = () => {
            navigator.sendBeacon(`/api/mcp/sessions/${encodeURIComponent(sessionId)}/close`);
            // The browser may bring this page back from its cache.
            this.end(PAIRING_ENDED);
        };

        window.addEventListener('pagehide', revokeOnClose);
        this.removeUnload = () => window.removeEventListener('pagehide', revokeOnClose);
    }

    /** Whether the person is still signed in and on the paired document. */
    private showsDocument() {
        const state = this.deps?.getState();

        return state?.account.kind === 'signedIn' && state.currentDocumentId === this.documentId;
    }

    private async pollLoop(session: McpSessionSummary, signal: AbortSignal) {
        while (!signal.aborted) {
            if (!this.showsDocument()) {
                this.disconnect();

                return;
            }

            try {
                const response = await fetch(
                    `/api/mcp/sessions/${encodeURIComponent(session.id)}/poll`,
                    {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ waitMs: POLL_WAIT_MS }),
                        signal
                    }
                );

                if (signal.aborted) {
                    return;
                }

                if (!response.ok) {
                    const body = (await response.json().catch(() => ({}))) as { code?: string };
                    if (
                        response.status === 401 ||
                        response.status === 403 ||
                        response.status === 404 ||
                        response.status === 410
                    ) {
                        // With AI off the server keeps the session, so end it there too.
                        this.disconnect(
                            response.status === 403 || body.code === 'TOKEN_EXPIRED'
                                ? errorMessageForCode(body.code)
                                : PAIRING_ENDED
                        );

                        return;
                    }
                    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
                    continue;
                }

                const { request } = (await response.json()) as { request: McpTabRequest | null };
                // The person may have left the document while the poll waited.
                if (request && this.showsDocument()) {
                    await this.handleRequest(session, request, signal);
                }
            } catch {
                if (signal.aborted) {
                    return;
                }
                await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
            }
        }
    }

    async canAccept(proposalId: string): Promise<boolean> {
        const { session } = this.state;
        const signal = this.controller?.signal;
        if (!session || !signal) {
            return false;
        }

        const response = await fetch(
            `/api/mcp/sessions/${encodeURIComponent(session.id)}/authorize`,
            {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ proposalId }),
                signal
            }
        ).catch(() => undefined);
        const state = this.deps?.getState();
        const document = state?.documents[this.documentId];

        return (
            response?.status === 204 &&
            !signal.aborted &&
            state?.account.kind === 'signedIn' &&
            state.currentDocumentId === this.documentId &&
            !!document &&
            !document.locked &&
            !document.deleted &&
            !isReadOnly(state) &&
            aiOffered(state)
        );
    }

    private async handleRequest(
        session: McpSessionSummary,
        request: McpTabRequest,
        signal: AbortSignal
    ) {
        if (this.handledRequests.has(request.id)) {
            return;
        }
        this.handledRequests.add(request.id);

        const deps = this.deps;
        if (!deps) {
            return;
        }

        const respond = (body: object) =>
            fetch(
                `/api/mcp/sessions/${encodeURIComponent(session.id)}/responses/${encodeURIComponent(request.id)}`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(body),
                    signal
                }
            );

        try {
            if (request.tool === 'inspect_app') {
                const snapshot = inspectAppSnapshot(deps.getState(), this.documentId, {
                    scope: request.input.scope
                });
                await respond(snapshot);

                return;
            }

            if (request.tool === 'propose_changes') {
                const parsed: ProposedOperation[] = [];
                const diagnostics: McpProposalDiagnostic[] = [];

                request.input.operations.forEach((raw, index) => {
                    try {
                        parsed.push(readOperation(raw));
                    } catch (error) {
                        diagnostics.push({
                            operation: index + 1,
                            problem: error instanceof Error ? error.message : 'Invalid operation.'
                        });
                    }
                });

                if (diagnostics.length > 0) {
                    await respond({ status: 'invalid', diagnostics });

                    return;
                }

                if (deps.getState().documents[this.documentId]?.locked) {
                    await respond({
                        status: 'invalid',
                        diagnostics: [{ problem: 'The document is locked in Reactor.' }]
                    });

                    return;
                }

                const check = deps.checkOperations({
                    documentId: this.documentId,
                    operations: parsed,
                    revision: request.input.revision
                });

                if (!check.valid) {
                    await respond({
                        status: check.problem === STALE_REVISION_PROBLEM ? 'stale' : 'invalid',
                        diagnostics: [
                            {
                                problem: check.problem,
                                ...(check.operation !== undefined
                                    ? { operation: check.operation + 1 }
                                    : {})
                            }
                        ]
                    });

                    return;
                }

                const proposalId = request.id;
                const chat = chatFor(this.documentId);
                const staged = chat.receiveProposal({
                    proposalId,
                    prompt: request.input.summary ?? `${session.clientName} proposal`,
                    operations: parsed,
                    revision: request.input.revision,
                    model: session.clientName
                });

                if (!staged.ok) {
                    await respond({
                        status: 'invalid',
                        diagnostics: [{ problem: staged.problem }]
                    });

                    return;
                }

                deps.showChat();

                const delivered = await respond({
                    status: 'pending',
                    proposalId,
                    revision: request.input.revision
                }).catch(() => undefined);

                if (!delivered?.ok) {
                    chat.withdrawProposal(proposalId);
                }

                return;
            }

            if (request.tool === 'proposal_status') {
                const currentRevision = documentRevision(deps.getState(), this.documentId);
                const status = chatFor(this.documentId).proposalStatus(
                    request.input.proposalId,
                    currentRevision
                );
                await respond(status);
            }
        } catch (error) {
            if (!signal.aborted) {
                await respond({
                    error: error instanceof Error ? error.message : 'Request failed.'
                }).catch(() => {});
            }
        }
    }
}

const bridges = new Map<string, McpBridge>();

export const mcpBridgeFor = (documentId: string) => {
    let bridge = bridges.get(documentId);

    if (!bridge) {
        bridge = new McpBridge(documentId);
        bridges.set(documentId, bridge);
    }

    return bridge;
};
