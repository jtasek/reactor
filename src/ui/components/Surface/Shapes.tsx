import { useScreenSourceShapes } from 'src/app/frameHooks';
import React, { memo, useLayoutEffect, useState } from 'react';
import { useAppState, useContainerStates, useShapesIds } from 'src/app/hooks';
import { useSettled } from 'src/app/shapeState';
import { useShapesInClosedGroupsIds, useShapesInSelectedGroupsIds } from 'src/app/selectionHooks';
import { Shape, ShapeGroups, ShapeGroupsContext } from '../Shape/Shape';
import { ComponentOutlines } from '../Shape/ComponentOutlines';
import { GroupSelections } from '../GroupSelection';

const MinimapShapes = memo(() => {
    const shapesIds = useShapesIds();
    const source = useScreenSourceShapes();
    const states = useSettled(useContainerStates());

    return (
        <g>
            {shapesIds.map(
                (shapeId: string) =>
                    !source.has(shapeId) && (
                        <Shape key={shapeId} shapeId={shapeId} minimap states={states} />
                    )
            )}
        </g>
    );
});

MinimapShapes.displayName = 'MinimapShapes';

const CanvasShapes = memo(() => {
    const shapesIds = useShapesIds();
    const source = useScreenSourceShapes();
    const selected = useSettled(useShapesInSelectedGroupsIds());
    const closed = useSettled(useShapesInClosedGroupsIds());
    const [groups] = useState(() => new ShapeGroups());

    groups.set(selected, closed);
    useLayoutEffect(() => groups.notify(), [groups, selected, closed]);
    // Adding or editing a group answers the same states anew, which would redraw every shape.
    const states = useSettled(useContainerStates());

    return (
        <>
            <ShapeGroupsContext.Provider value={groups}>
                <g id="shapes">
                    {shapesIds.map((shapeId: string) => (
                        <Shape
                            key={shapeId}
                            shapeId={shapeId}
                            measurementOnly={source.has(shapeId)}
                            states={states}
                        />
                    ))}
                </g>
            </ShapeGroupsContext.Provider>
            <GroupSelections />
            <ComponentOutlines />
        </>
    );
});

CanvasShapes.displayName = 'CanvasShapes';

/**
 * In hybrid Canvas 2D mode, unselected shapes paint imperatively on `<CanvasLayer />`;
 * SVG only mounts interactive overlays for selected, hovered, or text-edited shapes.
 */
const CanvasBackedShapes = memo(() => {
    const shapesIds = useShapesIds();
    const selectedIds = useAppState((state) => state.currentDocument.selectedShapesIds);
    const hovered = useAppState((state) => state.session.hoveredShapeId);
    const editing = useAppState((state) =>
        state.editingText?.documentId === state.currentDocumentId && !state.editingText.viewId
            ? state.editingText.shapeId
            : null
    );
    const source = useScreenSourceShapes();
    const selected = useSettled(useShapesInSelectedGroupsIds());
    const closed = useSettled(useShapesInClosedGroupsIds());
    const [groups] = useState(() => new ShapeGroups());

    groups.set(selected, closed);
    useLayoutEffect(() => groups.notify(), [groups, selected, closed]);
    const states = useSettled(useContainerStates());
    const selectedSet = new Set(selectedIds);
    const renderedIds = shapesIds.filter(
        (id) => selectedSet.has(id) || id === hovered || id === editing
    );

    return (
        <>
            <ShapeGroupsContext.Provider value={groups}>
                <g id="shapes">
                    {renderedIds.map((shapeId: string) => (
                        <Shape
                            key={shapeId}
                            shapeId={shapeId}
                            measurementOnly={source.has(shapeId)}
                            states={states}
                        />
                    ))}
                </g>
            </ShapeGroupsContext.Provider>
            <GroupSelections />
            <ComponentOutlines />
        </>
    );
});

CanvasBackedShapes.displayName = 'CanvasBackedShapes';

export const Shapes = memo(
    ({ minimap = false, canvasBacked = false }: { minimap?: boolean; canvasBacked?: boolean }) =>
        minimap ? <MinimapShapes /> : canvasBacked ? <CanvasBackedShapes /> : <CanvasShapes />
);

Shapes.displayName = 'Shapes';
