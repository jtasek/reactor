import { forgetMissingShapes } from '../shapeSelection';
import { isFrameVisible, unselectHiddenFrameShapes } from '../frameState';
import { editorHelpers, editorLoaded } from '../editorHelpers';
import type { Action, ActionWithParam, Box, Document, Shape } from '../types';
import { getBoundingBox, mapPointBetweenBoxes, shapeGeometryKey } from '../utils';
import {
    isRecord,
    sameJsonValue,
    type EntityChanges,
    type RemoteChanges,
    type ViewChange
} from '../services/collaboration';
import { inDrawingOrder } from '../drawOrder';
import { instanceBox, instanceSource } from '../componentSource';
import {
    COLLECTIONS,
    hydrateDocumentFields,
    hydrateEntity,
    type Collection,
    type SavedEntities
} from '../services/documentStorage';

/** A copy for the store to own, so its later edits never reach the shared document's views. */
const copyForStore = <T>(value: T): T =>
    typeof value === 'object' && value !== null ? structuredClone(value) : value;

/** Gives `target` the `changed` fields of `next`, removing the ones `next` lacks. */
function assignChangedFields(target: object, next: object, changed: string[]) {
    for (const key of changed) {
        const value: unknown = Reflect.get(next, key);

        if (value === undefined) {
            Reflect.deleteProperty(target, key);
            continue;
        }

        Reflect.set(target, key, copyForStore(value));
    }
}

/**
 * Gives `base` the values that `next` changes from `previous`, down to the fields
 * of objects as the shared document merges them.
 */
function rebaseChangedFields(base: object, previous: object, next: object, keys: Iterable<string>) {
    for (const key of keys) {
        const value: unknown = Reflect.get(next, key);
        const before: unknown = Reflect.get(previous, key);
        const held: unknown = Reflect.get(base, key);

        if (isRecord(value) && isRecord(before) && isRecord(held)) {
            rebaseChangedFields(
                held,
                before,
                value,
                new Set([...Object.keys(before), ...Object.keys(value)])
            );
            continue;
        }

        if (sameJsonValue(value, before)) {
            continue;
        }

        if (value === undefined) {
            Reflect.deleteProperty(base, key);
            continue;
        }

        Reflect.set(base, key, copyForStore(value));
    }
}

/**
 * Moves and scales measured bounds as the geometry they were measured from
 * changed, since they are this copy's own and other copies never change them.
 * A side the geometry had no extent along takes the new geometry's.
 */
function followBox(box: Box, from: Box, to: Box): Box {
    const start = mapPointBetweenBoxes(box.topLeft, from, to);
    const end = mapPointBetweenBoxes(box.bottomRight, from, to);
    const topLeft = {
        x: from.width > 0 ? start.x : to.topLeft.x,
        y: from.height > 0 ? start.y : to.topLeft.y
    };
    const bottomRight = {
        x: from.width > 0 ? end.x : to.bottomRight.x,
        y: from.height > 0 ? end.y : to.bottomRight.y
    };

    return {
        topLeft,
        bottomRight,
        width: bottomRight.x - topLeft.x,
        height: bottomRight.y - topLeft.y
    };
}

/**
 * Gives what a gesture restores if canceled other copies' changes, so canceling
 * undoes only the gesture's own changes, even where they override another copy's.
 */
function rebaseGesture(snapshots: Record<string, Shape>, { entities, unwritten }: RemoteChanges) {
    for (const id of Object.keys(snapshots)) {
        const change = unwrittenOrMerged(entities, unwritten, 'shapes', id);

        if (change === null) {
            delete snapshots[id];
            continue;
        }

        if (change?.previous) {
            const snapshot = snapshots[id];
            const before = getBoundingBox(snapshot);

            rebaseChangedFields(
                snapshot,
                hydrateEntity('shapes', change.previous),
                hydrateEntity('shapes', change.view),
                change.changed
            );

            if (snapshot.bounds) {
                snapshot.bounds = followBox(snapshot.bounds, before, getBoundingBox(snapshot));
            }
        }
    }
}

/**
 * Another copy's change to an entity, as it was before merging with this copy's
 * unshared change when there is one, since the merge may override it.
 */
function unwrittenOrMerged<C extends Collection>(
    entities: EntityChanges,
    unwritten: RemoteChanges['unwritten'],
    collection: C,
    id: string
): ViewChange<SavedEntities[C]> | null | undefined {
    const held = unwritten?.[collection];

    return held && Object.hasOwn(held, id) ? held[id] : entities[collection][id];
}

/**
 * Applies one collection's changes; returns whether an entity came, went or was reordered.
 * Shapes whose geometry changed under measured bounds are added to `reshaped`.
 */
function applyChanges<C extends Collection>(
    document: Document,
    collection: C,
    changes: EntityChanges[C],
    reshaped: Set<string>
): boolean {
    const table: Record<string, object> = document[collection];
    let reordered = false;

    for (const [id, change] of Object.entries(changes)) {
        const current = Object.hasOwn(table, id) ? table[id] : undefined;

        if (change === null) {
            if (current !== undefined) {
                delete table[id];
                reordered = true;
            }

            continue;
        }

        const next = hydrateEntity(collection, change.view);

        if (current === undefined) {
            table[id] = copyForStore(next);
            reordered = true;
            continue;
        }

        const beforeGeometry =
            collection === 'shapes' && (current as Shape).bounds !== undefined
                ? shapeGeometryKey(current as Shape)
                : undefined;

        assignChangedFields(current, next, change.changed);
        if (beforeGeometry !== undefined && shapeGeometryKey(current as Shape) !== beforeGeometry) {
            reshaped.add(id);
        }
        reordered ||= change.changed.includes('order');
    }

    return reordered;
}

/**
 * Applies changes from the shared document, setting only the fields that differ.
 * Runtime state such as the selection and the camera stays this copy's own.
 */
export const applyRemoteChanges: ActionWithParam<RemoteChanges> = ({ state }, changes) => {
    const { documentId, fields, entities } = changes;
    const document = state.documents[documentId];

    if (!document) {
        return;
    }

    const { gesture } = state.events.pointer;

    if (!changes.own && documentId === state.currentDocumentId && editorLoaded()) {
        editorHelpers().notices.noticeDeletion({ state }, entities);
    }

    if (gesture.kind === 'editingFrame' && documentId === state.currentDocumentId) {
        editorHelpers().frames.rebaseGesture(
            gesture,
            changes,
            (id) => unwrittenOrMerged(entities, changes.unwritten, 'frames', id),
            rebaseChangedFields
        );
    }

    if ('shapes' in gesture && documentId === state.currentDocumentId) {
        rebaseGesture(gesture.shapes, changes);
    }

    // A container drag restores its rotation if canceled, as another copy left it.
    if ('frame' in gesture && documentId === state.currentDocumentId) {
        const collection = 'componentId' in gesture ? 'components' : 'groups';
        const id = 'componentId' in gesture ? gesture.componentId : gesture.groupId;
        const change = unwrittenOrMerged(entities, changes.unwritten, collection, id);

        if (change?.changed.includes('rotation')) {
            gesture.frame.rotation = hydrateEntity(collection, change.view).rotation ?? 0;
        }
    }

    if (fields) {
        assignChangedFields(document, hydrateDocumentFields(fields.view), fields.changed);
    }

    const reshaped = new Set<string>();

    for (const collection of COLLECTIONS) {
        const reordered = applyChanges(document, collection, entities[collection], reshaped);

        if (reordered && collection === 'shapes') {
            document.shapesIds = inDrawingOrder(document.shapes);
            forgetMissingShapes(document);
        }
    }

    // As updateShape does: an instance takes its component's box, other shapes are measured again.
    reshaped.forEach((id) => {
        const shape = document.shapes[id];
        const source = shape?.type === 'instance' ? instanceSource(document, shape) : undefined;

        if (shape?.type === 'instance' && source) {
            shape.bounds = instanceBox(shape, source);
        } else if (shape) {
            delete shape.bounds;
        }
    });

    if (document.selectedFrameId && !isFrameVisible(document, document.selectedFrameId)) {
        delete document.selectedFrameId;
    }

    if (documentId === state.currentDocumentId) {
        if (state.session.hoveredShapeId && !document.shapes[state.session.hoveredShapeId]) {
            state.session.hoveredShapeId = null;
        }
        if (state.session.activeLayerId && !document.layers[state.session.activeLayerId]) {
            state.session.activeLayerId = null;
        }
        if (state.session.isolatedLayerId && !document.layers[state.session.isolatedLayerId]) {
            state.session.isolatedLayerId = null;
        }
        for (const layerId of Object.keys(state.session.selectedLayerIds)) {
            if (!document.layers[layerId]) {
                delete state.session.selectedLayerIds[layerId];
            }
        }
        for (const guideId of Object.keys(state.session.selectedGuideIds)) {
            if (!document.guides[guideId]) {
                delete state.session.selectedGuideIds[guideId];
            }
        }
    }

    unselectHiddenFrameShapes(document);
};

/** Undoes what the canvas notice tells of. */
export const takeBackNotice: Action = (context) => editorHelpers().notices.takeBack(context);

export const closeNotice: Action = ({ state }) => {
    state.session.notice = null;
};

export const showShortcuts: ActionWithParam<boolean> = ({ state }, shown) => {
    state.session.shortcutsShown = shown;
};

/** Holds this copy's changes while a control is held, as a drag does, so its result is shared once. */
export const holdSharing: Action = ({ effects }) => {
    effects.collaboration.pause();
};

/** Shares what was held since `holdSharing`, unless a gesture or a held key still holds it. */
export const releaseSharing: Action = ({ state, effects }) => {
    const { keyboard, pointer } = state.events;

    if (!pointer.dragging && !keyboard.repeating) {
        effects.collaboration.resume();
    }
};
