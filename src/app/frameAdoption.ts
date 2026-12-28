import { renderedFrame } from './frameLayout';
import { frameContents, frameParents } from './frameMembership';
import { isFrameLocked, isFrameVisible } from './frameState';
import { drawnExtent, putShapesInFrame } from './membership';
import { viewLayoutRoot } from './screenLayouts';
import { canEditThroughView, sourceOffset } from './screenViewEditing';
import { screenOwners } from './screenViews';
import { translateShape } from './geometry';
import type { Context } from './index';
import type { Box, Document, Frame, Point } from './types';

type State = Context['state'];

export const frameBox = (frame: Pick<Frame, 'position' | 'size'>): Box => ({
    topLeft: frame.position,
    bottomRight: {
        x: frame.position.x + frame.size.width,
        y: frame.position.y + frame.size.height
    },
    ...frame.size
});

/** Shapes dragged as one, where the drag began, and the frame that held them. */
export interface CarriedShapes {
    ids: string[];
    box: Box;
    from?: string;
}

const holds = (outer: Box, inner: Box) =>
    inner.topLeft.x >= outer.topLeft.x &&
    inner.topLeft.y >= outer.topLeft.y &&
    inner.bottomRight.x <= outer.bottomRight.x &&
    inner.bottomRight.y <= outer.bottomRight.y;

const touches = (a: Box, b: Box) =>
    a.topLeft.x < b.bottomRight.x &&
    b.topLeft.x < a.bottomRight.x &&
    a.topLeft.y < b.bottomRight.y &&
    b.topLeft.y < a.bottomRight.y;

const moved = (box: Box, by: Point): Box => ({
    ...box,
    topLeft: { x: box.topLeft.x + by.x, y: box.topLeft.y + by.y },
    bottomRight: { x: box.bottomRight.x + by.x, y: box.bottomRight.y + by.y }
});

/**
 * The frames and pages on the canvas that take in what is put on them, smallest first.
 * A stack places its own items, so it takes none this way.
 */
function openFrames(state: State) {
    const document = state.currentDocument;
    const owners = screenOwners(document.frames);

    return Object.values(document.frames)
        .filter((frame) => {
            if (frame.kind === 'view') {
                return (
                    canEditThroughView(state, frame.id) && !viewLayoutRoot(document, frame)?.stack
                );
            }

            return (
                !frame.stack &&
                !owners.get(frame.id) &&
                isFrameVisible(document, frame.id) &&
                !isFrameLocked(document, frame.id)
            );
        })
        .map((frame) => ({
            id: frame.id,
            box: frameBox(renderedFrame(document, frame.id) ?? frame)
        }))
        .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);
}

/** The smallest open frame a box lies fully inside. */
export const frameAround = (state: State, box: Box, frames = openFrames(state)) =>
    frames.find((frame) => holds(frame.box, box))?.id;

/** Moves canvas shapes into a frame, or a page through one of its sizes; else onto the canvas. */
function putInto(state: State, ids: string[], targetId: string | undefined) {
    const document = state.currentDocument;
    const target = targetId === undefined ? undefined : document.frames[targetId];
    const page = target?.kind === 'view' ? viewLayoutRoot(document, target) : undefined;

    if (target && page) {
        const offset = sourceOffset(target, page);
        ids.forEach((id) => translateShape(document.shapes[id], offset));
        state.events.pointer.screenView = { documentId: document.id, viewId: target.id };
    }

    putShapesInFrame(document, ids, page?.id ?? targetId);
}

/** Puts a shape just drawn on the canvas into the frame it lies in. */
export function adoptDrawn(state: State, shapeId: string) {
    const box = drawnExtent(state.currentDocument, [shapeId]);
    const frameId = box && frameAround(state, box);

    if (frameId) {
        putInto(state, [shapeId], frameId);
    }
}

/** The dragged shapes that can change frame, each group and its shapes as one. */
export function carriedShapes(document: Document, shapeIds: string[]): CarriedShapes[] {
    const pending = new Set(shapeIds);
    const owners = screenOwners(document.frames);
    const grouped = new Map(
        Object.values(document.groups).flatMap(({ shapesIds }) =>
            shapesIds.map((id): [string, string[]] => [id, shapesIds])
        )
    );
    const carried: CarriedShapes[] = [];

    for (const id of shapeIds) {
        if (!pending.has(id)) {
            continue;
        }

        const ids = [...(grouped.get(id) ?? [id])];
        const from = document.shapes[id].parentFrameId;
        const fixed =
            ids.some(
                (member) => !pending.has(member) || document.componentMembersIds.has(member)
            ) ||
            (from !== undefined && (owners.get(from) || document.frames[from]?.stack));
        const box = fixed ? null : drawnExtent(document, ids);

        ids.forEach((member) => pending.delete(member));

        if (box) {
            carried.push({ ids, box, from });
        }
    }

    return carried;
}

/**
 * Where the carried shapes belong once dragged `by`: in the frame they lie fully
 * inside, else in the frame they left from while they still touch it, else on the canvas.
 */
export function landings(state: State, carried: CarriedShapes[], by: Point) {
    const document = state.currentDocument;
    const frames = openFrames(state);
    const parents = frameParents(document.frames);
    const inside = (id: string, outer: string) => {
        for (let parent = parents.get(id); parent; parent = parents.get(parent)) {
            if (parent === outer) {
                return true;
            }
        }

        return false;
    };

    return carried.flatMap(({ ids, box, from }) => {
        const at = moved(box, by);
        const around = frameAround(state, at, frames);
        const source = document.frames[from ?? ''];
        const stays =
            source !== undefined &&
            touches(frameBox(renderedFrame(document, source.id) ?? source), at) &&
            (around === undefined || inside(source.id, around));

        return stays || around === from ? [] : [{ ids, to: around }];
    });
}

/** Ends a drag: what changed frame joins its new one, in the drag's own undo step. */
export const land = (state: State, carried: CarriedShapes[], by: Point) =>
    landings(state, carried, by).forEach(({ ids, to }) => putInto(state, ids, to));

/** The canvas shapes lying fully inside a frame that no frame holds, whole groups only. */
export function looseShapesOn(document: Document, frameId: string) {
    const frame = document.frames[frameId];
    const held = new Set(frameContents(document, frameId).shapes);
    const loose = document.shapesIds.filter(
        (id) => !held.has(id) && document.shapes[id].parentFrameId === undefined
    );
    const box = frameBox(renderedFrame(document, frameId) ?? frame);

    return carriedShapes(document, loose)
        .filter((carried) => holds(box, carried.box))
        .flatMap(({ ids }) => ids);
}

/** The plain canvas frames lying fully inside a frame. */
export function looseFramesOn(document: Document, frameId: string) {
    const parents = frameParents(document.frames);
    const box = frameBox(document.frames[frameId]);

    return Object.values(document.frames)
        .filter(
            (frame) =>
                frame.id !== frameId &&
                (frame.kind ?? 'frame') === 'frame' &&
                !parents.get(frame.id) &&
                !isFrameLocked(document, frame.id) &&
                holds(box, frameBox(renderedFrame(document, frame.id) ?? frame))
        )
        .map((frame) => frame.id);
}
