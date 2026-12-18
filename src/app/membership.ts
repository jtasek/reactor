import { inDrawingOrder } from './drawOrder';
import { renderedShape, hasLayoutOffset } from './frameLayout';
import { frameStatesOf } from './frameState';
import type { Box, CommandScope, Document, Group, Layer, Point, Shape } from './types';
import { boxCenter, getShapeBounds, isShapeLocked, isShapeVisible, rotatePoint } from './utils';
import { untracked } from './untracked';
import { type ContainerStates, containerStatesOf } from './containerState';

/** A group has two shapes at least; one left alone is no longer grouped. */
export const GROUP_MINIMUM = 2;

/** `layerSelection` requires at least one shape; empty layers remain until explicitly deleted. */
export const LAYER_MINIMUM = 1;

/** The containers in `table` holding any of `shapeIds`. */
export function containersHolding<T extends { id: string; shapesIds: string[] }>(
    table: Record<string, T>,
    shapeIds: Iterable<string>
): T[] {
    const ids = new Set(shapeIds);

    return Object.values(table).filter((container) =>
        container.shapesIds.some((id) => ids.has(id))
    );
}

/**
 * Takes `shapeIds` out of every container in `table`, removing the containers
 * left with fewer than `minimum` shapes.
 */
export function removeFromContainers(
    table: Record<string, Group>,
    shapeIds: Iterable<string>,
    minimum: number
) {
    const ids = new Set(shapeIds);

    for (const container of containersHolding(table, ids)) {
        container.shapesIds = container.shapesIds.filter((id) => !ids.has(id));

        if (container.shapesIds.length < minimum) {
            delete table[container.id];
        }
    }
}

/**
 * `shapeIds` with every other shape of their groups, as a group is selected as
 * one, except the group double-clicked into, whose shapes are selected alone.
 */
export function withTheirGroups(
    document: Document,
    shapeIds: Iterable<string>,
    enteredGroupId: string | null
): Set<string> {
    const ids = new Set(shapeIds);

    containersHolding(document.groups, ids)
        .filter((group) => group.id !== enteredGroupId)
        .forEach((group) => group.shapesIds.forEach((id) => ids.add(id)));

    return ids;
}

/** The group holding a shape, if any. */
export function shapeGroup(document: Document, shapeId: string): Group | undefined {
    return containersHolding(document.groups, [shapeId])[0];
}

/** A group's shapes that are shown. `states`: see `isShapeLockedExternally`. */
export function shownGroupShapesIds(
    document: Document,
    group: Group,
    states?: ContainerStates
): string[] {
    return group.shapesIds.filter((id) => isShapeVisible(document, id, states));
}

/** Where a group is drawn: an upright box around its center, turned by `rotation`. */
export interface GroupFrame {
    box: Box;
    rotation: number;
}

/**
 * The box around a group's shown shapes as drawn, each turned by its own
 * rotation, in the group's turned frame; none when no shape is shown.
 */
export function groupFrame(
    document: Document,
    group: Group,
    states?: ContainerStates
): GroupFrame | null {
    const rotation = group.rotation ?? 0;
    const origin = { x: 0, y: 0 };
    const corners = shownGroupShapesIds(document, group, states).flatMap((id) => {
        const shape = renderedShape(document, id);
        const bounds = getShapeBounds(shape);
        const center = boxCenter(bounds);
        const { topLeft, bottomRight } = bounds;

        return [
            topLeft,
            { x: bottomRight.x, y: topLeft.y },
            bottomRight,
            { x: topLeft.x, y: bottomRight.y }
        ].map((corner) =>
            rotatePoint(rotatePoint(corner, center, shape.rotation ?? 0), origin, -rotation)
        );
    });

    if (corners.length === 0) {
        return null;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const corner of corners) {
        if (corner.x < minX) minX = corner.x;
        if (corner.x > maxX) maxX = corner.x;
        if (corner.y < minY) minY = corner.y;
        if (corner.y > maxY) maxY = corner.y;
    }

    const width = maxX - minX;
    const height = maxY - minY;
    const center = rotatePoint({ x: minX + width / 2, y: minY + height / 2 }, origin, rotation);
    const topLeft = { x: center.x - width / 2, y: center.y - height / 2 };

    return {
        box: {
            topLeft,
            bottomRight: { x: topLeft.x + width, y: topLeft.y + height },
            width,
            height
        },
        rotation
    };
}

/**
 * The containers holding a selected shape: only these can be selected as one.
 * Each container's members are read as a whole, not one by one, so the result
 * depends on the selected shapes and the membership lists only.
 */
export function holdingSelectedShapes<T extends { shapesIds: string[] }>(
    document: Document,
    containers: T[]
): T[] {
    if (containers.length === 0) {
        return [];
    }

    const selected = new Set(document.selectedShapesIds);

    return selected.size === 0
        ? []
        : containers.filter((container) =>
              untracked(container.shapesIds).some((id) => selected.has(id))
          );
}

/**
 * The groups selected as one: every shown shape of theirs is selected, and they
 * are not the group double-clicked into.
 */
export function selectedGroupsIdsOf(document: Document, enteredGroupId: string | null): string[] {
    const held = holdingSelectedShapes(document, Object.values(document.groups));
    const states = held.length > 0 ? containerStatesOf(document) : undefined;

    return held
        .filter((group) => {
            const shown = shownGroupShapesIds(document, group, states);

            return (
                group.id !== enteredGroupId &&
                shown.length > 0 &&
                shown.every((id) => document.shapes[id].selected)
            );
        })
        .map((group) => group.id);
}

/**
 * The group whose box holds a point, if any: the last one, but never the group
 * double-clicked into, whose shapes are pressed one by one.
 */
export function groupAtPoint(
    document: Document,
    point: Point,
    enteredGroupId: string | null,
    // Read the derived table once: each read in a tracked render adds every path
    // it depends on again, which made a hover cost groups × shapes.
    frames = document.groupFrames
): Group | undefined {
    return Object.values(document.groups).findLast((group) => {
        const frame = group.id === enteredGroupId ? undefined : frames[group.id];

        if (!frame) {
            return false;
        }

        const { topLeft, bottomRight } = frame.box;
        const local = rotatePoint(point, boxCenter(frame.box), -frame.rotation);

        return (
            local.x >= topLeft.x &&
            local.x <= bottomRight.x &&
            local.y >= topLeft.y &&
            local.y <= bottomRight.y
        );
    });
}

/**
 * The groups to highlight under the pointer, as a press there would select
 * them: the pointer is over the canvas in their box, with no shape outside the
 * group under it and no drag in progress, and they are neither selected as one
 * nor the group double-clicked into.
 */
export function hoveredGroupsIds(
    document: Document,
    enteredGroupId: string | null,
    pointer: { current: Point; dragging: boolean; inside: boolean },
    frames = document.groupFrames,
    hoveredShapeId: string | null = null
): string[] {
    const group =
        pointer.inside && !pointer.dragging
            ? groupAtPoint(document, pointer.current, enteredGroupId, frames)
            : undefined;

    if (!group || selectedGroupsIdsOf(document, enteredGroupId).includes(group.id)) {
        return [];
    }

    const takesThePress =
        hoveredShapeId !== null &&
        Object.hasOwn(document.shapes, hoveredShapeId) &&
        !group.shapesIds.includes(hoveredShapeId);

    return takesThePress ? [] : [group.id];
}

/** The layer every selected shape is on, when they are all on one. */
export function selectionLayerId(document: Document): string | undefined {
    const selected = document.selectedShapesIds;

    if (selected.length === 0) {
        return undefined;
    }
    const first = document.shapes[selected[0]]?.layerId;

    if (!first || !document.layers[first]) {
        return undefined;
    }

    return selected.every((id) => document.shapes[id]?.layerId === first) ? first : undefined;
}

/** The upright box around a shape as drawn, turned by its rotation. */
export function drawnBox(shape: Shape): Box {
    return rotatedBounds(getShapeBounds(shape), shape.rotation ?? 0);
}

/** The upright extent of already measured bounds after rotation around their center. */
export function rotatedBounds(bounds: Box, rotation: number): Box {
    if (rotation === 0) {
        return bounds;
    }

    const radians = (rotation * Math.PI) / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));
    const width = bounds.width * cos + bounds.height * sin;
    const height = bounds.width * sin + bounds.height * cos;
    const center = boxCenter(bounds);
    const topLeft = { x: center.x - width / 2, y: center.y - height / 2 };

    return { topLeft, bottomRight: { x: topLeft.x + width, y: topLeft.y + height }, width, height };
}

/** The upright box around shapes as drawn, each turned by its rotation; none without shapes. */
export function drawnExtent(document: Document, shapeIds: string[]): Box | null {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;

    for (const id of shapeIds) {
        const box = drawnBox(renderedShape(document, id));

        left = Math.min(left, box.topLeft.x);
        top = Math.min(top, box.topLeft.y);
        right = Math.max(right, box.bottomRight.x);
        bottom = Math.max(bottom, box.bottomRight.y);
    }

    if (left === Infinity) {
        return null;
    }

    return {
        topLeft: { x: left, y: top },
        bottomRight: { x: right, y: bottom },
        width: right - left,
        height: bottom - top
    };
}

/**
 * The shapes shown, in drawing order, taken in one pass over the containers: as
 * `isShapeVisible` says of each, without searching the containers for each shape.
 */
export function shownShapesIds(
    document: Document,
    editingComponentId: string | null,
    resolvedFrameStates?: ReturnType<typeof frameStatesOf>,
    isolatedLayerId: string | null = document.isolatedLayerId ?? null
): Set<string> {
    if (editingComponentId) {
        const members = new Set(document.components[editingComponentId]?.shapesIds ?? []);

        return new Set(
            document.shapesIds.filter((id) => members.has(id) && document.shapes[id]?.visible)
        );
    }

    const frameStates = resolvedFrameStates ?? frameStatesOf(document);
    const isolated = isolatedLayerId && document.layers[isolatedLayerId] ? isolatedLayerId : null;
    const components = Object.values(document.components);
    const sourceOnly = new Set(
        components
            .filter((component) => component.sourceOnly && !component.library)
            .flatMap((component) => component.shapesIds)
    );
    const inHiddenContainer = new Set(
        [...Object.values(document.groups), ...components]
            .filter((container) => !container.visible)
            .flatMap((container) => container.shapesIds)
    );

    return new Set(
        document.shapesIds.filter((id) => {
            const shape = document.shapes[id];

            if (
                !shape?.visible ||
                frameStates[shape.parentFrameId ?? '']?.hiddenBy !== undefined ||
                sourceOnly.has(id) ||
                inHiddenContainer.has(id)
            ) {
                return false;
            }
            const layer = shape.layerId ? document.layers[shape.layerId] : undefined;

            if (!layer) {
                return true;
            }

            return isolated !== null ? layer.id === isolated : layer.visible;
        })
    );
}

/** The upright box around the selected shapes as drawn; none without a selection. */
export const selectionExtent = (document: Document): Box | null =>
    drawnExtent(document, document.selectedShapesIds);

/** The selected shapes the commands may change, in drawing order. */
export function editableSelectedShapesIds(document: Document): string[] {
    const states = containerStatesOf(document);
    const editable = document.selectedShapesIds.filter(
        (id) => !isShapeLocked(document, id, states)
    );

    if (editable.length < 2) {
        return editable;
    }

    // Depends on the drawing order as a whole, which every reorder replaces or
    // changes in place, not on each of its thousands of entries.
    const drawn = untracked(document.shapesIds);
    const position = new Map(drawn.map((id, index) => [id, index]));

    return editable.sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
}

/**
 * The selected shapes the commands may change that are in an unlocked group not
 * selected as one, as inside the group double-clicked into.
 */
export function groupedShapesSelectedAlone(document: Document): string[] {
    const wholeGroups = new Set(
        document.selectedGroupsIds.flatMap((id) => document.groups[id].shapesIds)
    );
    const grouped = new Set(
        Object.values(document.groups)
            .filter((group) => !group.locked)
            .flatMap((group) => group.shapesIds)
    );

    return document.editableSelectedShapesIds.filter(
        (id) => grouped.has(id) && !wholeGroups.has(id)
    );
}

/** The layer a shape is on, if any. */
export function shapeLayer(document: Document, shapeId: string): Layer | undefined {
    const layerId = document.shapes[shapeId]?.layerId;

    return layerId ? document.layers[layerId] : undefined;
}

/**
 * Puts shapes on a layer, or on none, out of any other. Empty layers remain
 * in the document until explicitly deleted. A group stays on one layer: a shape
 * moved without the rest of its group leaves the group.
 */
export function putShapesOnLayer(
    document: Document,
    shapeIds: Iterable<string>,
    layerId: string | null
) {
    const ids = new Set(
        [...shapeIds].filter((id) => {
            const shape = document.shapes[id];

            return shape !== undefined && (shape.layerId ?? null) !== layerId;
        })
    );

    if (ids.size === 0) {
        return;
    }

    const leavingGroups = containersHolding(document.groups, ids)
        .filter((group) => !group.shapesIds.every((id) => ids.has(id)))
        .flatMap((group) => group.shapesIds.filter((id) => ids.has(id)));

    removeFromContainers(document.groups, leavingGroups, GROUP_MINIMUM);

    for (const id of ids) {
        const shape = document.shapes[id];

        if (layerId === null) {
            delete shape.layerId;
        } else {
            shape.layerId = layerId;
        }
    }
}

/** Reparenting never converts canvas coordinates. Callers check edit access first. */
export function putShapesInFrame(
    document: Document,
    ids: string[],
    parentFrameId: string | undefined
) {
    ids.forEach((id) => {
        if (parentFrameId === undefined) {
            delete document.shapes[id].parentFrameId;

            return;
        }

        document.shapes[id].parentFrameId = parentFrameId;
    });
}

/**
 * Adds shapes to a group, out of any other group, and puts them on the group's
 * layer, the one its first shape is on.
 */
export function putShapesInGroup(document: Document, shapeIds: string[], groupId: string) {
    const group = document.groups[groupId];
    const added = shapeIds.filter((id) => !group.shapesIds.includes(id));
    putShapesInFrame(document, added, document.shapes[group.shapesIds[0]]?.parentFrameId);

    putShapesOnLayer(document, added, shapeLayer(document, group.shapesIds[0])?.id ?? null);

    for (const other of containersHolding(document.groups, added)) {
        other.shapesIds = other.shapesIds.filter((id) => !added.includes(id));

        if (other.shapesIds.length < GROUP_MINIMUM) {
            delete document.groups[other.id];
        }
    }

    group.shapesIds = [...group.shapesIds, ...added];
}

/** A layer of the outline, or the shapes on no layer: its groups, then its other shapes. */
export interface OutlineLayer {
    layerId: string | null;
    groups: { groupId: string; shapesIds: string[] }[];
    shapesIds: string[];
}

/**
 * The document as a tree: Surface first, then named layers, each with its groups
 * and its shapes in no group, in drawing order.
 * A group is listed under the layer of its first shape.
 */
export function outline(document: Document): OutlineLayer[] {
    const groupOf = new Map<string, string>();
    const layerOf = (shapeId: string): string | null => {
        const layerId = document.shapes[shapeId]?.layerId;

        return layerId && Object.hasOwn(document.layers, layerId) ? layerId : null;
    };

    Object.values(document.groups).forEach((group) =>
        group.shapesIds.forEach((id) => groupOf.set(id, group.id))
    );

    const entry = (layerId: string | null): OutlineLayer => ({
        layerId,
        groups: Object.values(document.groups)
            .filter(
                (group) => group.shapesIds.length > 0 && layerOf(group.shapesIds[0]) === layerId
            )
            .map((group) => ({ groupId: group.id, shapesIds: [...group.shapesIds] })),
        shapesIds: document.shapesIds.filter((id) => !groupOf.has(id) && layerOf(id) === layerId)
    });
    const layersIds = inDrawingOrder(document.layers);
    const unlayered = entry(null);
    // With layers, the entry stays when empty, as where a shape is dropped to leave its layer.
    const listed =
        layersIds.length > 0 || unlayered.groups.length > 0 || unlayered.shapesIds.length > 0;

    return [...(listed ? [unlayered] : []), ...layersIds.map(entry)];
}

/**
 * The outline with only what has a name containing `text`, in any case: a layer or a
 * group with all it holds, a shape with the group and layer holding it, and an instance
 * by its component's name too. All of it while `text` is blank.
 */
export function filterOutline(
    layers: OutlineLayer[],
    document: Pick<Document, 'shapes' | 'groups' | 'layers' | 'components'>,
    text: string
): OutlineLayer[] {
    const wanted = text.trim().toLowerCase();

    if (!wanted) {
        return layers;
    }

    const named = (item: { name: string } | undefined) =>
        item?.name.toLowerCase().includes(wanted) ?? false;
    const sourceOf = new Map(
        Object.values(document.components).flatMap((component) =>
            component.shapesIds.map((id): [string, string] => [id, component.name])
        )
    );
    const instanceOf = (id: string) => {
        const shape = document.shapes[id];

        return shape?.type === 'instance' ? document.components[shape.componentId] : undefined;
    };
    const shapeMatches = (id: string) =>
        named(document.shapes[id]) ||
        named(instanceOf(id)) ||
        (sourceOf.get(id)?.toLowerCase().includes(wanted) ?? false);

    return layers
        .map((layer) =>
            layer.layerId !== null && named(document.layers[layer.layerId])
                ? layer
                : {
                      layerId: layer.layerId,
                      groups: layer.groups
                          .map((group) =>
                              named(document.groups[group.groupId])
                                  ? group
                                  : { ...group, shapesIds: group.shapesIds.filter(shapeMatches) }
                          )
                          .filter((group) => group.shapesIds.length > 0),
                      shapesIds: layer.shapesIds.filter(shapeMatches)
                  }
        )
        .filter(
            (layer) =>
                (layer.layerId !== null && named(document.layers[layer.layerId])) ||
                layer.groups.length > 0 ||
                layer.shapesIds.length > 0
        );
}

/** A mixed selection has no single container to name or anchor its controls to. */
export function selectionContainer(document: Document) {
    const { selectedComponentsIds, selectedGroupsIds, selectedShapesIds } = document;

    if (selectedShapesIds.length === 0) {
        return null;
    }

    const containsSelection = (ids: string[]) => {
        const members = new Set(ids);

        return selectedShapesIds.every((id) => members.has(id));
    };
    const component =
        selectedComponentsIds.length === 1 && document.components[selectedComponentsIds[0]];

    if (component && containsSelection(component.shapesIds)) {
        return { type: 'component' as const, id: component.id, name: component.name };
    }

    const group = selectedGroupsIds.length === 1 && document.groups[selectedGroupsIds[0]];

    if (group && containsSelection(group.shapesIds)) {
        return { type: 'group' as const, id: group.id, name: group.name };
    }

    return null;
}

/** The selected groups and the selected shapes outside them: what Hide and Lock act on. */
export function selectedItems(document: Document) {
    const groups = document.selectedGroupsIds.map((id) => document.groups[id]);
    const grouped = new Set(groups.flatMap((group) => group.shapesIds));
    const shapes = document.selectedShapesIds
        .filter((id) => !grouped.has(id))
        .map((id) => document.shapes[id]);

    return { groups, shapes };
}

/**
 * Whether something of the document is not shown: a shape, group or layer hidden
 * by its own setting, or the layers a highlighted layer leaves out.
 */
export const hasHidden = (document: Document) =>
    typeof document.hasHiddenItems === 'boolean' ? document.hasHiddenItems : anyHidden(document);

/** `hasHidden` worked out, as the document's derived `hasHiddenItems` does. */
export const anyHidden = (document: Document) =>
    (document.isolatedLayerId !== null &&
        document.isolatedLayerId !== undefined &&
        document.layers[document.isolatedLayerId] !== undefined) ||
    [document.shapes, document.groups, document.layers, document.frames].some((table) =>
        Object.values(table).some((item) => !item.visible)
    );

/**
 * Which items' commands the selection takes: one shape, one group selected as
 * one, or several items; none without a selection.
 */
export function selectionScope(document: Document): CommandScope | null {
    const { groups, shapes } = selectedItems(document);

    if (groups.length + shapes.length > 1) {
        return 'selection';
    }

    return groups.length === 1 ? 'group' : shapes.length === 1 ? 'shape' : null;
}

/**
 * The selected items alignment moves, as the shapes each moves: a group selected
 * as one with all its shapes, hidden ones too, and each other selected shape;
 * none with a locked shape.
 */
export function listMovableSelectedItems(document: Document): string[][] {
    const { groups, shapes } = selectedItems(document);
    const states = containerStatesOf(document);
    const unlocked = (shapeIds: string[]) =>
        !hasLayoutOffset(document, shapeIds) &&
        !shapeIds.some((id) => isShapeLocked(document, id, states));

    return [...groups.map((group) => group.shapesIds), ...shapes.map((shape) => [shape.id])].filter(
        unlocked
    );
}
