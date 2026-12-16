import { byDrawingOrder } from 'src/app/drawOrder';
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
    const source = useScreenSourceShapes(shapesIds);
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

interface ShapeListProps {
    shapeIds: readonly string[];
    overlayOnly?: boolean;
}

const ShapeList = memo(({ shapeIds, overlayOnly }: ShapeListProps) => {
    const source = useScreenSourceShapes(shapeIds);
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
                    {shapeIds.map((shapeId: string) => (
                        <Shape
                            key={shapeId}
                            shapeId={shapeId}
                            measurementOnly={source.has(shapeId)}
                            overlayOnly={overlayOnly}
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

ShapeList.displayName = 'ShapeList';

const SvgShapes = memo(() => <ShapeList shapeIds={useShapesIds()} />);

SvgShapes.displayName = 'SvgShapes';

/** Only the active shapes need SVG overlays. Avoid scanning the entire scene on hover. */
const CanvasOverlays = memo(() => {
    const activeIds = useAppState(({ currentDocument, session, editingText }) => {
        const ids = new Set(currentDocument.selectedShapesIds);
        if (session.hoveredShapeId) {
            ids.add(session.hoveredShapeId);
        }

        if (editingText?.documentId === currentDocument.id && !editingText.viewId) {
            ids.add(editingText.shapeId);
        }

        return [...ids]
            .map((id) => currentDocument.shapes[id])
            .filter(Boolean)
            .sort(byDrawingOrder)
            .map((shape) => shape.id);
    });

    return <ShapeList shapeIds={activeIds} overlayOnly />;
});

CanvasOverlays.displayName = 'CanvasOverlays';

interface ShapesProps {
    minimap?: boolean;
    canvasBacked?: boolean;
}

export const Shapes = memo(({ minimap = false, canvasBacked = false }: ShapesProps) => {
    if (minimap) {
        return <MinimapShapes />;
    }

    return canvasBacked ? <CanvasOverlays /> : <SvgShapes />;
});

Shapes.displayName = 'Shapes';
