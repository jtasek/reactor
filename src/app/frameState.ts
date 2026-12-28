import { setShapesSelected } from './shapeSelection';
import type { Document, Frame } from './types';
import { untracked } from './untracked';

/** Missing parents and every edge inside a cycle are roots in the local view only. */
export function frameParents(frames: Record<string, Frame>) {
    const parents = new Map<string, string | undefined>();
    const done = new Set<string>();

    for (const id of Object.keys(frames)) {
        const path: string[] = [];
        const visited = new Map<string, number>();
        let current: string | undefined = id;

        while (current !== undefined && Object.hasOwn(frames, current) && !done.has(current)) {
            const cycle = visited.get(current);

            if (cycle !== undefined) {
                path.slice(cycle).forEach((member) => parents.set(member, undefined));
                break;
            }

            visited.set(current, path.length);
            path.push(current);
            const parent: string | undefined = frames[current].parentFrameId;
            parents.set(
                current,
                parent !== undefined &&
                    Object.hasOwn(frames, parent) &&
                    frames[parent].kind !== 'view'
                    ? parent
                    : undefined
            );
            current = parent;
        }

        path.forEach((member) => done.add(member));
    }

    return parents;
}

/**
 * `id` and its parents, innermost first, as `frameParents` gives them. It reads only that
 * chain, so what resolves one shape at a time doesn't read every frame for each.
 */
export function frameChain(frames: Record<string, Frame>, id: string | undefined) {
    const chain: string[] = [];
    let current = id;

    while (current !== undefined && Object.hasOwn(frames, current)) {
        const parent: string | undefined = frames[current].parentFrameId;
        const cycle = chain.indexOf(current);

        if (cycle >= 0) {
            return chain.slice(0, cycle + 1);
        }

        chain.push(current);
        current =
            parent !== undefined && Object.hasOwn(frames, parent) && frames[parent].kind !== 'view'
                ? parent
                : undefined;
    }

    return chain;
}

/** The source of an inherited restriction; absent means visible or editable. */
export interface FrameState {
    hiddenBy?: string;
    lockedBy?: string;
}

/** Resolve once per document change; positions and sizes do not affect inherited state. */
export function projectFrameStates(frames: Record<string, Frame>): Record<string, FrameState> {
    const parents = frameParents(frames);
    const states = new Map<string, FrameState>();

    for (const id of Object.keys(frames)) {
        const path: string[] = [];
        let current: string | undefined = id;

        while (current !== undefined && !states.has(current)) {
            path.push(current);
            current = parents.get(current);
        }

        for (const child of path.reverse()) {
            const parent = parents.get(child);
            const inherited = parent === undefined ? undefined : states.get(parent);
            states.set(child, {
                hiddenBy: inherited?.hiddenBy ?? (!frames[child].visible ? child : undefined),
                lockedBy: inherited?.lockedBy ?? (frames[child].locked ? child : undefined)
            });
        }
    }

    return Object.fromEntries(states);
}

/** Plain hydrated documents have not evaluated derived store fields yet. */
export const frameStatesOf = (document: Pick<Document, 'frames' | 'frameStates'>) =>
    typeof document.frameStates === 'object'
        ? document.frameStates
        : projectFrameStates(document.frames);

export function frameState(
    document: Pick<Document, 'frames' | 'frameStates'>,
    id: string | undefined
) {
    if (id === undefined) {
        return undefined;
    }

    const states = frameStatesOf(document);

    return Object.hasOwn(states, id) ? states[id] : undefined;
}

/**
 * Whether frames are shown, with inherited states resolved once for every id asked about.
 * On a plain snapshot, with no derived states, each lookup would walk every frame again.
 */
export function frameVisibility(document: Pick<Document, 'frames' | 'frameStates'>) {
    const states = frameStatesOf(document);

    // States have exactly the frames' keys: an id with no state is not a frame.
    return (id: string) => Object.hasOwn(states, id) && states[id].hiddenBy === undefined;
}

export const isFrameVisible = (document: Document, id: string) => frameVisibility(document)(id);

export const isFrameLocked = (document: Document, id: string) =>
    document.locked || frameState(document, id)?.lockedBy !== undefined;

export function lockedFrameForShapes(document: Document, ids: string[]) {
    const states = frameStatesOf(document);

    return ids.some(
        (id) => states[document.shapes[id]?.parentFrameId ?? '']?.lockedBy !== undefined
    );
}

/** Shapes a hidden frame holds cannot stay selected, as hiding a shape unselects it. */
export function unselectHiddenFrameShapes(document: Document) {
    const states = frameStatesOf(document);

    if (!Object.values(states).some((state) => state.hiddenBy !== undefined)) {
        return;
    }

    setShapesSelected(
        document,
        untracked(document).shapeSelection.filter(
            (id) =>
                states[untracked(document).shapes[id]?.parentFrameId ?? '']?.hiddenBy !== undefined
        ),
        false
    );
}
