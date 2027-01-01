import type { BatchResult, OperationsCheck } from 'src/app/operations';
import { STALE_REVISION_PROBLEM } from 'src/app/documentRevision';
import type { AiScope } from 'src/shared/aiScope';
import type { McpProposalStatusResult } from 'src/shared/mcp';
import type { ProposedOperation } from './operations';
import { propose, type ProposalResult, type Send } from './client';

export type Proposal = Extract<ProposalResult, { kind: 'proposed' }>;

export interface ChatTurn {
    id: number;
    prompt: string;
    status: 'proposing' | 'proposed' | 'accepted' | 'discarded' | 'cancelled' | 'failed';
    operations: ProposedOperation[];
    messages: string[];
    /** Opaque document-session revision captured at inspection. */
    revision?: string;
    /** Present for proposals delivered by a paired external MCP assistant. */
    proposalId?: string;
    proposal?: Proposal;
    problem?: string;
    repairing?: string;
}

interface ChatState {
    draft: string;
    turns: ChatTurn[];
    problem?: string;
}

const sessions = new Map<string, Chat>();

/** IDs each accepted MCP proposal created; they outlive its chat, which closing or New chat ends. */
const appliedProposals = new Map<string, Map<string, Record<string, string>>>();

/** Only the current pairing may review or look up its proposals. */
export function endPairing(documentId: string) {
    appliedProposals.delete(documentId);
    const chat = sessions.get(documentId);
    const last = chat?.getSnapshot().turns.at(-1);
    if (last?.proposalId) {
        chat?.withdrawProposal(last.proposalId);
    }
}

/** A local conversation, never saved or shared. It survives moving its panel between docks. */
export class Chat {
    private state: ChatState = { draft: '', turns: [] };
    private listeners = new Set<() => void>();
    private request?: AbortController;
    private nextId = 0;
    private readers = 0;
    private documentId: string;

    constructor(documentId: string) {
        this.documentId = documentId;
    }

    getSnapshot = () => this.state;
    subscribe = (listener: () => void) => {
        this.listeners.add(listener);

        return () => this.listeners.delete(listener);
    };

    /** Docking remounts the panel in the same commit; closing leaves no reader and aborts it. */
    retain = (onClose?: () => void) => {
        this.readers++;

        return () => {
            this.readers--;
            queueMicrotask(() => {
                if (this.readers === 0) {
                    this.request?.abort();
                    if (sessions.get(this.documentId) === this) {
                        sessions.delete(this.documentId);
                    }
                    onClose?.();
                }
            });
        };
    };

    private publish(state: ChatState) {
        this.state = state;
        this.listeners.forEach((listener) => listener());
    }

    private update(id: number, change: (turn: ChatTurn) => ChatTurn) {
        this.publish({
            ...this.state,
            turns: this.state.turns.map((turn) => (turn.id === id ? change(turn) : turn))
        });
    }

    setDraft = (draft: string) => this.publish({ ...this.state, draft, problem: undefined });
    setProblem = (problem: string) => this.publish({ ...this.state, problem });

    async send({
        context,
        scope,
        revision,
        check,
        reservedKeys,
        send
    }: {
        context: object;
        scope?: AiScope;
        /** Opaque document-session revision captured at inspection. */
        revision?: string;
        reservedKeys?: readonly string[];
        check: (operations: ProposedOperation[]) => OperationsCheck;
        send?: Send;
    }) {
        const prompt = this.state.draft.trim();
        const last = this.state.turns.at(-1);

        if (!prompt || last?.status === 'proposing' || last?.status === 'proposed') {
            return;
        }
        const controller = new AbortController();
        const id = ++this.nextId;

        this.request = controller;
        this.publish({
            draft: '',
            turns: [
                ...this.state.turns,
                {
                    id,
                    prompt,
                    status: 'proposing',
                    operations: [],
                    messages: [],
                    revision
                }
            ]
        });
        const result = await propose({
            send,
            documentId: this.documentId,
            request: { task: 'edit', prompt, context, ...(scope ? { scope } : {}) },
            check,
            reservedKeys,
            signal: controller.signal,
            onEvent: (event) =>
                this.update(id, (turn) => {
                    if (turn.status !== 'proposing') {
                        return turn;
                    }
                    switch (event.type) {
                        case 'operation':
                            return { ...turn, operations: [...turn.operations, event.operation] };
                        case 'message':
                            return { ...turn, messages: [...turn.messages, event.text] };
                        case 'repairing':
                            return { ...turn, operations: [], repairing: event.problem };
                    }
                })
        });

        if (controller.signal.aborted) {
            return;
        }
        this.request = undefined;
        if (result.kind === 'proposed') {
            this.update(id, (turn) => ({
                ...turn,
                status: 'proposed',
                proposal: result,
                operations: result.operations,
                repairing: undefined
            }));
        } else if (result.kind === 'failed') {
            this.update(id, (turn) => ({ ...turn, status: 'failed', problem: result.problem }));
            if (!this.state.draft.trim()) {
                this.setDraft(prompt);
            }
        }
    }

    stop = () => {
        this.request?.abort();
        this.request = undefined;
        const last = this.state.turns.at(-1);

        if (last?.status === 'proposing') {
            this.update(last.id, (turn) => ({ ...turn, status: 'cancelled' }));
            if (!this.state.draft.trim()) {
                this.setDraft(last.prompt);
            }
        }
    };

    discard = () => {
        const last = this.state.turns.at(-1);

        if (last?.status === 'proposed') {
            this.update(last.id, (turn) => ({ ...turn, status: 'discarded', proposal: undefined }));
            if (!last.proposalId && !this.state.draft.trim()) {
                this.setDraft(last.prompt);
            }
        }
    };

    /** Applies the `chosen` changes of the latest proposal; whether they applied. */
    accept = (
        apply: (proposal: Proposal, revision?: string) => BatchResult,
        chosen?: ProposedOperation[]
    ) => {
        const last = this.state.turns.at(-1);

        if (last?.status !== 'proposed' || !last.proposal) {
            return false;
        }
        const operations = chosen ?? last.operations;
        const result = apply({ ...last.proposal, operations }, last.revision);

        if (result.applied && last.proposalId) {
            const applied = appliedProposals.get(this.documentId) ?? new Map();
            applied.set(last.proposalId, result.ids);
            appliedProposals.set(this.documentId, applied);
        }
        this.update(last.id, (turn) =>
            result.applied
                ? { ...turn, status: 'accepted', operations, proposal: undefined }
                : { ...turn, status: 'failed', problem: result.problem, proposal: undefined }
        );
        if (!result.applied && !last.proposalId && !this.state.draft.trim()) {
            this.setDraft(last.prompt);
        }

        return result.applied;
    };

    /**
     * Stages a validated proposal delivered by a paired external MCP assistant.
     * Deduplicates by `proposalId`; supersedes an already-stale MCP proposal when a fresh
     * revision arrives, and refuses while a fresh proposal is open for review.
     */
    receiveProposal = ({
        proposalId,
        prompt,
        operations,
        revision,
        model
    }: {
        proposalId: string;
        prompt: string;
        operations: ProposedOperation[];
        revision: string;
        model: string;
    }): { ok: true } | { ok: false; problem: string } => {
        if (this.state.turns.some((turn) => turn.proposalId === proposalId)) {
            return { ok: true };
        }

        const last = this.state.turns.at(-1);
        const supersedingStale =
            last?.status === 'proposed' &&
            Boolean(last.proposalId) &&
            last.revision !== undefined &&
            last.revision !== revision;

        if (!supersedingStale && (last?.status === 'proposing' || last?.status === 'proposed')) {
            return {
                ok: false,
                problem: 'Another proposal is already open for review in Reactor.'
            };
        }

        const id = ++this.nextId;
        const proposal: Proposal = {
            kind: 'proposed',
            model,
            requestId: proposalId,
            operations
        };
        const previousTurns = supersedingStale
            ? this.state.turns.map((turn) =>
                  turn.id === last.id
                      ? {
                            ...turn,
                            status: 'failed' as const,
                            problem: STALE_REVISION_PROBLEM,
                            proposal: undefined
                        }
                      : turn
              )
            : this.state.turns;

        this.publish({
            ...this.state,
            turns: [
                ...previousTurns,
                {
                    id,
                    prompt,
                    status: 'proposed',
                    operations,
                    messages: [],
                    revision,
                    proposalId,
                    proposal
                }
            ]
        });

        return { ok: true };
    };

    /** Takes back a proposal still under review when delivery fails or the pairing ends. */
    withdrawProposal = (proposalId: string) => {
        const turn = this.state.turns.find((item) => item.proposalId === proposalId);

        if (turn?.status === 'proposed') {
            this.update(turn.id, () => ({ ...turn, status: 'cancelled', proposal: undefined }));
        }
    };

    /** Reports the current status of an external MCP proposal against `currentRevision`. */
    proposalStatus = (proposalId: string, currentRevision: string): McpProposalStatusResult => {
        const ids = appliedProposals.get(this.documentId)?.get(proposalId);

        if (ids) {
            return { proposalId, status: 'applied', ids };
        }

        const turn = this.state.turns.find((item) => item.proposalId === proposalId);

        if (!turn) {
            return { proposalId, status: 'dismissed', problem: 'Proposal not found.' };
        }
        if (turn.status === 'discarded' || turn.status === 'cancelled') {
            return { proposalId, status: 'dismissed' };
        }
        if (turn.status === 'failed') {
            return { proposalId, status: 'stale', problem: turn.problem };
        }
        if (turn.revision && turn.revision !== currentRevision) {
            return { proposalId, status: 'stale', problem: STALE_REVISION_PROBLEM };
        }

        return { proposalId, status: 'pending' };
    };

    clear = () => {
        this.request?.abort();
        this.request = undefined;
        this.publish({ draft: '', turns: [] });
    };
}

export const chatFor = (documentId: string) => {
    let chat = sessions.get(documentId);

    if (!chat) {
        chat = new Chat(documentId);
        sessions.set(documentId, chat);
    }

    return chat;
};
