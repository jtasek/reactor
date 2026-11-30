import type { Context } from 'src/app';
import { instanceComponentId } from 'src/app/componentSource';
import type { Box, Document } from 'src/app/types';
import { untracked } from 'src/app/untracked';
import { KEEPS_SHAPE_BOUNDS } from 'src/events/computed/pointer';

/** Whether a frame, or a frame it is in, is the selected frame. */
const inSelectedFrame = (document: Document, frameId: string | undefined) => {
    const selected = document.selectedFrameId;
    const seen = new Set<string>();

    for (let id = frameId; selected !== undefined && id !== undefined; ) {
        if (id === selected) {
            return true;
        }

        if (seen.has(id)) {
            return false;
        }

        seen.add(id);
        id = document.frames[id]?.parentFrameId;
    }

    return false;
};

/**
 * Whether a shape of the component's source is selected, or of the source of an
 * instance in it, however deep: moving it changes the component's instances.
 */
const sourceSelected = (
    document: Document,
    componentId: string,
    seen = new Set<string>()
): boolean =>
    !seen.has(componentId) &&
    Boolean(seen.add(componentId)) &&
    (document.components[componentId]?.shapesIds ?? []).some((memberId) => {
        const member = document.shapes[memberId];

        return (
            member?.selected ||
            (member?.type === 'instance' &&
                sourceSelected(document, instanceComponentId(document, member), seen))
        );
    });

/**
 * Whether a shape is measured where drawn: not while a gesture keeps its bounds
 * itself. Gestures change selected shapes, which `boundsHeld` answers for, so
 * other shapes read the gesture only when a gesture moves them too, and do not
 * render again as gestures begin and end.
 */
export const isMeasuringShape = (state: Context['state'], id: string, visible: boolean) => {
    const shape = state.currentDocument.shapes[id];

    // A frame drag moves its descendants, and only a selected frame is dragged, so
    // only the selected frame's descendants read the gesture besides selected shapes.
    if (inSelectedFrame(state.currentDocument, shape?.parentFrameId)) {
        const gesture = state.events.pointer.gesture;

        if (gesture.kind === 'editingFrame' && gesture.shapes[id]) {
            return false;
        }
    }

    // Editing a component's source changes its instances though they are not
    // selected, so then they wait for the gesture to end too. Other instances,
    // and hidden ones, which are not measured, do not read the gesture, so they
    // do not render again as drags begin and end. An instance is drawn again as it
    // is selected or unselected, by its outline, to read this anew.
    if (shape?.type === 'instance' && !shape.selected) {
        const document = state.currentDocument;

        if (!visible) {
            return true;
        }

        const sourceEdited =
            state.enteredComponentId !== null ||
            sourceSelected(document, instanceComponentId(document, shape));

        return !sourceEdited || !state.events.pointer.keepsShapeBounds;
    }

    return true;
};

/**
 * Whether a gesture keeps a shape's bounds because it is selected, read without
 * tracking: the shape's outline, which reads the selection, draws the shape again
 * once this ends (see `ShapeOutline`), so selecting does not draw the shape.
 */
export const boundsHeld = (state: Context['state'], id: string) => {
    const plain = untracked(state);

    return (
        Boolean(plain.documents[plain.currentDocumentId]?.shapes[id]?.selected) &&
        KEEPS_SHAPE_BOUNDS[plain.events.pointer.gesture.kind]
    );
};

type Measurement = { id: string; bounds: Box };

let pending: Measurement[] = [];

/**
 * Stores a measured box with the others measured in the same commit, in one
 * store flush before the frame is painted. One action per shape flushed the
 * store, and woke everything that reads it, once per shape drawn.
 */
export function queueMeasuredBounds(
    store: (measurements: Measurement[]) => void,
    measurement: Measurement
) {
    pending.push(measurement);

    if (pending.length > 1) {
        return;
    }

    queueMicrotask(() => {
        const measurements = pending;

        pending = [];
        store(measurements);
    });
}
