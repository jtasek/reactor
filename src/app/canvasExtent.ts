import { screenOwners, screenSourceShapes } from 'src/app/screenViews';
import { layoutDocument } from 'src/app/frameLayout';
import { isFrameVisible } from 'src/app/frameState';
import { drawnBox, shownShapesIds } from 'src/app/membership';
import { frameBox } from 'src/app/frameAdoption';
import type { Document } from './types';

export const canvasExtent = (document: Document) => {
    const laidOut = layoutDocument(document);
    const { shapes, frames } = laidOut;
    const source = screenSourceShapes(laidOut);
    const owners = screenOwners(frames);
    const shown = shownShapesIds(laidOut, laidOut.editingComponentId);
    const boxes = [
        ...Object.values(shapes)
            .filter((shape) => shown.has(shape.id) && !source.has(shape.id))
            .map(drawnBox),
        ...Object.values(frames)
            .filter((frame) => !owners.get(frame.id) && isFrameVisible(laidOut, frame.id))
            .map(frameBox)
    ];

    if (boxes.length === 0) {
        return null;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const { topLeft, bottomRight } of boxes) {
        minX = Math.min(minX, topLeft.x);
        minY = Math.min(minY, topLeft.y);
        maxX = Math.max(maxX, bottomRight.x);
        maxY = Math.max(maxY, bottomRight.y);
    }

    if (!Number.isFinite(minX)) {
        return null;
    }

    const width = maxX - minX;
    const height = maxY - minY;

    return { x: minX, y: minY, width, height };
};
