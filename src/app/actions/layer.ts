import { Action, ActionWithParam, Application, Layer } from '../types';
import { createLayer } from '../factories';
import { inDrawingOrder, orderAbove } from '../drawOrder';
import { LAYER_MINIMUM, putShapesOnLayer, selectionLayerId } from '../membership';
import { clearSelectedLayers } from '../session';
import { isShapeLocked } from '../utils';
import { editorHelpers } from '../editorHelpers';
import { isFrameLocked } from '../frameState';
import { untracked } from '../untracked';

const getLayer = ({ currentDocument }: Application, layerId: string) => {
    const layer = currentDocument.layers[layerId];

    if (!layer) {
        throw new Error(`Layer ${layerId} not found`);
    }

    return layer;
};

const setLayer = ({ currentDocument }: Application, layer: Layer) => {
    if (currentDocument) {
        currentDocument.layers[layer.id] = layer;
    }
};

const deleteLayer = ({ currentDocument }: Application, layerId: string) =>
    delete currentDocument.layers[layerId];

const nextLayerOrder = (layers: Application['currentDocument']['layers']) => {
    const ordered = inDrawingOrder(layers);
    const highest = ordered.length > 0 ? layers[ordered[ordered.length - 1]].order : null;

    return orderAbove(highest);
};

export const addLayer: ActionWithParam<Partial<Layer>> = ({ state }, options) => {
    const layer = createLayer({
        ...options,
        order: options.order ?? nextLayerOrder(state.currentDocument.layers)
    });

    setLayer(state, layer);
};

export const removeLayer: ActionWithParam<string> = ({ state }, layerId) => {
    const document = state.currentDocument;
    const layer = document.layers[layerId];

    if (!layer || layer.locked || document.locked) {
        return;
    }
    for (const shape of Object.values(document.shapes)) {
        if (shape.layerId === layerId) {
            delete shape.layerId;
        }
    }
    if (state.session.isolatedLayerId === layerId) {
        state.session.isolatedLayerId = null;
    }
    if (state.session.activeLayerId === layerId) {
        state.session.activeLayerId = null;
    }
    delete state.session.selectedLayerIds[layerId];
    deleteLayer(state, layerId);
};

/**
 * The selected shapes the commands may change, with the other shapes of the
 * groups selected as one, as a group is on one layer.
 */
const selectionWithGroups = ({ currentDocument }: Application): string[] => {
    const grouped = currentDocument.selectedGroupsIds.flatMap(
        (id) => currentDocument.groups[id].shapesIds
    );

    return [...new Set([...currentDocument.editableSelectedShapesIds, ...grouped])].filter(
        (id) => !isShapeLocked(currentDocument, id)
    );
};

/**
 * Moves the selected shapes the commands may change into a new layer, out of
 * their previous layers. Empty layers stay until explicitly deleted.
 */
export const layerSelection: Action = ({ state }) => {
    const shapesIds = selectionWithGroups(state);

    if (shapesIds.length < LAYER_MINIMUM) {
        return;
    }

    const layer = createLayer({ order: nextLayerOrder(state.currentDocument.layers) });

    setLayer(state, layer);
    putShapesOnLayer(state.currentDocument, shapesIds, layer.id);
};

/** Takes the selected shapes the commands may change off their layers; empty layers remain. */
export const unlayerSelection: Action = ({ state }) => {
    putShapesOnLayer(state.currentDocument, selectionWithGroups(state), null);
};

/**
 * Puts shapes that are not locked on a layer, or on none. With `parentFrameId`, they
 * also move into that frame (`null`: onto Canvas), as one undo step: the explorer
 * shows a layer inside each frame holding its shapes, so a drop lands where it shows.
 * A drop into a frame that cannot take them changes nothing.
 */
export const moveShapesToLayer: ActionWithParam<{
    shapeIds: string[];
    layerId: string | null;
    parentFrameId?: string | null;
}> = ({ state, effects }, { shapeIds, layerId, parentFrameId }) => {
    const { currentDocument } = state;

    if (
        layerId !== null &&
        (!currentDocument.layers[layerId] || currentDocument.layers[layerId].locked)
    ) {
        return;
    }

    const ids = shapeIds.filter((id) => !isShapeLocked(currentDocument, id));
    const parent = parentFrameId ?? undefined;
    const moving = ids.filter((id) => currentDocument.shapes[id]?.parentFrameId !== parent);

    if (parentFrameId === undefined || moving.length === 0) {
        putShapesOnLayer(currentDocument, ids, layerId);

        return;
    }

    if (
        currentDocument.editingComponentId ||
        moving.some((id) => currentDocument.componentMembersIds.has(id)) ||
        (parent !== undefined &&
            (!currentDocument.frames[parent] || isFrameLocked(currentDocument, parent)))
    ) {
        return;
    }

    const { stageBatch, writeBatch } = editorHelpers().operations;
    const by = { kind: 'person' } as const;

    effects.collaboration.startBatch(currentDocument.id, by);
    // The layer goes first: a shape dropped without its group leaves the group, so it
    // can change frame alone.
    putShapesOnLayer(currentDocument, ids, layerId);
    const result = stageBatch(
        untracked(currentDocument),
        moving.map((id) => ({
            op: 'updateShape' as const,
            shape: id,
            changes: { parentFrameId }
        })),
        effects.newId
    );

    if (result.valid) {
        writeBatch(currentDocument, result.staged);
    }
    effects.collaboration.flush();
};

/** Sets the per-tab active layer that newly drawn shapes land on (`null`: unlayered). */
export const setActiveLayer: ActionWithParam<string | null> = ({ state }, layerId) => {
    state.session.activeLayerId =
        layerId !== null && state.currentDocument.layers[layerId] ? layerId : null;
};

/**
 * Isolates one layer on this screen (with unlayered shapes), or shows every
 * layer again when it is already isolated. Layers keep their own visibility.
 */
export const showOnlyLayer: ActionWithParam<string> = ({ state }, layerId) => {
    if (state.session.isolatedLayerId === layerId) {
        state.session.isolatedLayerId = null;

        return;
    }

    state.session.isolatedLayerId = state.currentDocument.layers[layerId] ? layerId : null;
};

export const showAllLayers: Action = ({ state }) => {
    state.session.isolatedLayerId = null;
};

/**
 * Isolates the layer the selected shapes are on, or shows every layer again when
 * that is already isolated or no single layer is selected.
 */
export const highlightSelectionLayer: Action = ({ state, actions }) => {
    const layerId = selectionLayerId(state.currentDocument);

    if (layerId === undefined) {
        actions.showAllLayers();

        return;
    }

    actions.showOnlyLayer(layerId);
};

export const toggleLayerSelected: ActionWithParam<string> = ({ state }, layerId) => {
    getLayer(state, layerId);

    if (state.session.selectedLayerIds[layerId]) {
        delete state.session.selectedLayerIds[layerId];
    } else {
        state.session.selectedLayerIds[layerId] = true;
    }
};

/** A row press selects this layer; isolation stays on its separate star action. */
export const selectExplorerLayer: ActionWithParam<string | null> = (
    { state, actions },
    layerId
) => {
    const document = state.currentDocument;

    if (layerId !== null && !document.layers[layerId]) {
        return;
    }
    actions.unselectShapes();
    clearSelectedLayers(state.session);

    if (layerId === null) {
        state.session.surfaceSelected = true;

        return;
    }
    state.session.selectedLayerIds[layerId] = true;
};

export const toggleLayerLocked: ActionWithParam<string> = ({ state }, layerId) => {
    const layer = getLayer(state, layerId);

    layer.locked = !layer.locked;
};

export const lockLayer: ActionWithParam<string> = ({ state }, layerId) => {
    const layer = getLayer(state, layerId);

    layer.locked = true;
};

export const showLayer: ActionWithParam<string> = ({ state }, layerId) => {
    const layer = getLayer(state, layerId);

    layer.visible = true;
};

export const hideLayer: ActionWithParam<string> = ({ state }, layerId) => {
    const layer = getLayer(state, layerId);

    layer.visible = false;
};

export const toggleLayerVisible: ActionWithParam<string> = ({ state }, layerId) => {
    const layer = getLayer(state, layerId);

    layer.visible = !layer.visible;
};

export const updateLayer: ActionWithParam<Partial<Layer> & { id: string }> = (
    { state },
    options
) => {
    if (state.currentDocument.locked) {
        return;
    }
    const layer = getLayer(state, options.id);
    const updated: Layer = { ...layer, ...options };

    if (updated.color === undefined) {
        delete updated.color;
    }
    if (updated.opacity === undefined) {
        delete updated.opacity;
    }

    setLayer(state, updated);
};
