import { useScreenSourceShapes } from 'src/app/frameHooks';
import React, { memo, useLayoutEffect, useState } from 'react';
import { useContainerStates, useShapesIds } from 'src/app/hooks';
import { useSettled } from 'src/app/shapeState';
import { useShapesInClosedGroupsIds, useShapesInSelectedGroupsIds } from 'src/app/selectionHooks';
import { Shape, ShapeGroups, ShapeGroupsContext } from '../Shape/Shape';
import { ComponentOutlines } from '../Shape/ComponentOutlines';
import { GroupSelections } from '../GroupSelection';

export const Shapes = memo(({ minimap = false }: { minimap?: boolean }) => {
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
                            minimap={minimap}
                            measurementOnly={source.has(shapeId)}
                            states={states}
                        />
                    ))}
                </g>
            </ShapeGroupsContext.Provider>
            <GroupSelections />
            {!minimap && <ComponentOutlines />}
        </>
    );
});

Shapes.displayName = 'Shapes';
