import { renderedShape } from './frameLayout';
import { variableContext } from './variableModes';
import {
    snapshot as json,
    useSelector,
    useStore,
    useStoreReaction,
    useTrackedState
} from '../store';
import { commandsFor, commandsIn, getCommands } from './actions';
import type { AppActions, AppEffects, AppState, Context } from '.';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { isShapeLocked } from './utils';
import { type ContainerStates, containerStatesOf } from './containerState';
import type { CommandPlace, CommandScope, VariableContext } from './types';
import { takesEditorInput } from '../events/input';
import { editorLoaded, subscribeToEditorHelpers } from './editorHelpers';
import { componentSource } from './componentSource';
import { groupFrame, selectionScope } from './membership';
import { documentHistory } from './session';
import { documentRevision } from './documentRevision';
import {
    useCommandEnabled,
    useCommandOn,
    useCommandsEnabled,
    useCommandsOn
} from './commandAvailability';

export { useCommandEnabled, useCommandOn, useCommandsEnabled, useCommandsOn };

export const useActions = () => useStore<AppState, AppActions, AppEffects>().actions;
export const useEffects = () => useStore<AppState, AppActions, AppEffects>().effects;
export const useReaction = () => useStoreReaction<AppState>();

/** Reads the current opaque session revision of `documentId` without subscribing to edits. */
export const useDocumentRevision = () => {
    const store = useStore<AppState, AppActions, AppEffects>();

    return useCallback((documentId: string) => documentRevision(store.state, documentId), [store]);
};

/**
 * Reads from the reactive store and subscribes only to the exact signals accessed
 * inside `select(state)` and any nested properties read during the component's render.
 */
export const useAppState = <T>(select: (state: Context['state']) => T): T =>
    useTrackedState(select);

export const useConfig = () => {
    return useAppState((state) => state.config);
};

export const useDocumentReset = () =>
    useAppState((state) =>
        state.resetDocumentId === state.currentDocumentId
            ? state.documents[state.resetDocumentId]?.name
            : undefined
    );

export const useDebugMode = () => {
    return useConfig().debugMode;
};

export const useCommands = () => {
    return getCommands();
};

/** The commands offered in `place`: see `commandsIn`. */
export const usePlacedCommands = (place: CommandPlace) => commandsIn(place);

/** The commands an item of `scope` offers in its menu: see `commandsFor`. */
export const useScopedCommands = (scope: CommandScope | null) =>
    scope === null ? [] : commandsFor(scope);

/** What the selection is, for its menus' commands: see `selectionScope`. */
export const useSelectionScope = () =>
    useAppState((state) => selectionScope(state.currentDocument));

export const useComponents = () => {
    return useCurrentDocument()?.components;
};

export const useComponentSource = (componentId: string | null) =>
    useAppState((state) =>
        componentId === null ? null : componentSource(state.currentDocument, componentId)
    );

export const useKeyboard = () => {
    return useAppState((state) => state.events.keyboard);
};

export const usePointer = () => {
    return useAppState((state) => state.events.pointer);
};

export const usePointerPosition = () => {
    return useAppState((state) => state.events.pointer.current);
};

export const useGesture = () => {
    return useAppState((state) => state.events.pointer.gesture);
};

/** The image the image tool draws, once one is chosen. */
export const useImageToPlace = () => {
    return useAppState((state) => state.tools.imageToPlace);
};

export const useActiveToolsIds = () => {
    return useAppState((state) => state.tools.activeToolsIds);
};

export const useDocumentsLayout = () => {
    return useAppState((state) => state.config.documentsLayout);
};

export const usePanelLayout = () => {
    return useAppState((state) => state.config.panelLayout);
};

export const useControls = () => {
    return useAppState((state) => state.ui);
};

export const useCurrentDocument = () => {
    return useAppState((state) => state.currentDocument);
};

export const useDocumentName = () => {
    return useAppState((state) => state.currentDocument.name);
};

export const useDocumentFilter = () => {
    return useAppState((state) => state.session.filter);
};

/** Whether `shapeId` is currently hovered; skips re-renders for all other shapes. */
export const useIsShapeHovered = (shapeId: string) =>
    useSelector(
        useCallback(
            (state: Context['state']) => state.session.hoveredShapeId === shapeId,
            [shapeId]
        )
    );

/** Undo/redo availability for the active document (or `documentId`). */
export const useDocumentHistory = (documentId?: string) =>
    useAppState((state) => documentHistory(state, documentId));

export const useSelectedShapesIds = () => {
    return useAppState((state) => state.currentDocument.selectedShapesIds);
};

export const useLayersIds = () => {
    return useAppState((state) => state.currentDocument.layersIds);
};

export const useGroupsIds = () => {
    return useAppState((state) => state.currentDocument.groupsIds);
};

export const useNotifications = () => {
    return useAppState((state) => state.notifications);
};

export const useCurrentPage = () => {
    return useAppState((state) => state.currentPage);
};

/** Whether the editor takes shortcuts and the clipboard now. */
export const useTakesEditorInput = () => {
    // The store does not track whether the editor has loaded: ask again once it has.
    const loaded = useSyncExternalStore(subscribeToEditorHelpers, editorLoaded);

    return useAppState(
        useCallback((state: Context['state']) => loaded && takesEditorInput(state), [loaded])
    );
};

export const useLoading = () => {
    return useAppState((state) => state.loading);
};

/** Whether this copy's documents are saved and synced. */
export const useSaveStatus = () => useAppState((state) => state.saveStatus);

export const useAccount = () => {
    return useAppState((state) => state.account);
};

export const useCamera = () => {
    return useAppState((state) => state.currentDocument.camera);
};

/** The camera's zoom, for overlays drawn at a constant size on screen. */
export const useCameraScale = () => {
    return useAppState((state) => state.currentDocument.camera.scale);
};

export const useDocument = (id: string) => {
    return useAppState((state) => state.documents[id]);
};

export const useDocuments = () => {
    return useAppState((state) => state.documents) ?? [];
};

export const useDocumentsIds = () => {
    return useAppState((state) => state.documentsIds);
};

export const useCurrentDocumentId = () => {
    return useAppState((state) => state.currentDocumentId);
};

export const useShape = (id: string) => {
    return useAppState((state) => renderedShape(state.currentDocument, id));
};

export const useShapes = () => {
    return useCurrentDocument()?.shapes ?? [];
};

/** Shape ids in draw order, copied so a render tracks the list rather than each id. */
export const useShapesIds = () => {
    return useAppState((state) => state.currentDocument.shapesIds.slice());
};

export const useGuides = () => {
    return useCurrentDocument()?.guides ?? [];
};

export const useDocumentLocked = () => useAppState((state) => state.currentDocument.locked);

export const useGroup = (id: string) => {
    return useCurrentDocument()?.groups[id];
};

/** The groups selected as one. */
export const useSelectedGroupsIds = () => {
    return useAppState((state) => state.currentDocument.selectedGroupsIds);
};

/** Where the selection's menu goes; none without a selection or during a drag. */
/** The lines a dragged selection, or a resized shape's or group's edges, snapped to. */
export const useSnapLines = () =>
    useAppState((state) => {
        const { gesture } = state.events.pointer;

        if (
            gesture.kind === 'resizing' ||
            gesture.kind === 'resizingGroup' ||
            gesture.kind === 'resizingComponent'
        ) {
            return gesture.snapLines;
        }

        return gesture.kind === 'moving' && gesture.dragged ? gesture.snapLines : null;
    });

/** The gaps a dragged selection snapped to keep, and those in its row equal to them. */
export const useEqualGaps = () =>
    useAppState((state) => {
        const { gesture } = state.events.pointer;

        return gesture.kind === 'moving' && gesture.dragged ? json(gesture.equalGaps) : [];
    });

export const useGestureInProgress = () =>
    useAppState((state) => state.events.pointer.gesture.kind !== 'idle');

/** Whether the group is selected as one. */
export const useGroupSelected = (id: string) => {
    return useAppState((state) => state.currentDocument.selectedGroupsIds.includes(id));
};

/**
 * Where a group is drawn: its box and rotation, none when no shape of it is shown.
 * `states`: see `isShapeLockedExternally`.
 */
export const useGroupFrame = (id: string, states?: ContainerStates) => {
    return useAppState((state) => {
        const group = state.currentDocument.groups[id];

        return group ? groupFrame(state.currentDocument, group, states) : null;
    });
};

/**
 * Whether a group, or any of its shapes, is locked, so it cannot be resized or
 * rotated. `states`: see `isShapeLockedExternally`.
 */
export const useGroupLocked = (id: string, states?: ContainerStates) => {
    return useAppState((state) => {
        const document = state.currentDocument;
        const group = document.groups[id];

        return (
            !group || group.shapesIds.some((shapeId) => isShapeLocked(document, shapeId, states))
        );
    });
};

/** What the document's groups, layers and components hide and lock: see `ContainerStates`. */
export const useContainerStates = () =>
    useAppState((state) => containerStatesOf(state.currentDocument));

/** The one layer this screen shows, if it shows only one. */
export const useShownLayerId = () =>
    useAppState((state) => state.currentDocument.isolatedLayerId ?? undefined);

export const useActiveLayerId = () =>
    useAppState((state) => {
        const id = state.session.activeLayerId;

        return id && state.currentDocument.layers[id] ? id : null;
    });

export const useLayer = (id: string) => {
    return useCurrentDocument()?.layers[id];
};

export const useLog = () => {
    const debugMode = useDebugMode();

    return useCallback(
        (message?: unknown, ...optionalParams: unknown[]) => {
            if (debugMode) {
                console.info(message, ...optionalParams);
            }
        },
        [debugMode]
    );
};

/** This copy's color preview context; it is not document content. A document not open here, such as a template preview, has none. */
export const useVariableContext = (documentId?: string): VariableContext => {
    const next = useAppState((state) => {
        const document = state.documents[documentId ?? state.currentDocumentId];

        return document ? variableContext(document, state.previewModes[document.id]) : {};
    });
    const kept = useRef(next);
    const prev = kept.current;
    const keys = Object.keys(next);

    if (keys.length !== Object.keys(prev).length || keys.some((key) => prev[key] !== next[key])) {
        kept.current = next;
    }

    return kept.current;
};
