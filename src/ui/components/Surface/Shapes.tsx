import { useScreenSourceShapes } from 'src/app/frameHooks';
import React, { memo } from 'react';
import { useContainerStates, useShapesIds } from 'src/app/hooks';
import { useSettled } from 'src/app/shapeState';
import { useShapesInClosedGroupsIds, useShapesInSelectedGroupsIds } from 'src/app/selectionHooks';
import { Shape } from '../Shape/Shape';
import { ComponentOutlines } from '../Shape/ComponentOutlines';
import { GroupSelections } from '../GroupSelection';

export const Shapes = memo(({ minimap = false }: { minimap?: boolean }) => {
    const shapesIds = useShapesIds();
    const source = useScreenSourceShapes();
    const grouped = new Set(useShapesInSelectedGroupsIds());
    const closed = new Set(useShapesInClosedGroupsIds());
    // Adding or editing a group answers the same states anew, which would redraw every shape.
    const states = useSettled(useContainerStates());

    return (
        <>
            <g id="shapes">
                {shapesIds.map((shapeId: string) => (
                    <Shape
                        key={shapeId}
                        shapeId={shapeId}
                        inSelectedGroup={grouped.has(shapeId)}
                        inClosedGroup={closed.has(shapeId)}
                        minimap={minimap}
                        measurementOnly={source.has(shapeId)}
                        states={states}
                    />
                ))}
            </g>
            <GroupSelections />
            {!minimap && <ComponentOutlines />}
        </>
    );
});

Shapes.displayName = 'Shapes';
