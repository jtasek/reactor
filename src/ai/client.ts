import { STALE_REVISION_PROBLEM } from 'src/app/documentRevision';
import type { OperationsCheck } from 'src/app/operations';
import type { AiScope } from 'src/shared/aiScope';
import { readOperations, type ProposedOperation } from './operations';

/** What a person asks of the model: the task, their words, the document and an attached image. */
export interface AiRequest {
    task: 'edit';
    prompt: string;
    context: object;
    scope?: AiScope;
    /** The image's bytes in base64. */
    image?: { data: string };
}

/** Posts JSON to the AI gateway at `path`, below `/api/ai`. */
export type Send = (path: string, body: object, signal: AbortSignal) => Promise<Response>;

export const sendToServer: Send = (path, body, signal) =>
    fetch(`/api/ai${path}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal
    });

/** What a proposal shows while it is made: each operation, the model's words, and a repair beginning. */
export type ProposalEvent =
    | { type: 'operation'; operation: ProposedOperation }
    | { type: 'message'; text: string }
    | { type: 'repairing'; problem: string };

export type ProposalResult =
    | { kind: 'proposed'; requestId: string; model: string; operations: ProposedOperation[] }
    | { kind: 'failed'; problem: string }
    | { kind: 'cancelled' };

type GatewayEvent =
    | { type: 'start'; requestId: string; model: string }
    | { type: 'operation'; operation: unknown }
    | { type: 'message'; text: string }
    | { type: 'done' }
    | { type: 'error'; code: string };

const PROBLEMS: Record<string, string> = {
    AI_LIMIT_REACHED: 'You or your workspace used up today’s AI requests. Try again tomorrow.',
    AI_BUSY: 'Another AI request of yours is still running.',
    AI_REFUSED: 'The model declined this request.',
    AI_INCOMPLETE: 'The answer was too long. Ask for a smaller change.',
    NOT_FOUND: 'This document is not on the server yet. Try again in a moment.',
    FORBIDDEN: 'You may not change this document.',
    AI_OFF: 'An admin turned AI off for this workspace.'
};

const FAILED = 'The model could not be reached. Try again.';

class Refusal extends Error {}

/** One answer of the model: each operation read, or why it could not be. */
interface Answer {
    requestId: string;
    model: string;
    readings: Array<{ operation: ProposedOperation } | { problem: string }>;
    messages: string[];
    sourceIndices: number[];
    composed: boolean;
}

async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<GatewayEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    try {
        for (let read = await reader.read(); !read.done; read = await reader.read()) {
            buffer += decoder.decode(read.value, { stream: true });

            const lines = buffer.split('\n');

            buffer = lines.pop() ?? '';
            for (const line of lines.filter(Boolean)) {
                yield JSON.parse(line) as GatewayEvent;
            }
        }

        buffer += decoder.decode();
        if (buffer.trim()) {
            yield JSON.parse(buffer) as GatewayEvent;
        }
    } finally {
        reader.releaseLock();
    }
}

/** Reads a streamed answer, telling `onEvent` each operation and message; refuses a failed one. */
async function receive(
    response: Response,
    onEvent: (event: ProposalEvent) => void,
    signal: AbortSignal,
    reservedKeys: readonly string[],
    context: object
): Promise<Answer> {
    if (!response.ok || !response.body) {
        const { code } = (await response.json().catch(() => ({}))) as { code?: string };

        throw new Refusal((code && PROBLEMS[code]) ?? FAILED);
    }

    const answer: Answer = {
        requestId: '',
        model: '',
        readings: [],
        messages: [],
        sourceIndices: [],
        composed: false
    };
    let sourceIndex = 0;
    const keys = new Set(reservedKeys);

    for await (const event of readLines(response.body)) {
        signal.throwIfAborted();
        switch (event.type) {
            case 'start':
                answer.requestId = event.requestId;
                answer.model = event.model;
                break;
            case 'operation': {
                const source = sourceIndex++;
                if (
                    event.operation &&
                    typeof event.operation === 'object' &&
                    'op' in event.operation &&
                    event.operation.op === 'composeScreen'
                ) {
                    answer.composed = true;
                }

                try {
                    const operations = readOperations(event.operation, keys, context);
                    operations.forEach((operation) => {
                        if ('key' in operation) {
                            keys.add(operation.key);
                        }
                        answer.readings.push({ operation });
                        answer.sourceIndices.push(source);
                        onEvent({ type: 'operation', operation });
                    });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);

                    answer.readings.push({ problem: `Operation ${source + 1}: ${message}` });
                    answer.sourceIndices.push(source);
                }
                break;
            }
            case 'message':
                answer.messages.push(event.text);
                onEvent({ type: 'message', text: event.text });
                break;
            case 'done':
                return answer;
            case 'error':
                throw new Refusal(PROBLEMS[event.code] ?? FAILED);
        }
    }

    throw new Refusal(FAILED);
}

/** The answer's operations if each was read and they apply together, else the first problem. */
function examine(
    { readings, sourceIndices }: Answer,
    check: (operations: ProposedOperation[]) => OperationsCheck
): OperationsCheck & { operations: ProposedOperation[] } {
    const operations = readings.flatMap((reading) =>
        'operation' in reading ? [reading.operation] : []
    );
    const unread = readings.findIndex((reading) => 'problem' in reading);
    const reading = readings[unread];
    // Check the revision even for malformed answers, without staging a partial batch.
    const checked = check(unread === -1 ? operations : []);

    if (!checked.valid && checked.problem === STALE_REVISION_PROBLEM) {
        return { ...checked, operations };
    }
    if (reading && 'problem' in reading) {
        return {
            valid: false,
            operation: sourceIndices[unread],
            problem: reading.problem,
            operations
        };
    }

    if (checked.valid || checked.operation === undefined) {
        return { ...checked, operations };
    }
    // One composed tool call expands to many operations: name the call the model made.
    const source = sourceIndices[checked.operation];

    return {
        ...checked,
        operation: source,
        problem: checked.problem.replace(/^Operation \d+:/, `Operation ${source + 1}:`),
        operations
    };
}

/** The proposal an answer makes, or why it makes none, as when the model only answered in words. */
function conclude(
    { requestId, model, readings, messages }: Answer,
    checked: ReturnType<typeof examine>
): ProposalResult {
    if (readings.length === 0) {
        return { kind: 'failed', problem: messages.join('\n') || 'Nothing was proposed.' };
    }

    return checked.valid
        ? { kind: 'proposed', requestId, model, operations: checked.operations }
        : { kind: 'failed', problem: checked.problem };
}

/** Catch detached artwork in screenshot-created screens without changing general operation rules. */
function checkScreenshotArtwork(operations: ProposedOperation[]): OperationsCheck {
    const screen = operations.find(
        (operation) => operation.op === 'addFrame' && operation.frame.kind === 'screen'
    );
    if (!screen || screen.op !== 'addFrame') {
        return { valid: true };
    }
    const added = operations.findIndex((operation) => operation.op === 'addShape');
    const hasParent = operations.some(
        (operation) =>
            (operation.op === 'addShape' && Boolean(operation.shape.parentFrameId)) ||
            (operation.op === 'updateShape' && typeof operation.changes.parentFrameId === 'string')
    );
    // Empty screens and Canvas-only edits remain valid. Never silently reparent artwork.
    if (added < 0 || hasParent) {
        return { valid: true };
    }

    return {
        valid: false,
        operation: added,
        problem: `The new screenshot screen is blank: all added artwork is on Canvas. Set shape.parentFrameId to the screen key "${screen.key}" (or its child layout/frame) in every addShape call for that screen, including instances. Do not use the Screen view key. Return the complete corrected batch.`
    };
}

/** Shown to the person when a screenshot repair drops the screen it was asked to fix. */
const ABANDONED_SCREEN =
    'The AI could not finish the page from this screenshot, and its retry added unrelated artwork instead. Nothing was changed. Try again, or describe the page in more detail.';

/**
 * Whether a repair of a failed screenshot composition adds new artwork without the screen it
 * was fixing. Repairs that only edit existing records (a restyle from a screenshot) still pass.
 */
function abandonsScreen(operations: ProposedOperation[]) {
    const adds = operations.some(
        (operation) => operation.op === 'addShape' || operation.op === 'addFrame'
    );
    const screen = operations.some(
        (operation) => operation.op === 'addFrame' && operation.frame.kind === 'screen'
    );
    const artwork = operations.some(
        (operation) =>
            (operation.op === 'addShape' && Boolean(operation.shape.parentFrameId)) ||
            (operation.op === 'updateShape' && typeof operation.changes.parentFrameId === 'string')
    );

    return adds && (!screen || !artwork);
}

/**
 * Asks the model for a change to a document and checks the operations it
 * proposes with `check`. When they would not apply, the problem goes back to the
 * model once. Nothing is applied: the result is the proposal to show, or why
 * there is none. Aborting `signal` stops the model and cancels the proposal.
 */
export async function propose({
    send = sendToServer,
    documentId,
    request,
    check,
    reservedKeys = [],
    signal,
    onEvent = () => {}
}: {
    send?: Send;
    documentId: string;
    request: AiRequest;
    check: (operations: ProposedOperation[]) => OperationsCheck;
    /** Complete local IDs, including records omitted from the bounded model context. */
    reservedKeys?: readonly string[];
    signal: AbortSignal;
    onEvent?: (event: ProposalEvent) => void;
}): Promise<ProposalResult> {
    const checkProposal = (operations: ProposedOperation[]): OperationsCheck => {
        const checked = check(operations);
        if (!checked.valid || !request.image) {
            return checked;
        }

        return checkScreenshotArtwork(operations);
    };
    const ask = async (path: string, body: object) => {
        signal.throwIfAborted();
        const answer = await receive(
            await send(path, body, signal),
            onEvent,
            signal,
            reservedKeys,
            request.context
        );

        signal.throwIfAborted();

        return answer;
    };

    try {
        const first = await ask(`/documents/${encodeURIComponent(documentId)}/requests`, request);
        const firstCheck = examine(first, checkProposal);

        signal.throwIfAborted();
        // A repair uses the original context and cannot fix a stale inspection.
        if (
            firstCheck.valid ||
            firstCheck.problem === STALE_REVISION_PROBLEM ||
            first.readings.length === 0 ||
            !first.requestId
        ) {
            return conclude(first, firstCheck);
        }

        const { operation, problem } = firstCheck;

        onEvent({ type: 'repairing', problem });

        const repaired = await ask(`/requests/${encodeURIComponent(first.requestId)}/repairs`, {
            operation,
            problem
        });

        const repairedCheck = examine(repaired, (operations) =>
            request.image && first.composed && abandonsScreen(operations)
                ? { valid: false, problem: ABANDONED_SCREEN }
                : checkProposal(operations)
        );

        signal.throwIfAborted();

        return conclude(repaired, repairedCheck);
    } catch (error) {
        if (signal.aborted) {
            return { kind: 'cancelled' };
        }

        return { kind: 'failed', problem: error instanceof Refusal ? error.message : FAILED };
    }
}
