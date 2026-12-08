import { randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { sql } from 'kysely';
import {
    isAiTask,
    type AiProvider,
    type AiRequest,
    type AiTask,
    type Answer,
    type Conversation,
    type Problem,
    type Usage
} from './aiTasks.ts';
import { anthropicProvider } from './anthropic.ts';
import { imageType } from './assets.ts';
import { openAiProvider } from './openai.ts';
import { allows, workspaceRole } from './workspaces.ts';
import { noMetrics, type Metrics } from './metrics.ts';
import type { Db } from './schema.ts';

/** What one person, and one workspace, may use of AI in a day. */
export interface AiLimits {
    personRequests: number;
    personTokens: number;
    workspaceRequests: number;
    workspaceTokens: number;
}

export const AI_LIMITS: AiLimits = {
    personRequests: 100,
    personTokens: 2_000_000,
    workspaceRequests: 500,
    workspaceTokens: 10_000_000
};

const LIMIT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Room for pasted CSV or JSON of a few hundred rows. */
const MAX_PROMPT_LENGTH = 20_000;

const MAX_PROBLEM_LENGTH = 2000;

/** Characters of the document's JSON, about 50,000 tokens. */
const MAX_CONTEXT_LENGTH = 200_000;

/** The provider takes images of up to 5 MB once in base64. */
const MAX_IMAGE_BYTES = 3.75 * 1024 * 1024;

/** A request's body: its context and image in base64. */
const MAX_REQUEST_BODY = '6mb';

/** How long a request's conversation is kept for its repair. */
const REPAIR_WINDOW_MS = 5 * 60 * 1000;

/** Maximum repair conversations held in memory at once. */
const MAX_KEPT_ENTRIES = 100;

/** Maximum combined payload bytes kept in memory for repairs. */
const MAX_KEPT_BYTES = 50 * 1024 * 1024;

const TURN_TIMEOUT_MS = 60_000;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const readAiRequest = express.json({ limit: MAX_REQUEST_BODY });

/** Whether the request asks for a change, the one whose body may hold a document and an image. */
export const sendsAiRequest = (req: Request) =>
    req.method === 'POST' && /^\/ai\/documents\/[^/]+\/requests\/?$/i.test(req.path);

class Refusal extends Error {
    status: number;

    constructor(status: number, code: string) {
        super(code);
        this.status = status;
    }
}

function readImage(value: unknown): AiRequest['image'] {
    if (value === undefined) {
        return undefined;
    }

    const data: unknown = Reflect.get(Object(value), 'data');

    if (typeof data !== 'string' || !BASE64.test(data)) {
        throw new Refusal(400, 'INVALID_IMAGE');
    }

    const bytes = Buffer.from(data, 'base64');
    const mediaType = bytes.length <= MAX_IMAGE_BYTES ? imageType(bytes) : null;

    if (!mediaType) {
        throw new Refusal(400, 'INVALID_IMAGE');
    }

    return { mediaType, data };
}

function readRequest(body: unknown): AiRequest {
    const { task, prompt, context = {}, image } = Object(body) as Record<string, unknown>;

    if (!isAiTask(task)) {
        throw new Refusal(400, 'INVALID_TASK');
    }

    if (
        typeof prompt !== 'string' ||
        prompt.trim().length === 0 ||
        prompt.length > MAX_PROMPT_LENGTH
    ) {
        throw new Refusal(400, 'INVALID_PROMPT');
    }

    if (
        !context ||
        typeof context !== 'object' ||
        Array.isArray(context) ||
        JSON.stringify(context).length > MAX_CONTEXT_LENGTH
    ) {
        throw new Refusal(400, 'INVALID_CONTEXT');
    }

    return { task, prompt: prompt.trim(), context, image: readImage(image) };
}

function readProblem(body: unknown): Problem {
    const { operation, problem } = Object(body) as Record<string, unknown>;

    if (
        typeof problem !== 'string' ||
        problem.length === 0 ||
        problem.length > MAX_PROBLEM_LENGTH ||
        (operation !== undefined && !(Number.isInteger(operation) && Number(operation) >= 0))
    ) {
        throw new Refusal(400, 'INVALID_PROBLEM');
    }

    return { operation: operation as number | undefined, problem };
}

/**
 * The workspace of a document the person may edit with AI; refuses others as
 * missing or forbidden, and documents whose workspace has AI turned off.
 */
async function editableDocument(db: Db, userId: string, documentId: string) {
    const document = await db
        .selectFrom('documents')
        .innerJoin('workspaces', 'workspaces.id', 'documents.workspace_id')
        .select(['documents.workspace_id', 'workspaces.ai_enabled'])
        .where('documents.id', '=', documentId)
        .executeTakeFirst();
    const role = document && (await workspaceRole(db, userId, document.workspace_id));

    if (!document || !allows(role, 'viewer')) {
        throw new Refusal(404, 'NOT_FOUND');
    }

    if (!allows(role, 'editor')) {
        throw new Refusal(403, 'FORBIDDEN');
    }

    if (!document.ai_enabled) {
        throw new Refusal(403, 'AI_OFF');
    }

    return document.workspace_id;
}

/** Whether the person or the workspace used up a day's requests or tokens. */
async function reachedLimits(
    db: Db,
    limits: AiLimits,
    userId: string,
    workspaceId: string,
    countsRequests = true
) {
    const used = await db
        .selectFrom('ai_requests')
        .where('created_at', '>', new Date(Date.now() - LIMIT_WINDOW_MS))
        .where((eb) => eb.or([eb('user_id', '=', userId), eb('workspace_id', '=', workspaceId)]))
        .select((eb) => {
            const tokens = eb('input_tokens', '+', eb.ref('output_tokens'));

            return [
                eb.fn.countAll<string>().filterWhere('user_id', '=', userId).as('personRequests'),
                eb.fn.sum<string>(tokens).filterWhere('user_id', '=', userId).as('personTokens'),
                eb.fn
                    .countAll<string>()
                    .filterWhere('workspace_id', '=', workspaceId)
                    .as('workspaceRequests'),
                eb.fn
                    .sum<string>(tokens)
                    .filterWhere('workspace_id', '=', workspaceId)
                    .as('workspaceTokens')
            ];
        })
        .executeTakeFirstOrThrow();

    return (
        Number(used.personTokens ?? 0) >= limits.personTokens ||
        Number(used.workspaceTokens ?? 0) >= limits.workspaceTokens ||
        (countsRequests &&
            (Number(used.personRequests) >= limits.personRequests ||
                Number(used.workspaceRequests) >= limits.workspaceRequests))
    );
}

interface Kept {
    userId: string;
    documentId: string;
    conversation: Conversation;
    answer: Answer;
    bytes: number;
    until: number;
    timer: ReturnType<typeof setTimeout>;
}

const estimateKeptBytes = (conversation: Conversation, answer: Answer) =>
    conversation.request.prompt.length +
    JSON.stringify(conversation.request.context).length +
    (conversation.request.image?.data.length ?? 0) +
    JSON.stringify(answer).length;

/**
 * The AI gateway, mounted at `/api/ai` behind the API's session and `Origin`
 * checks. A request streams back one JSON event per line: `start`, then each
 * `operation` and `message` as the model finishes it, then `done` or `error`.
 * The editor checks the operations and may send one repair with its problem.
 */
export function createAi({
    db,
    provider,
    limits = AI_LIMITS,
    metrics = noMetrics,
    maxKeptEntries = MAX_KEPT_ENTRIES,
    maxKeptBytes = MAX_KEPT_BYTES
}: {
    db: Db;
    provider: AiProvider;
    limits?: AiLimits;
    metrics?: Metrics;
    maxKeptEntries?: number;
    maxKeptBytes?: number;
}) {
    const router = express.Router();
    /** People with a request running: each may run one at a time. */
    const busy = new Set<string>();
    const kept = new Map<string, Kept>();
    let keptBytes = 0;

    const dropKept = (requestId: string) => {
        const entry = kept.get(requestId);
        if (!entry) {
            return;
        }
        clearTimeout(entry.timer);
        keptBytes -= entry.bytes;
        kept.delete(requestId);
    };

    const keep = (requestId: string, entry: Omit<Kept, 'bytes' | 'timer'>) => {
        const now = Date.now();
        for (const [id, item] of kept) {
            if (item.until < now) {
                dropKept(id);
            }
        }

        const bytes = estimateKeptBytes(entry.conversation, entry.answer);
        if (bytes > maxKeptBytes || maxKeptEntries <= 0) {
            return;
        }

        dropKept(requestId);
        for (const id of kept.keys()) {
            if (kept.size < maxKeptEntries && keptBytes + bytes <= maxKeptBytes) {
                break;
            }
            dropKept(id);
        }

        const timer = setTimeout(
            () => {
                if (kept.get(requestId)?.timer === timer) {
                    dropKept(requestId);
                }
            },
            Math.max(0, entry.until - now)
        );
        timer.unref();

        kept.set(requestId, { ...entry, bytes, timer });
        keptBytes += bytes;
    };

    const addUsage = (requestId: string, { inputTokens, outputTokens }: Usage) =>
        db
            .updateTable('ai_requests')
            .set((eb) => ({
                input_tokens: eb('input_tokens', '+', inputTokens),
                output_tokens: eb('output_tokens', '+', outputTokens)
            }))
            .where('id', '=', requestId)
            .execute();

    /** Streams one turn of the model to the response; a first one is kept for its repair. */
    async function streamTurn(
        req: Request<object>,
        res: Response,
        requestId: string,
        documentId: string,
        conversation: Conversation,
        repairable: boolean
    ) {
        const controller = new AbortController();
        const send = (event: object) => {
            if (!res.writableEnded && !res.destroyed) {
                res.write(`${JSON.stringify(event)}\n`);
            }
        };
        let usage: Usage = { inputTokens: 0, outputTokens: 0 };
        const task = conversation.request.task;
        const turnKind = repairable ? 'request' : 'repair';
        const started = performance.now();
        const seconds = () => (performance.now() - started) / 1000;
        let firstOperation = true;
        let result = 'failed';

        res.on('close', () => controller.abort());
        if (res.destroyed || res.closed || req.socket?.destroyed) {
            controller.abort();
        }
        if (!controller.signal.aborted) {
            // Not compressed, as compression holds back what is written until it ends.
            res.status(200).set({
                'Content-Type': 'application/x-ndjson',
                'Cache-Control': 'no-store, no-transform'
            });
            send({ type: 'start', requestId, model: provider.model(conversation.request.task) });
        }

        try {
            if (controller.signal.aborted) {
                result = 'aborted';

                return;
            }
            const turn = await provider.turn(
                conversation,
                AbortSignal.any([controller.signal, AbortSignal.timeout(TURN_TIMEOUT_MS)]),
                {
                    operation: (operation) => {
                        if (firstOperation) {
                            firstOperation = false;
                            metrics.observe(
                                'reactor_ai_first_operation_seconds',
                                'Time from an AI turn starting to its first operation.',
                                seconds(),
                                { task, turn: turnKind }
                            );
                        }
                        send({ type: 'operation', operation });
                    },
                    message: (text) => send({ type: 'message', text }),
                    usage: (used) => {
                        usage = used;
                    }
                }
            );

            result = turn.stop;
            if (turn.stop !== 'done') {
                send({
                    type: 'error',
                    code: turn.stop === 'refused' ? 'AI_REFUSED' : 'AI_INCOMPLETE'
                });

                return;
            }

            if (repairable && turn.answer.calls.length > 0) {
                keep(requestId, {
                    userId: req.userId,
                    documentId,
                    conversation,
                    answer: turn.answer,
                    until: Date.now() + REPAIR_WINDOW_MS
                });
            }
            send({ type: 'done' });
        } catch (error) {
            if (controller.signal.aborted) {
                result = 'aborted';
            } else {
                (req.log ?? console).error(error);
                send({ type: 'error', code: 'AI_FAILED' });
            }
        } finally {
            metrics.count('reactor_ai_turns_total', 'AI turns, by task and how they ended.', {
                task,
                turn: turnKind,
                result
            });
            metrics.observe(
                'reactor_ai_turn_seconds',
                'Time an AI turn took, start to end.',
                seconds(),
                { task, turn: turnKind }
            );
            try {
                await addUsage(requestId, usage);
            } catch (error) {
                (req.log ?? console).error(error);
            }
            if (!res.writableEnded && !res.destroyed) {
                res.end();
            }
        }
    }

    /** Runs `work` for the person alone, refusing them while another request of theirs runs. */
    async function oneAtATime(userId: string, work: () => Promise<void>) {
        if (busy.has(userId)) {
            throw new Refusal(429, 'AI_BUSY');
        }

        busy.add(userId);
        try {
            await work();
        } finally {
            busy.delete(userId);
        }
    }

    const handle =
        <Params>(route: (req: Request<Params>, res: Response) => Promise<void>) =>
        async (req: Request<Params>, res: Response) => {
            try {
                await route(req, res);
            } catch (error) {
                if (!(error instanceof Refusal)) {
                    throw error;
                }
                metrics.count('reactor_ai_refusals_total', 'AI requests refused, by code.', {
                    code: error.message
                });
                res.status(error.status).json({ code: error.message });
            }
        };

    router.get('/', (_req, res) => {
        res.json({ available: true });
    });

    router.post(
        '/documents/:documentId/requests',
        // The body is read only once the person may edit, so nobody else makes the server hold it.
        handle<{ documentId: string }>(async (req, res) => {
            const workspaceId = await editableDocument(db, req.userId, req.params.documentId);

            await new Promise<void>((resolve, reject) =>
                readAiRequest(req, res, (error?: unknown) => (error ? reject(error) : resolve()))
            );
            const request = readRequest(req.body);

            await oneAtATime(req.userId, async () => {
                const requestId = randomUUID();

                await db.transaction().execute(async (trx) => {
                    // Serialize reservations per person across servers, then per workspace.
                    // Release both locks before calling the model.
                    await sql`select pg_advisory_xact_lock(hashtextextended(${`ai:person:${req.userId}`}, 0))`.execute(
                        trx
                    );
                    const workspace = await trx
                        .selectFrom('workspaces')
                        .select('ai_enabled')
                        .where('id', '=', workspaceId)
                        .forUpdate()
                        .executeTakeFirst();

                    // The workspace may have been deleted, or AI turned off, since the document was checked.
                    if (!workspace) {
                        throw new Refusal(404, 'NOT_FOUND');
                    }

                    if (!workspace.ai_enabled) {
                        throw new Refusal(403, 'AI_OFF');
                    }

                    if (await reachedLimits(trx, limits, req.userId, workspaceId)) {
                        throw new Refusal(429, 'AI_LIMIT_REACHED');
                    }

                    await trx
                        .insertInto('ai_requests')
                        .values({
                            id: requestId,
                            workspace_id: workspaceId,
                            user_id: req.userId,
                            document_id: req.params.documentId,
                            task: request.task,
                            model: provider.model(request.task)
                        })
                        .execute();
                });
                await streamTurn(
                    req,
                    res,
                    requestId,
                    req.params.documentId,
                    { request, repairs: [] },
                    true
                );
            });
        })
    );

    router.post(
        '/requests/:requestId/repairs',
        handle<{ requestId: string }>(async (req, res) => {
            const { requestId } = req.params;
            const entry = kept.get(requestId);

            if (!entry || entry.userId !== req.userId || entry.until < Date.now()) {
                if (entry && entry.until < Date.now()) {
                    dropKept(requestId);
                }
                throw new Refusal(404, 'NOT_FOUND');
            }

            const problem = readProblem(req.body);

            const workspaceId = await editableDocument(db, req.userId, entry.documentId);
            await oneAtATime(req.userId, async () => {
                if (kept.get(requestId) !== entry || entry.until < Date.now()) {
                    if (kept.get(requestId) === entry && entry.until < Date.now()) {
                        dropKept(requestId);
                    }
                    throw new Refusal(404, 'NOT_FOUND');
                }

                // A repair uses more tokens, but belongs to the same counted request.
                if (await reachedLimits(db, limits, req.userId, workspaceId, false)) {
                    throw new Refusal(429, 'AI_LIMIT_REACHED');
                }

                // Consume the one repair only when it may actually start.
                dropKept(requestId);
                await streamTurn(
                    req,
                    res,
                    requestId,
                    entry.documentId,
                    {
                        ...entry.conversation,
                        repairs: [...entry.conversation.repairs, { answer: entry.answer, problem }]
                    },
                    false
                );
            });
        })
    );

    return router;
}

const PROVIDERS = ['anthropic', 'openai'] as const;

const required = (env: NodeJS.ProcessEnv, name: string) => {
    if (!env[name]) {
        throw new Error(`${name} is required when AI_PROVIDER is ${env.AI_PROVIDER}`);
    }

    return env[name];
};

/** Whether the environment names a provider, or uses the original Anthropic configuration. */
export const configuresAi = (env: NodeJS.ProcessEnv) =>
    Boolean(env.AI_PROVIDER || env.ANTHROPIC_API_KEY);

/**
 * The provider `AI_PROVIDER` names: `anthropic`, which takes `AI_API_KEY`, or
 * `openai`, any server speaking OpenAI's Chat Completions API, at `AI_BASE_URL`
 * with an optional `AI_API_KEY`. `AI_EDIT_MODEL` names the model for edits; the
 * `openai` provider has no default. Throws when the configuration is incomplete.
 */
export function providerFromEnv(
    env: NodeJS.ProcessEnv,
    fetch: typeof globalThis.fetch = globalThis.fetch
): AiProvider {
    const models: Partial<Record<AiTask, string>> = env.AI_EDIT_MODEL
        ? { edit: env.AI_EDIT_MODEL }
        : {};

    switch (env.AI_PROVIDER || (env.ANTHROPIC_API_KEY ? 'anthropic' : undefined)) {
        case 'anthropic':
            return anthropicProvider({
                apiKey: env.AI_API_KEY || env.ANTHROPIC_API_KEY || required(env, 'AI_API_KEY'),
                models,
                fetch
            });
        case 'openai':
            return openAiProvider({
                baseUrl: env.AI_BASE_URL || 'https://api.openai.com/v1',
                apiKey: env.AI_API_KEY,
                models: { edit: required(env, 'AI_EDIT_MODEL') },
                fetch
            });
        default:
            throw new Error(`AI_PROVIDER is one of ${PROVIDERS.join(', ')}`);
    }
}
