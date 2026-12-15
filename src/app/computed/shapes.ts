import { projectFrameLayout } from '../frameLayout';
import { projectFrameStates } from '../frameState';
import { containerStatesOf, projectContainerStates } from '../containerState';
import { derived } from '../../store';
import { sameValue } from '../shapeState';
import { Application, Document } from '../types';
import { isShapeVisible } from '../utils';
import { listedSelectedShapesIds } from '../shapeSelection';
import { localComponents, selectedComponentsIdsOf } from '../componentSelection';
import { editorHelpers, editorLoaded } from '../editorHelpers';
import { inDrawingOrder } from '../drawOrder';
import type { Context } from '../index';
import {
    editableSelectedShapesIds as findEditableSelectedShapesIds,
    anyHidden,
    groupFrame,
    listMovableSelectedItems,
    selectedGroupsIdsOf,
    selectionExtent as findSelectionExtent
} from '../membership';

/** Whether Canvas geometry depends on context: see `needsContextualGeometry`. */
export const contextualGeometry = derived(
    (document: Document, state: Application) =>
        state.editorReady &&
        editorLoaded() &&
        editorHelpers().layout.needsContextualGeometry(document)
);

export const frameLayout = derived(
    (document: Document, state: Application) =>
        document.contextualGeometry
            ? editorHelpers().layout.canvasLayout(document, state.previewModes[document.id])
            : projectFrameLayout(document),
    sameValue
);

/** Selection and hover do not invalidate the editor's local-coordinate artwork. */
export const screenViewGeometry = derived((document: Document, state: Application) =>
    state.editorReady && editorLoaded()
        ? editorHelpers().screenViews.resolveScreenViewGeometry(
              document,
              state.previewModes[document.id]
          )
        : []
);

export const frameStates = derived(
    (document: Document) => projectFrameStates(document.frames),
    sameValue
);

/** Which shapes their groups, layers and components hide or lock: see `projectContainerStates`. */
export const containerStates = derived(
    (document: Document) => projectContainerStates(document),
    sameValue
);

export const framesIds = derived(
    (document: Document) => Object.keys(document.frames).sort(),
    sameValue
);

export const componentsIds = derived(
    (currentDocument: Document) => Object.keys(currentDocument.components),
    sameValue
);

export const sourceOnlyShapesIds = derived(
    (document: Document) =>
        new Set(
            Object.values(document.components)
                .filter((component) => component.sourceOnly && !component.library)
                .flatMap((component) => component.shapesIds)
        ),
    sameValue
);

export const selectedComponentsIds = derived(
    (document: Document, { enteredComponentId }: Application) =>
        selectedComponentsIdsOf(document, enteredComponentId),
    sameValue
);

export const editingComponentId = derived(
    (_document: Document, { enteredComponentId }: Application) => enteredComponentId
);

export const componentFrames = derived(
    (document: Document) =>
        Object.fromEntries(
            localComponents(document).map((component) => [
                component.id,
                groupFrame(document, component) ?? undefined
            ])
        ),
    sameValue
);

export const componentMembersIds = derived(
    (document: Document) =>
        new Set(localComponents(document).flatMap((component) => component.shapesIds)),
    sameValue
);

export const variablesIds = derived(
    (currentDocument: Document) =>
        Object.values(currentDocument.variables)
            .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
            .map((variable) => variable.id),
    sameValue
);

export const groupsIds = derived(
    (currentDocument: Document) => Object.keys(currentDocument.groups),
    sameValue
);

/** The groups selected as one: see `selectedGroupsIdsOf`. */
export const selectedGroupsIds = derived(
    (currentDocument: Document, { enteredGroupId, enteredComponentId }: Application) => {
        const selectedComponents = new Set(currentDocument.selectedComponentsIds);
        const componentMembers = new Set(
            localComponents(currentDocument).flatMap((component) =>
                component.id === enteredComponentId || selectedComponents.has(component.id)
                    ? component.shapesIds
                    : []
            )
        );
        return selectedGroupsIdsOf(currentDocument, enteredGroupId).filter(
            (id) =>
                !currentDocument.groups[id].shapesIds.every((shapeId) =>
                    componentMembers.has(shapeId)
                )
        );
    },
    sameValue
);

/** Each group's box and rotation, kept until its shapes change; none without a shown shape. */
export const groupFrames = derived((currentDocument: Document) => {
    const states = containerStatesOf(currentDocument);

    return Object.fromEntries(
        Object.values(currentDocument.groups).map((group) => [
            group.id,
            groupFrame(currentDocument, group, states) ?? undefined
        ])
    );
}, sameValue);

/**
 * Whether anything is hidden: see `hasHidden`. Kept until a visibility changes,
 * as Show all asks it whenever the selection changes and it reads every shape.
 */
export const hasHiddenItems = derived((currentDocument: Document) => anyHidden(currentDocument));

export const layersIds = derived(
    (currentDocument: Document) => inDrawingOrder(currentDocument.layers),
    sameValue
);

export const isolatedLayerId = derived((currentDocument: Document, state: Application) => {
    if (currentDocument.id !== state.currentDocumentId) {
        return null;
    }
    const id = state.session.isolatedLayerId;

    return id && currentDocument.layers[id] ? id : null;
});

export const selectedLayersIds = derived(
    (currentDocument: Document, state: Application) =>
        currentDocument.id === state.currentDocumentId
            ? Object.keys(state.session.selectedLayerIds).filter((id) =>
                  Boolean(currentDocument.layers[id])
              )
            : [],
    sameValue
);

export const guidesIds = derived(
    (currentDocument: Document) => Object.keys(currentDocument.guides),
    sameValue
);

// The selection commands act on: a hidden shape keeps its `selected` flag but is
// left out until it is shown again.
export const selectedShapes = derived((currentDocument: Document) =>
    currentDocument.selectedShapesIds.map((id) => currentDocument.shapes[id])
);

/** The box around the selected shapes, kept until they change: see `selectionExtent`. */
export const selectionExtent = derived(
    (currentDocument: Document) => findSelectionExtent(currentDocument),
    sameValue
);

/** The selected items Align and Space may move, kept until they change: see `listMovableSelectedItems`. */
export const movableSelectedItems = derived(
    (currentDocument: Document) => listMovableSelectedItems(currentDocument),
    sameValue
);

/** All alignment controls share the same local eligibility and placed boxes. */
export const alignmentItems = derived((state: Context['state']) => {
    const items = state.currentDocument.movableSelectedItems;

    return state.editorReady && editorLoaded()
        ? editorHelpers().alignment.placedItems(state, items)
        : [];
});

/** The edited Screen view's placed geometry, kept while only the selection changes. */
export const pointerViewGeometry = derived((state: Context['state']) => {
    const address = state.events.pointer.screenView;

    return address &&
        address.documentId === state.currentDocument.id &&
        state.editorReady &&
        editorLoaded()
        ? editorHelpers().pointer.placedPointerDocument(state, address, false)
        : null;
});

/** The selected shapes commands may change, kept until they change: see `editableSelectedShapesIds` in `membership.ts`. */
export const editableSelectedShapesIds = derived(
    (currentDocument: Document) => findEditableSelectedShapesIds(currentDocument),
    sameValue
);

// Read from the document's list, so it depends on the selected shapes only.
export const selectedShapesIds = derived((currentDocument: Document) => {
    const listed = listedSelectedShapesIds(currentDocument);
    const states = listed.length > 0 ? containerStatesOf(currentDocument) : undefined;

    return listed.filter((id) => isShapeVisible(currentDocument, id, states));
}, sameValue);
