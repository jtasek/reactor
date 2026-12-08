import { useScreenSourceShapes } from 'src/app/frameHooks';
import React, { memo, useLayoutEffect, useState } from 'react';
import { useContainerStates, useShapesIds } from 'src/app/hooks';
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

export const Shapes = memo(({ minimap = false }: { minimap?: boolean }) =>
    minimap ? <MinimapShapes /> : <CanvasShapes />
);

Shapes.displayName = 'Shapes';
