import { createHash, randomBytes, randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import {
    MCP_EDITOR_OPERATIONS,
    MCP_HEARTBEAT_TIMEOUT_MS,
    MCP_INSPECT_SCOPES,
    MCP_MAX_CONTEXT_BYTES,
    MCP_MAX_OPERATIONS,
    MCP_REQUEST_TIMEOUT_MS,
    MCP_TOKEN_TTL_MS,
    isMcpInspectScope,
    type McpInspectResult,
    type McpProposalDiagnostic,
    type McpProposalState,
    type McpProposalStatusResult,
    type McpProposeResult,
    type McpSessionSummary,
    type McpTabRequest
} from '../src/shared/mcp.ts';
import { TOOLS as AI_TOOLS } from './aiTasks.ts';
import { agreedToTerms } from './legal.ts';
import type { Db, Role } from './schema.ts';
import { allows, workspaceRole } from './workspaces.ts';

/** Newest first. Later revisions drop `initialize`; their clients fall back to it on a 400. */
const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'];
const MAX_CLIENT_NAME = 100;
const MAX_SUMMARY_LENGTH = 200;
const MAX_WAIT_MS = 25_000;
const MAX_SESSIONS_PER_USER = 10;
const MAX_PENDING_REQUESTS = 8;
const PROPOSAL_STATES: ReadonlySet<string> = new Set(['pending', 'dismissed', 'stale', 'applied']);
const EDITOR_OP_SET: ReadonlySet<string> = new Set(MCP_EDITOR_OPERATIONS);

/** Keys stripped defensively so credentials and sample record values never leave via `inspect_app`. */
const FORBIDDEN_CONTEXT_KEYS = new Set([
    'records',
    'datarecords',
    'recordvalues',
    'samplerecords',
    'authorization',
    'cookie',
    'cookies',
    'password',
    'token',
    'accesstoken',
    'refreshtoken',
    'sessiontoken',
    'clientsecret',
    'secret',
    'apikey',
    'credential',
    'credentials'
]);

const INSPECT_APP_TOOL = {
    name: 'inspect_app',
    description:
        'Return a bounded overview or selected slice of the paired Reactor document, its permitted G2 operations, and its current session revision. Defaults to schema and design metadata without record values.',
    inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
            scope: {
                type: 'string',
                enum: [...MCP_INSPECT_SCOPES],
                description: 'Which slice to inspect: overview (default), selection, data, or flow.'
            }
        }
    }
};

/** The same operation schemas Reactor's own AI gets, each named by its `op`. */
const OPERATION_SCHEMAS = AI_TOOLS.filter(({ name }) => EDITOR_OP_SET.has(name)).map(
    ({ name, description, parameters }) => ({
        ...parameters,
        description,
        properties: { op: { type: 'string', const: name }, ...parameters.properties },
        required: ['op', ...parameters.required]
    })
);

const PROPOSE_CHANGES_TOOL = {
    name: 'propose_changes',
    description:
        'Validate a batch of typed G2 operations against the inspected revision and show them for human review in the paired Reactor tab. Never applies changes automatically; returns diagnostics or a proposal ID.',
    inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['revision', 'operations'],
        properties: {
            revision: {
                type: 'string',
                description: 'The opaque revision returned by inspect_app.'
            },
            operations: {
                type: 'array',
                minItems: 1,
                maxItems: MCP_MAX_OPERATIONS,
                description:
                    'Operations in order. Each may refer to an ID from inspect_app or to the key of a record an earlier operation adds.',
                items: { anyOf: OPERATION_SCHEMAS }
            },
            summary: {
                type: 'string',
                maxLength: MAX_SUMMARY_LENGTH,
                description: 'Optional short summary shown with the proposal in Reactor.'
            }
        }
    }
};

const PROPOSAL_STATUS_TOOL = {
    name: 'proposal_status',
    description:
        'Check the current state of a previously submitted proposal: pending, dismissed, stale, or applied (with created IDs after acceptance).',
    inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['proposalId'],
        properties: {
            proposalId: {
                type: 'string',
                description: 'The proposal ID returned by propose_changes.'
            }
        }
    }
};

const TOOLS = [INSPECT_APP_TOOL, PROPOSE_CHANGES_TOOL, PROPOSAL_STATUS_TOOL];

export interface McpOptions {
    /** How long without a tab heartbeat before tool calls fail fast with `TAB_DISCONNECTED`. */
    heartbeatTimeoutMs?: number;
    /** Lifetime of a paired bearer token. */
    tokenTtlMs?: number;
    /** Maximum time a tool call waits for the paired tab to answer. */
    requestTimeoutMs?: number;
    /** Clock, injectable for tests. */
    now?: () => Date;
}

type McpTabResult = McpInspectResult | McpProposeResult | McpProposalStatusResult;

interface PendingRequest {
    rpcId: string | number;
    controller: AbortController;
    request: McpTabRequest;
    delivered: boolean;
    resolve: (result: McpTabResult) => void;
    reject: (error: McpToolError) => void;
    timer: ReturnType<typeof setTimeout>;
}

interface PollWaiter {
    resolve: (request: McpTabRequest | null | 'closed') => void;
    timer: ReturnType<typeof setTimeout>;
}

interface PairedSession {
    id: string;
    tokenHash: string;
    userId: string;
    documentId: string;
    workspaceId: string;
    clientName: string;
    createdAt: number;
    expiresAt: number;
    lastSeenAt: number;
    pending: PendingRequest[];
    reviewId?: string;
    waiter?: PollWaiter;
}

class McpHttpError extends Error {
    status: number;
    code: string;

    constructor(status: number, code: string) {
        super(code);
        this.status = status;
        this.code = code;
    }
}

class McpToolError extends Error {
    code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const refuse = (res: Response, status: number, code: string) => {
    res.status(status).json({ code });
};

function sanitizeContext(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(sanitizeContext);
    }
    if (value !== null && typeof value === 'object') {
        const clean: Record<string, unknown> = {};

        for (const [key, entry] of Object.entries(value)) {
            if (FORBIDDEN_CONTEXT_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''))) {
                continue;
            }
            clean[key] = sanitizeContext(entry);
        }

        return clean;
    }

    return value;
}

function bearerToken(req: Request): string | undefined {
    const header = req.headers.authorization;

    if (!header || !header.startsWith('Bearer ')) {
        return undefined;
    }

    const token = header.slice('Bearer '.length).trim();

    return token.length > 0 ? token : undefined;
}

function parseClientName(value: unknown): string {
    if (typeof value !== 'string') {
        return 'External assistant';
    }

    const trimmed = value.trim();

    return trimmed.length > 0 ? trimmed.slice(0, MAX_CLIENT_NAME) : 'External assistant';
}

function jsonRpcError(
    id: string | number | null,
    code: number,
    message: string,
    data?: Record<string, unknown>
) {
    return {
        jsonrpc: '2.0',
        id,
        error: { code, message, ...(data ? { data } : {}) }
    };
}

/** A failed tool call is a result, not a JSON-RPC error, so the assistant's model can read it. */
const toolFailure = ({ code, message }: McpToolError) => ({
    content: [{ type: 'text', text: `${code}: ${message}` }],
    structuredContent: { code, message },
    isError: true
});

/**
 * Streamable HTTP MCP server (`/api/mcp`) paired to one explicitly chosen, signed-in
 * editor tab. Re-checks identity, terms, workspace AI policy and document permissions
 * on every call, and fails fast with `TAB_DISCONNECTED` when the tab heartbeat lapses.
 */
export function createMcp({
    db,
    origin,
    heartbeatTimeoutMs = MCP_HEARTBEAT_TIMEOUT_MS,
    tokenTtlMs = MCP_TOKEN_TTL_MS,
    requestTimeoutMs = MCP_REQUEST_TIMEOUT_MS,
    now = () => new Date()
}: {
    db: Db;
    origin: string;
} & McpOptions) {
    const byId = new Map<string, PairedSession>();
    const byTokenHash = new Map<string, PairedSession>();

    const isTabConnected = (session: PairedSession) =>
        now().getTime() - session.lastSeenAt <= heartbeatTimeoutMs;

    const summaryOf = (session: PairedSession): McpSessionSummary => ({
        id: session.id,
        documentId: session.documentId,
        clientName: session.clientName,
        createdAt: new Date(session.createdAt).toISOString(),
        expiresAt: new Date(session.expiresAt).toISOString(),
        lastSeenAt: new Date(session.lastSeenAt).toISOString(),
        connected: isTabConnected(session)
    });

    const failPending = (session: PairedSession, error: McpToolError) => {
        const queued = session.pending.splice(0);

        for (const item of queued) {
            clearTimeout(item.timer);
            item.reject(error);
        }
    };

    const closeWaiter = (session: PairedSession, result: null | 'closed') => {
        if (!session.waiter) {
            return;
        }
        const waiter = session.waiter;
        session.waiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve(result);
    };

    const terminate = (session: PairedSession, error: McpToolError) => {
        byId.delete(session.id);
        byTokenHash.delete(session.tokenHash);
        failPending(session, error);
        closeWaiter(session, 'closed');
    };

    const pruneExpired = () => {
        const current = now().getTime();

        for (const session of [...byId.values()]) {
            if (current >= session.expiresAt) {
                terminate(
                    session,
                    new McpToolError('TOKEN_EXPIRED', 'The paired MCP token expired.')
                );
            }
        }
    };

    const documentPolicy = async (
        userId: string,
        documentId: string,
        existingSession = false
    ): Promise<{ workspaceId: string; role: Role }> => {
        const doc = await db
            .selectFrom('documents')
            .innerJoin('workspaces', 'workspaces.id', 'documents.workspace_id')
            .select(['documents.workspace_id', 'workspaces.ai_enabled'])
            .where('documents.id', '=', documentId)
            .executeTakeFirst();

        if (!doc) {
            throw new McpHttpError(404, 'NOT_FOUND');
        }

        const role = await workspaceRole(db, userId, doc.workspace_id);

        if (!allows(role, 'viewer')) {
            throw new McpHttpError(
                existingSession ? 403 : 404,
                existingSession ? 'FORBIDDEN' : 'NOT_FOUND'
            );
        }

        if (!doc.ai_enabled) {
            throw new McpHttpError(403, 'AI_OFF');
        }

        return { workspaceId: doc.workspace_id, role: role! };
    };

    const bearerSession = (req: Request) => {
        const token = bearerToken(req);

        return token ? byTokenHash.get(hashToken(token)) : undefined;
    };

    const authorizeBearer = async (
        req: Request
    ): Promise<{ session: PairedSession; role: Role }> => {
        const session = bearerSession(req);

        if (!session) {
            throw new McpHttpError(401, 'UNAUTHORIZED');
        }

        if (now().getTime() >= session.expiresAt) {
            terminate(session, new McpToolError('TOKEN_EXPIRED', 'The paired MCP token expired.'));
            throw new McpHttpError(401, 'TOKEN_EXPIRED');
        }

        if (!(await agreedToTerms(db, session.userId))) {
            failPending(
                session,
                new McpToolError('TERMS_REQUIRED', 'Terms of use must be accepted.')
            );
            throw new McpHttpError(403, 'TERMS_REQUIRED');
        }

        try {
            const { role } = await documentPolicy(session.userId, session.documentId, true);

            // The session may have been revoked during the checks.
            if (!byId.has(session.id)) {
                throw new McpHttpError(401, 'UNAUTHORIZED');
            }

            return { session, role };
        } catch (error) {
            if (error instanceof McpHttpError) {
                if (error.code === 'AI_OFF') {
                    failPending(
                        session,
                        new McpToolError('AI_OFF', 'AI is turned off for this workspace.')
                    );
                } else {
                    terminate(
                        session,
                        new McpToolError(error.code, 'Access to this document ended.')
                    );
                }
            }
            throw error;
        }
    };

    const enqueueRequest = <T extends McpTabResult>(
        session: PairedSession,
        request: McpTabRequest,
        rpcId: string | number,
        controller: AbortController
    ): Promise<T> => {
        const { signal } = controller;
        if (signal.aborted) {
            return Promise.reject(
                new McpToolError('CLIENT_DISCONNECTED', 'The MCP client disconnected.')
            );
        }

        if (!isTabConnected(session)) {
            failPending(
                session,
                new McpToolError('TAB_DISCONNECTED', 'The paired editor tab is disconnected.')
            );

            return Promise.reject(
                new McpToolError('TAB_DISCONNECTED', 'The paired editor tab is disconnected.')
            );
        }

        if (session.pending.length >= MAX_PENDING_REQUESTS) {
            return Promise.reject(
                new McpToolError(
                    'TOO_MANY_REQUESTS',
                    'Too many concurrent MCP requests are already pending.'
                )
            );
        }

        return new Promise<T>((resolve, reject) => {
            const remainingHeartbeat = Math.max(
                1,
                heartbeatTimeoutMs - (now().getTime() - session.lastSeenAt)
            );
            const timeoutMs = Math.min(requestTimeoutMs, remainingHeartbeat);
            const removeEntry = () => {
                const index = session.pending.indexOf(entry);
                if (index !== -1) {
                    session.pending.splice(index, 1);
                }
            };
            const onAbort = () => {
                clearTimeout(entry.timer);
                removeEntry();
                reject(new McpToolError('CLIENT_DISCONNECTED', 'The MCP client disconnected.'));
            };
            const entry: PendingRequest = {
                rpcId,
                controller,
                request,
                delivered: false,
                resolve: (result) => {
                    signal.removeEventListener('abort', onAbort);
                    resolve(result as T);
                },
                reject: (error) => {
                    signal.removeEventListener('abort', onAbort);
                    reject(error);
                },
                timer: setTimeout(() => {
                    removeEntry();
                    signal.removeEventListener('abort', onAbort);
                    reject(
                        new McpToolError(
                            'TAB_DISCONNECTED',
                            'The paired editor tab did not respond in time.'
                        )
                    );
                }, timeoutMs)
            };

            entry.timer.unref();
            signal.addEventListener('abort', onAbort, { once: true });
            session.pending.push(entry);

            if (session.waiter) {
                entry.delivered = true;
                const waiter = session.waiter;
                session.waiter = undefined;
                clearTimeout(waiter.timer);
                waiter.resolve(request);
            }
        });
    };

    /** Streamable HTTP MCP endpoint (`/api/mcp`), authenticated with a paired bearer token. */
    const publicRoutes = express.Router();
    const readMcpJson = express.json({ limit: '64kb' });

    publicRoutes.all('/mcp', (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        if (req.headers.origin && req.headers.origin !== origin) {
            return refuse(res, 403, 'INVALID_ORIGIN');
        }

        return next();
    });

    publicRoutes.get('/mcp', (_req, res) => {
        res.set('Allow', 'POST, DELETE');
        refuse(res, 405, 'METHOD_NOT_ALLOWED');
    });

    publicRoutes.delete('/mcp', (req, res) => {
        const session = bearerSession(req);

        if (!session) {
            return refuse(res, 401, 'UNAUTHORIZED');
        }

        terminate(session, new McpToolError('TAB_DISCONNECTED', 'The MCP session was closed.'));

        return res.status(204).end();
    });

    publicRoutes.post('/mcp', (req, res, next) => {
        if (!req.is('application/json')) {
            return refuse(res, 415, 'JSON_REQUIRED');
        }
        // The body is read only for a paired token.
        if (!bearerSession(req)) {
            return refuse(res, 401, 'UNAUTHORIZED');
        }

        const version = req.get('MCP-Protocol-Version');

        if (version !== undefined && !PROTOCOL_VERSIONS.includes(version)) {
            return refuse(res, 400, 'UNSUPPORTED_PROTOCOL_VERSION');
        }

        return readMcpJson(req, res, next);
    });

    publicRoutes.post('/mcp', async (req, res) => {
        const abort = new AbortController();
        // The request closes once its body is read; only the response follows the connection.
        res.on('close', () => abort.abort());

        let session: PairedSession;
        let role: Role;

        try {
            ({ session, role } = await authorizeBearer(req));
        } catch (error) {
            if (error instanceof McpHttpError) {
                return refuse(res, error.status, error.code);
            }
            throw error;
        }

        const body = req.body as Record<string, unknown> | undefined;
        const id =
            typeof body?.id === 'string' ||
            (typeof body?.id === 'number' && Number.isSafeInteger(body.id))
                ? body.id
                : null;
        const method = typeof body?.method === 'string' ? body.method : undefined;

        if (!body || body.jsonrpc !== '2.0' || !method) {
            return res.status(400).json(jsonRpcError(id, -32600, 'Invalid JSON-RPC request.'));
        }

        // Notifications have no id and get no answer.
        if (body.id === undefined) {
            if (method === 'notifications/cancelled') {
                const requestId = (body.params as { requestId?: unknown } | undefined)?.requestId;
                session.pending.find((entry) => entry.rpcId === requestId)?.controller.abort();
            }
            return res.status(202).end();
        }
        if (id === null) {
            return res.status(400).json(jsonRpcError(null, -32600, 'Invalid request ID.'));
        }

        if (method === 'initialize') {
            const requested = (body.params as { protocolVersion?: unknown } | undefined)
                ?.protocolVersion;

            return res.json({
                jsonrpc: '2.0',
                id,
                result: {
                    protocolVersion:
                        PROTOCOL_VERSIONS.find((version) => version === requested) ??
                        PROTOCOL_VERSIONS[0],
                    capabilities: { tools: {} },
                    serverInfo: { name: 'reactor', version: '0.0.2' }
                }
            });
        }

        if (method === 'ping') {
            return res.json({ jsonrpc: '2.0', id, result: {} });
        }

        if (method === 'tools/list') {
            return res.json({
                jsonrpc: '2.0',
                id,
                result: { tools: TOOLS }
            });
        }

        if (method !== 'tools/call') {
            return res.json(jsonRpcError(id, -32601, `Unknown method: ${method}`));
        }

        const params = (body.params ?? {}) as Record<string, unknown>;
        const toolName = params.name;
        const args = params.arguments === undefined ? {} : params.arguments;

        if (typeof toolName !== 'string') {
            return res.json(jsonRpcError(id, -32602, 'Expected a tool name.'));
        }
        if (
            toolName !== 'inspect_app' &&
            toolName !== 'propose_changes' &&
            toolName !== 'proposal_status'
        ) {
            return res.json(
                jsonRpcError(id, -32602, `Unknown tool: ${toolName}`, {
                    code: 'UNKNOWN_TOOL'
                })
            );
        }

        if (!args || typeof args !== 'object' || Array.isArray(args)) {
            return res.json({
                jsonrpc: '2.0',
                id,
                result: toolFailure(
                    new McpToolError('INVALID_ARGUMENTS', 'Expected an arguments object.')
                )
            });
        }

        const argRecord = args as Record<string, unknown>;

        if (toolName === 'inspect_app') {
            if (Object.keys(argRecord).some((key) => key !== 'scope')) {
                return res.json({
                    jsonrpc: '2.0',
                    id,
                    result: toolFailure(
                        new McpToolError(
                            'INVALID_ARGUMENTS',
                            'Expected an object with only an optional scope.'
                        )
                    )
                });
            }
            const scope = 'scope' in argRecord ? argRecord.scope : 'overview';

            if (!isMcpInspectScope(scope)) {
                return res.json({
                    jsonrpc: '2.0',
                    id,
                    result: toolFailure(
                        new McpToolError(
                            'INVALID_SCOPE',
                            `The scope must be one of: ${MCP_INSPECT_SCOPES.join(', ')}.`
                        )
                    )
                });
            }

            try {
                const snapshot = await enqueueRequest<McpInspectResult>(
                    session,
                    { id: randomUUID(), tool: 'inspect_app', input: { scope } },
                    id,
                    abort
                );
                // Re-check live role, AI policy, terms and token expiry before returning the snapshot.
                const { role: currentRole } = await authorizeBearer(req);
                const result: McpInspectResult = {
                    ...snapshot,
                    permittedOperations: allows(currentRole, 'editor')
                        ? [...MCP_EDITOR_OPERATIONS]
                        : []
                };

                return res.json({
                    jsonrpc: '2.0',
                    id,
                    result: {
                        content: [{ type: 'text', text: JSON.stringify(result) }],
                        structuredContent: result
                    }
                });
            } catch (error) {
                if (error instanceof McpHttpError) {
                    return refuse(res, error.status, error.code);
                }
                if (abort.signal.aborted) {
                    return res.status(204).end();
                }
                if (error instanceof McpToolError) {
                    return res.json({ jsonrpc: '2.0', id, result: toolFailure(error) });
                }
                throw error;
            }
        }

        if (toolName === 'propose_changes') {
            if (!allows(role, 'editor')) {
                return refuse(res, 403, 'FORBIDDEN');
            }

            const allowedKeys = new Set(['revision', 'operations', 'summary']);
            if (Object.keys(argRecord).some((key) => !allowedKeys.has(key))) {
                return res.json({
                    jsonrpc: '2.0',
                    id,
                    result: toolFailure(
                        new McpToolError(
                            'INVALID_ARGUMENTS',
                            'Expected revision, operations and optional summary.'
                        )
                    )
                });
            }

            const { revision, operations, summary } = argRecord;
            if (
                typeof revision !== 'string' ||
                revision.trim().length === 0 ||
                !Array.isArray(operations) ||
                operations.length === 0 ||
                operations.length > MCP_MAX_OPERATIONS ||
                (summary !== undefined &&
                    (typeof summary !== 'string' || summary.trim().length > MAX_SUMMARY_LENGTH))
            ) {
                return res.json({
                    jsonrpc: '2.0',
                    id,
                    result: toolFailure(
                        new McpToolError(
                            'INVALID_ARGUMENTS',
                            `Expected a revision, 1–${MCP_MAX_OPERATIONS} operations and a summary of at most ${MAX_SUMMARY_LENGTH} characters.`
                        )
                    )
                });
            }

            for (let index = 0; index < operations.length; index++) {
                const op = operations[index];
                if (
                    !op ||
                    typeof op !== 'object' ||
                    Array.isArray(op) ||
                    typeof (op as { op?: unknown }).op !== 'string' ||
                    !EDITOR_OP_SET.has((op as { op: string }).op)
                ) {
                    return res.json({
                        jsonrpc: '2.0',
                        id,
                        result: toolFailure(
                            new McpToolError(
                                'INVALID_OPERATION',
                                `Operation ${index + 1} is not a permitted G2 operation.`
                            )
                        )
                    });
                }
            }

            const trimmedSummary = typeof summary === 'string' ? summary.trim() : undefined;

            try {
                const proposed = await enqueueRequest<McpProposeResult>(
                    session,
                    {
                        id: randomUUID(),
                        tool: 'propose_changes',
                        input: {
                            revision,
                            operations,
                            ...(trimmedSummary ? { summary: trimmedSummary } : {})
                        }
                    },
                    id,
                    abort
                );
                const { role: currentRole } = await authorizeBearer(req);
                if (!allows(currentRole, 'editor')) {
                    return refuse(res, 403, 'FORBIDDEN');
                }

                return res.json({
                    jsonrpc: '2.0',
                    id,
                    result: {
                        content: [{ type: 'text', text: JSON.stringify(proposed) }],
                        structuredContent: proposed,
                        ...(proposed.status !== 'pending' ? { isError: true } : {})
                    }
                });
            } catch (error) {
                if (error instanceof McpHttpError) {
                    return refuse(res, error.status, error.code);
                }
                if (abort.signal.aborted) {
                    return res.status(204).end();
                }
                if (error instanceof McpToolError) {
                    return res.json({ jsonrpc: '2.0', id, result: toolFailure(error) });
                }
                throw error;
            }
        }

        // proposal_status
        if (Object.keys(argRecord).some((key) => key !== 'proposalId')) {
            return res.json({
                jsonrpc: '2.0',
                id,
                result: toolFailure(
                    new McpToolError('INVALID_ARGUMENTS', 'Expected only proposalId.')
                )
            });
        }

        const { proposalId } = argRecord;
        if (typeof proposalId !== 'string' || proposalId.trim().length === 0) {
            return res.json({
                jsonrpc: '2.0',
                id,
                result: toolFailure(
                    new McpToolError('INVALID_ARGUMENTS', 'Expected a non-empty proposalId.')
                )
            });
        }

        try {
            const status = await enqueueRequest<McpProposalStatusResult>(
                session,
                { id: randomUUID(), tool: 'proposal_status', input: { proposalId } },
                id,
                abort
            );
            await authorizeBearer(req);

            return res.json({
                jsonrpc: '2.0',
                id,
                result: {
                    content: [{ type: 'text', text: JSON.stringify(status) }],
                    structuredContent: status
                }
            });
        } catch (error) {
            if (error instanceof McpHttpError) {
                return refuse(res, error.status, error.code);
            }
            if (abort.signal.aborted) {
                return res.status(204).end();
            }
            if (error instanceof McpToolError) {
                return res.json({ jsonrpc: '2.0', id, result: toolFailure(error) });
            }
            throw error;
        }
    });

    publicRoutes.use(
        (error: unknown, _req: Request, res: Response, next: (err?: unknown) => void) => {
            if (
                error instanceof SyntaxError &&
                'status' in error &&
                (error as { status?: number }).status === 400
            ) {
                return res.status(400).json(jsonRpcError(null, -32700, 'Parse error.'));
            }

            return next(error);
        }
    );

    /** Signed-in editor tab routes (`/api/mcp/sessions...`), behind cookie auth, Origin and terms checks. */
    const tabRoutes = express.Router();
    const readTabResponse = express.json({ limit: '64kb' });

    tabRoutes.post('/mcp/sessions', async (req, res) => {
        const documentId = req.body?.documentId;

        if (typeof documentId !== 'string' || documentId.trim().length === 0) {
            return refuse(res, 400, 'INVALID_ID');
        }

        let workspaceId: string;

        try {
            ({ workspaceId } = await documentPolicy(req.userId, documentId, false));
        } catch (error) {
            if (error instanceof McpHttpError) {
                return refuse(res, error.status, error.code);
            }
            throw error;
        }

        pruneExpired();
        const userSessions = [...byId.values()].filter((s) => s.userId === req.userId);
        if (userSessions.length >= MAX_SESSIONS_PER_USER) {
            return refuse(res, 429, 'TOO_MANY_SESSIONS');
        }

        const timestamp = now().getTime();
        const token = randomBytes(32).toString('base64url');
        const session: PairedSession = {
            id: randomUUID(),
            tokenHash: hashToken(token),
            userId: req.userId,
            documentId,
            workspaceId,
            clientName: parseClientName(req.body?.clientName),
            createdAt: timestamp,
            expiresAt: timestamp + tokenTtlMs,
            lastSeenAt: timestamp,
            pending: []
        };

        byId.set(session.id, session);
        byTokenHash.set(session.tokenHash, session);

        return res.status(201).json({
            session: summaryOf(session),
            token,
            endpoint: '/api/mcp'
        });
    });

    tabRoutes.get('/mcp/sessions', (req, res) => {
        const documentId =
            typeof req.query.documentId === 'string' ? req.query.documentId : undefined;
        pruneExpired();
        const sessions: McpSessionSummary[] = [];

        for (const session of byId.values()) {
            if (session.userId !== req.userId) {
                continue;
            }
            if (documentId && session.documentId !== documentId) {
                continue;
            }
            sessions.push(summaryOf(session));
        }

        return res.json(sessions);
    });

    const closeSession = (req: Request<{ sessionId: string }>, res: Response) => {
        const session = byId.get(req.params.sessionId);

        if (!session || session.userId !== req.userId) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        terminate(
            session,
            new McpToolError('TAB_DISCONNECTED', 'The paired editor tab disconnected.')
        );

        return res.status(204).end();
    };

    tabRoutes.delete('/mcp/sessions/:sessionId', closeSession);
    tabRoutes.post('/mcp/sessions/:sessionId/close', closeSession);

    // The signed-in tab checks access again when the person clicks Accept.
    tabRoutes.post('/mcp/sessions/:sessionId/authorize', async (req, res) => {
        const session = byId.get(req.params.sessionId);
        if (!session || session.userId !== req.userId) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        try {
            const { role, workspaceId } = await documentPolicy(
                req.userId,
                session.documentId,
                true
            );
            if (!allows(role, 'editor') || workspaceId !== session.workspaceId) {
                return refuse(res, 403, 'FORBIDDEN');
            }
        } catch (error) {
            if (error instanceof McpHttpError) {
                return refuse(res, error.status, error.code);
            }
            throw error;
        }

        if (
            !byId.has(session.id) ||
            !session.reviewId ||
            session.reviewId !== req.body?.proposalId
        ) {
            return refuse(res, 404, 'NOT_FOUND');
        }
        if (now().getTime() >= session.expiresAt || !isTabConnected(session)) {
            return refuse(res, 410, 'SESSION_CLOSED');
        }

        return res.status(204).end();
    });

    tabRoutes.post('/mcp/sessions/:sessionId/poll', async (req, res) => {
        const session = byId.get(req.params.sessionId);

        if (!session || session.userId !== req.userId) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (now().getTime() >= session.expiresAt) {
            terminate(session, new McpToolError('TOKEN_EXPIRED', 'The paired MCP token expired.'));

            return refuse(res, 401, 'TOKEN_EXPIRED');
        }

        try {
            await documentPolicy(req.userId, session.documentId, true);
        } catch (error) {
            if (error instanceof McpHttpError) {
                if (error.code === 'AI_OFF') {
                    failPending(
                        session,
                        new McpToolError('AI_OFF', 'AI is turned off for this workspace.')
                    );
                } else {
                    terminate(
                        session,
                        new McpToolError(error.code, 'Access to this document ended.')
                    );
                }

                return refuse(res, error.status, error.code);
            }
            throw error;
        }

        if (!byId.has(session.id)) {
            return refuse(res, 410, 'SESSION_CLOSED');
        }
        if (res.destroyed || res.closed) {
            return undefined;
        }

        session.lastSeenAt = now().getTime();

        const nextPending = session.pending.find((entry) => !entry.delivered);
        if (nextPending) {
            nextPending.delivered = true;

            return res.json({ request: nextPending.request });
        }

        const requestedWait = Number(req.body?.waitMs ?? 0);
        const waitMs =
            Number.isFinite(requestedWait) && requestedWait > 0
                ? Math.min(requestedWait, MAX_WAIT_MS)
                : 0;

        if (waitMs === 0) {
            return res.json({ request: null });
        }

        closeWaiter(session, null);

        const result = await new Promise<McpTabRequest | null | 'closed'>((resolve) => {
            const timer = setTimeout(() => {
                if (session.waiter?.resolve === resolve) {
                    session.waiter = undefined;
                }
                resolve(null);
            }, waitMs);

            timer.unref();
            session.waiter = { resolve, timer };
            res.on('close', () => {
                if (session.waiter?.resolve === resolve) {
                    closeWaiter(session, null);
                }
            });
        });

        if (result === 'closed') {
            return refuse(res, 410, 'SESSION_CLOSED');
        }

        return res.json({ request: result });
    });

    tabRoutes.post('/mcp/sessions/:sessionId/responses/:requestId', readTabResponse, (req, res) => {
        const session = byId.get(req.params.sessionId);

        if (!session || session.userId !== req.userId) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (now().getTime() >= session.expiresAt) {
            terminate(session, new McpToolError('TOKEN_EXPIRED', 'The paired MCP token expired.'));

            return refuse(res, 401, 'TOKEN_EXPIRED');
        }

        session.lastSeenAt = now().getTime();

        const index = session.pending.findIndex(
            (entry) => entry.request.id === req.params.requestId
        );

        if (index === -1) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        const [entry] = session.pending.splice(index, 1);
        clearTimeout(entry.timer);

        const body = req.body as Record<string, unknown> | undefined;

        if (typeof body?.error === 'string') {
            entry.reject(
                new McpToolError(
                    entry.request.tool === 'inspect_app' ? 'INSPECT_FAILED' : 'TOOL_FAILED',
                    entry.request.tool === 'inspect_app'
                        ? 'The paired tab could not inspect the document.'
                        : 'The paired tab could not complete the request.'
                )
            );

            return res.status(204).end();
        }

        if (entry.request.tool === 'propose_changes') {
            const status = body?.status;

            if (status === 'pending') {
                const proposalId = body?.proposalId;
                const revision = body?.revision;

                if (
                    typeof proposalId !== 'string' ||
                    proposalId.trim().length === 0 ||
                    revision !== entry.request.input.revision
                ) {
                    entry.reject(
                        new McpToolError(
                            'INVALID_RESPONSE',
                            'The paired tab returned an invalid proposal.'
                        )
                    );

                    return refuse(res, 400, 'INVALID_RESPONSE');
                }

                session.reviewId = proposalId;
                entry.resolve({ status: 'pending', proposalId, revision });

                return res.status(204).end();
            }

            if (status === 'invalid' || status === 'stale') {
                const raw = body?.diagnostics;
                const diagnostics: McpProposalDiagnostic[] = Array.isArray(raw)
                    ? raw
                          .filter(
                              (item): item is McpProposalDiagnostic =>
                                  Boolean(item) &&
                                  typeof item === 'object' &&
                                  typeof (item as { problem?: unknown }).problem === 'string'
                          )
                          .map((item) => ({
                              problem: item.problem,
                              ...(typeof item.operation === 'number'
                                  ? { operation: item.operation }
                                  : {})
                          }))
                    : [];

                if (diagnostics.length === 0) {
                    entry.reject(
                        new McpToolError(
                            'INVALID_RESPONSE',
                            'The paired tab returned empty diagnostics.'
                        )
                    );

                    return refuse(res, 400, 'INVALID_RESPONSE');
                }

                entry.resolve({ status, diagnostics });

                return res.status(204).end();
            }

            entry.reject(
                new McpToolError(
                    'INVALID_RESPONSE',
                    'The paired tab returned an invalid proposal status.'
                )
            );

            return refuse(res, 400, 'INVALID_RESPONSE');
        }

        if (entry.request.tool === 'proposal_status') {
            const proposalId = body?.proposalId;
            const status = body?.status;

            if (
                proposalId !== entry.request.input.proposalId ||
                typeof status !== 'string' ||
                !PROPOSAL_STATES.has(status)
            ) {
                entry.reject(
                    new McpToolError(
                        'INVALID_RESPONSE',
                        'The paired tab returned an invalid proposal status.'
                    )
                );

                return refuse(res, 400, 'INVALID_RESPONSE');
            }

            const rawIds = body?.ids;
            const ids =
                rawIds && typeof rawIds === 'object' && !Array.isArray(rawIds)
                    ? Object.fromEntries(
                          Object.entries(rawIds).filter(
                              (pair): pair is [string, string] => typeof pair[1] === 'string'
                          )
                      )
                    : undefined;
            const problem = typeof body?.problem === 'string' ? body.problem : undefined;

            entry.resolve({
                proposalId,
                status: status as McpProposalState,
                ...(status === 'applied' && ids ? { ids } : {}),
                ...(problem ? { problem } : {})
            });

            return res.status(204).end();
        }

        const documentId = body?.documentId;
        const revision = body?.revision;
        const scope = body?.scope;
        const context = body?.context;

        if (
            documentId !== session.documentId ||
            typeof revision !== 'string' ||
            revision.trim().length === 0 ||
            scope !== entry.request.input.scope ||
            context === null ||
            typeof context !== 'object' ||
            Array.isArray(context)
        ) {
            entry.reject(
                new McpToolError('INVALID_SNAPSHOT', 'The paired tab returned an invalid snapshot.')
            );

            return refuse(res, 400, 'INVALID_SNAPSHOT');
        }

        let cleanContext: Record<string, unknown>;
        let bytes: number;
        try {
            cleanContext = sanitizeContext(context) as Record<string, unknown>;
            bytes = Buffer.byteLength(JSON.stringify(cleanContext), 'utf8');
        } catch {
            // A deeply nested response can exceed the stack even within the body limit.
            entry.reject(
                new McpToolError('INVALID_SNAPSHOT', 'The paired tab returned an invalid snapshot.')
            );

            return refuse(res, 400, 'INVALID_SNAPSHOT');
        }

        if (bytes > MCP_MAX_CONTEXT_BYTES) {
            entry.reject(
                new McpToolError(
                    'CONTEXT_TOO_LARGE',
                    'The inspected snapshot exceeds the 32 KiB bound.'
                )
            );

            return refuse(res, 413, 'CONTEXT_TOO_LARGE');
        }

        entry.resolve({
            documentId: session.documentId,
            revision,
            scope: entry.request.input.scope,
            permittedOperations: [],
            context: cleanContext
        });

        return res.status(204).end();
    });

    const onDocumentDeleted = (documentId: string) => {
        for (const session of [...byId.values()]) {
            if (session.documentId === documentId) {
                terminate(
                    session,
                    new McpToolError('NOT_FOUND', 'The paired document was deleted.')
                );
            }
        }
    };

    const onMemberAccessChanged = async (workspaceId: string, userId: string) => {
        const role = await workspaceRole(db, userId, workspaceId);

        if (allows(role, 'editor')) {
            return;
        }

        for (const session of [...byId.values()]) {
            if (session.workspaceId !== workspaceId || session.userId !== userId) {
                continue;
            }

            if (!allows(role, 'viewer')) {
                terminate(
                    session,
                    new McpToolError('FORBIDDEN', 'Access to this workspace ended.')
                );
                continue;
            }

            // Downgraded from editor to viewer: fail any pending write proposals immediately.
            session.reviewId = undefined;
            for (let index = session.pending.length - 1; index >= 0; index--) {
                const item = session.pending[index];
                if (item.request.tool === 'propose_changes') {
                    session.pending.splice(index, 1);
                    clearTimeout(item.timer);
                    item.reject(
                        new McpToolError(
                            'FORBIDDEN',
                            'Editor access is required to propose changes.'
                        )
                    );
                }
            }
        }
    };

    const onWorkspaceAiChanged = (workspaceId: string, enabled: boolean) => {
        if (enabled) {
            return;
        }
        for (const session of [...byId.values()]) {
            if (session.workspaceId === workspaceId) {
                session.reviewId = undefined;
                failPending(
                    session,
                    new McpToolError('AI_OFF', 'AI is turned off for this workspace.')
                );
            }
        }
    };

    return {
        publicRoutes,
        tabRoutes,
        onDocumentDeleted,
        onMemberAccessChanged,
        onWorkspaceAiChanged
    };
}

/** Whether the request posts a larger tab response snapshot. */
export const sendsMcpResponse = (req: Request) =>
    req.method === 'POST' && /^\/mcp\/sessions\/[^/]+\/responses\/[^/]+\/?$/i.test(req.path);
