import type { Context } from './index';
import type { Box, Document, Size } from './types';
import { hitTolerance } from './geometry';
import { drawnBox, drawnExtent, selectionContainer, type GroupFrame } from './membership';
import { componentScreenView, pointerDocument } from './screenViewEditing';
import { isScreenSourceShape, screenOwners } from './screenViews';
import { selectionButtons } from './selectionMenu';
import { topShapeAtPoint } from './spatialIndex';
import { renderedShape } from './frameLayout';
import { getShapeBounds, isShapeVisible } from './utils';

type State = Context['state'];

export interface SelectionOverlay {
    document: Document;
    extent: Box;
    frame: GroupFrame;
    viewId: string | null;
}

function selectionFrame(document: Document, extent: Box): GroupFrame {
    const ids = document.selectedShapesIds;
    const container = selectionContainer(document);

    if (container) {
        const frames = container.type === 'group' ? document.groupFrames : document.componentFrames;

        return frames[container.id] ?? { box: extent, rotation: 0 };
    }

    if (ids.length === 1) {
        const shape = renderedShape(document, ids[0]);

        return { box: getShapeBounds(shape), rotation: shape.rotation ?? 0 };
    }

    return { box: extent, rotation: 0 };
}

/** Geometry for one selection in its editing context; never fall back to hidden source artwork. */
export function selectionOverlay(state: State): SelectionOverlay | null {
    const document = state.currentDocument;
    const ids = document.selectedShapesIds;

    if (ids.length === 0) {
        return null;
    }

    const owners = screenOwners(document.frames);
    const inScreen =
        (!document.editingComponentId || componentScreenView(state)) &&
        (Boolean(document.components[document.editingComponentId ?? '']?.sourceOnly) ||
            ids.some((id) => owners.get(document.shapes[id]?.parentFrameId ?? '')));

    if (!inScreen) {
        return document.selectionExtent
            ? {
                  document,
                  extent: document.selectionExtent,
                  frame: selectionFrame(document, document.selectionExtent),
                  viewId: null
              }
            : null;
    }

    const address = state.events.pointer.screenView;

    if (!address || address.documentId !== document.id) {
        return null;
    }

    const placed = pointerDocument(state);

    if (!ids.every((id) => placed.shapes[id])) {
        return null;
    }

    const extent = drawnExtent(placed, ids);

    return extent
        ? {
              document: { ...placed, selectionExtent: extent },
              extent,
              frame: selectionFrame(placed, extent),
              viewId: address.viewId
          }
        : null;
}

export function selectionMenuPlacement(
    state: State,
    viewport: Size,
    overlay = selectionOverlay(state)
) {
    if (!overlay || state.events.pointer.dragging) {
        return null;
    }

    return selectionButtons(overlay.frame, state.currentDocument.camera, viewport);
}

/** Alt measures compare artwork within the selected view, including rotated bounds. */
export function measuredBoxes(state: State, overlay = selectionOverlay(state)) {
    const { keyboard, pointer } = state.events;

    if (!keyboard.altKey || !pointer.inside || pointer.gesture.kind !== 'idle') {
        return null;
    }

    if (!overlay || pointer.hoveredScreenViewId !== overlay.viewId) {
        return null;
    }

    const { document, extent: selection, viewId } = overlay;
    const owners = viewId ? null : screenOwners(document.frames);
    const tolerance = hitTolerance(state.currentDocument.camera.scale);
    const target = topShapeAtPoint(
        document,
        pointer.current,
        tolerance,
        (shape) =>
            !shape.selected &&
            !(owners && isScreenSourceShape(document, owners, shape.id)) &&
            isShapeVisible(document, shape.id)
    );

    return target ? { selection, target: drawnBox(target) } : null;
}

/** Snap targets and the resized box must share the pressed view's coordinate system. */
export function snappedBox(state: State) {
    const { gesture } = state.events.pointer;

    if (
        (gesture.kind === 'resizing' ||
            gesture.kind === 'resizingGroup' ||
            gesture.kind === 'resizingComponent') &&
        (gesture.snapLines.x !== null || gesture.snapLines.y !== null)
    ) {
        const document = pointerDocument(state);
        const ids = gesture.kind === 'resizing' ? [gesture.shapeId] : Object.keys(gesture.shapes);

        return drawnExtent(
            document,
            ids.filter((id) => document.shapes[id] && isShapeVisible(document, id))
        );
    }

    if (
        gesture.kind !== 'moving' ||
        !gesture.dragged ||
        !gesture.box ||
        (gesture.snapLines.x === null && gesture.snapLines.y === null)
    ) {
        return null;
    }

    const { topLeft, width, height } = gesture.box;
    const left = topLeft.x + gesture.movedBy.x;
    const top = topLeft.y + gesture.movedBy.y;

    return {
        topLeft: { x: left, y: top },
        bottomRight: { x: left + width, y: top + height },
        width,
        height
    };
}
