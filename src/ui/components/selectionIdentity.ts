import { drawnExtent, selectionContainer, shownShapesIds } from 'src/app/membership';
import type { Box, Document } from 'src/app/types';
import type { ObjectType } from './ObjectTypeSymbol';

export interface SelectionIdentity {
    type: ObjectType;
    name: string;
    extent: Box | null;
}

/** The object represented by one selection, including container selections. */
export function selectionIdentity(
    document: Document,
    surfaceSelected = false
): SelectionIdentity | null {
    const container = selectionContainer(document);

    if (container) {
        return { type: container.type, name: container.name, extent: document.selectionExtent };
    }

    const layerId = document.selectedLayersIds[0];

    if (document.selectedLayersIds.length === 1 && document.layers[layerId]) {
        const layer = document.layers[layerId];
        const shown = shownShapesIds(document, document.editingComponentId);

        return {
            type: 'layer',
            name: layer.name,
            extent: drawnExtent(
                document,
                document.shapesIds.filter(
                    (id) => shown.has(id) && document.shapes[id]?.layerId === layer.id
                )
            )
        };
    }

    if (surfaceSelected) {
        const shown = shownShapesIds(document, document.editingComponentId);

        return {
            type: 'surface',
            name: 'Canvas',
            extent: drawnExtent(
                document,
                document.shapesIds.filter((id) => {
                    if (!shown.has(id)) {
                        return false;
                    }
                    const assigned = document.shapes[id]?.layerId;

                    return !assigned || !document.layers[assigned];
                })
            )
        };
    }

    const shapeId = document.selectedShapesIds[0];

    if (document.selectedShapesIds.length !== 1 || !document.shapes[shapeId]) {
        return null;
    }

    const shape = document.shapes[shapeId];

    return { type: shape.type, name: shape.name, extent: document.selectionExtent };
}
