// Selection overlays load with the editor, keeping projection code out of startup.
import { useEffect, useRef, useState } from 'react';
import { useAppState, useEffects } from './hooks';
import { localComponents } from './componentSelection';
import { hoveredGroupsIds } from './membership';
import type { GroupFrame } from './membership';
import { editorHelpers, editorLoaded } from './editorHelpers';
import { sharedProperties, type PropertyRow } from './properties';
import { useShapeState } from './shapeState';
import { selectionMenuShown } from './selectionMenu';
import { useStoreAnswer } from './storeAnswer';
import { untracked } from './untracked';
import {
    measuredBoxes,
    selectionMenuPlacement,
    snappedBox,
    selectionOverlay,
    type SelectionOverlay
} from './selectionOverlays';

/** Selection changes need not repaint the selected shape's artwork. */
export const useShapeSelected = (shapeId: string) =>
    useShapeState().currentDocument.shapes[shapeId]?.selected ?? false;

/**
 * Resolve geometry outside components that subscribe to every pointer move. A
 * placed Screen view is read through every shape of it: see `useStoreAnswer`.
 */
export const useSelectionOverlay = () =>
    useStoreAnswer((state) => {
        if (
            state.events.pointer.dragging ||
            state.editingText?.documentId === state.currentDocumentId
        ) {
            return null;
        }

        return selectionOverlay(state);
    }, []);

export const useSelectionMenuPlacement = (overlay: SelectionOverlay | null) => {
    const { viewSize } = useEffects();
    const [viewport, setViewport] = useState(viewSize);
    const shownRef = useRef(false);

    useEffect(() => {
        const resize = () => setViewport(viewSize());
        window.addEventListener('resize', resize);

        return () => window.removeEventListener('resize', resize);
    }, [viewSize]);

    // Pointer movement changes visibility only. Reproject corners on geometry or camera changes.
    const placement = useStoreAnswer(
        (state) => selectionMenuPlacement(state, viewport, overlay),
        [overlay, viewport]
    );
    const shown = useStoreAnswer(
        (state) => {
            const next = Boolean(
                overlay &&
                placement &&
                selectionMenuShown(
                    overlay.extent,
                    state.currentDocument.camera,
                    state.events.pointer,
                    placement.menu,
                    shownRef.current
                )
            );
            shownRef.current = next;

            return next;
        },
        [overlay, placement]
    );

    return { placement, viewport, shown };
};

export const useMeasuredBoxes = (overlay: SelectionOverlay | null) =>
    useAppState((state) => measuredBoxes(state, overlay));

export const useSnappedBox = () => useAppState(snappedBox);

/**
 * Each group's box and rotation, for finding the group under the pointer: see
 * `groupFrames`. They are read through every grouped shape, so through
 * `useStoreAnswer`, and worked out again when a shape's geometry changes, not
 * as the pointer moves. None once a gesture moves beyond a click, as a drag
 * highlights no group, so moving shapes does not work out every group's box on
 * each step.
 */
export const useGroupFrames = () => {
    const moving = useAppState((state) => {
        const { gesture } = state.events.pointer;

        return 'moved' in gesture && gesture.moved;
    });

    return useStoreAnswer((state) => (moving ? null : state.currentDocument.groupFrames), [moving]);
};

/** The groups the pointer highlights, in `frames`: see `hoveredGroupsIds`. */
export const useHoveredGroupsIds = (frames: Record<string, GroupFrame | undefined> | null) =>
    useAppState((state) => {
        if (!frames) {
            return [];
        }
        const document = state.currentDocument;
        const { componentMembersIds } = document;

        return hoveredGroupsIds(
            document,
            state.enteredGroupId,
            state.events.pointer,
            frames,
            state.session.hoveredShapeId
        ).filter(
            (id) =>
                !document.groups[id].shapesIds.every((shapeId) => componentMembersIds.has(shapeId))
        );
    });

/**
 * The properties the selected shapes share, as the inspector lists them. During a
 * gesture they are kept, and the gesture is read untracked, so neither a press nor
 * its moves render the inspector again; they are read again once `gestureEnds`
 * changes, as the gesture ends.
 * A placed Screen view is read through every shape of it: see `useStoreAnswer`.
 */
export const useSelectedShapesProperties = (gestureEnds: number) => {
    const held = useRef<PropertyRow[]>([]);

    return useStoreAnswer(
        (state) => {
            const document = state.currentDocument;
            const { kind } = untracked(state).events.pointer.gesture;

            if (kind !== 'idle') {
                return held.current;
            }

            const rows = sharedProperties(document.selectedShapes, document);
            if (state.events.pointer.screenView && editorLoaded()) {
                held.current = editorHelpers().pointer.selectedViewProperties(state, rows);

                return held.current;
            }
            held.current = rows;

            return held.current;
        },
        [gestureEnds]
    );
};

/**
 * The shapes of the groups not double-clicked into, which are not highlighted
 * one by one under the pointer, as a press there selects their group.
 */
export const useShapesInClosedGroupsIds = () => {
    return useAppState((state) => {
        const document = state.currentDocument;
        const entered = new Set(
            (state.enteredComponentId &&
                document.components[state.enteredComponentId]?.shapesIds) ||
                []
        );
        return [
            ...Object.values(document.groups)
                .filter((group) => group.id !== state.enteredGroupId)
                .flatMap((group) => group.shapesIds)
                .filter((id) => !entered.has(id)),
            ...localComponents(document)
                .filter((component) => component.id !== state.enteredComponentId)
                .flatMap((component) => component.shapesIds)
        ];
    });
};

/** The shapes of the groups selected as one, which draw one selection for them. */
export const useShapesInSelectedGroupsIds = () => {
    return useAppState((state) => {
        const { groups } = state.currentDocument;

        const document = state.currentDocument;
        const entered = new Set(
            (state.enteredComponentId &&
                document.components[state.enteredComponentId]?.shapesIds) ||
                []
        );
        return [
            ...document.selectedGroupsIds
                .flatMap((id) => groups[id].shapesIds)
                .filter((id) => !entered.has(id)),
            ...document.selectedComponentsIds.flatMap((id) => document.components[id].shapesIds)
        ];
    });
};
