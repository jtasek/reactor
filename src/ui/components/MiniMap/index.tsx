import { canvasExtent } from 'src/app/canvasExtent';
import React, { FC } from 'react';

import { useControls, useCurrentDocument } from 'src/app/hooks';
import { Frames } from '../Frames/Frames';
import { ScreenViews } from '../Frames/ScreenViews';
import { MiniMap } from './MiniMap';
import { Guides } from '../Surface/Guides';
import { Shapes } from '../Surface/Shapes';

const STATIC_CAMERA = { position: { x: 0, y: 0 }, scale: 1 };

// Shown when the document is empty, so the minimap still has a sensible extent.
const DEFAULT_VIEW_BOX = '0 0 1000 1000';

/**
 * Computes a viewBox that frames every shape (with a small margin) so the
 * minimap always shows the whole canvas where the shapes are.
 */
const getContentViewBox = (document: ReturnType<typeof useCurrentDocument>): string => {
    const bounds = canvasExtent(document);

    if (!bounds) {
        return DEFAULT_VIEW_BOX;
    }

    const { x: minX, y: minY, width, height } = bounds;
    const margin = Math.max(width, height) * 0.1 || 50;

    return `${minX - margin} ${minY - margin} ${width + margin * 2} ${height + margin * 2}`;
};

export const MiniMapContainer: FC = () => {
    const { miniMap } = useControls();
    const document = useCurrentDocument();

    if (!miniMap.visible) {
        return null;
    }

    const viewBox = getContentViewBox(document);

    return (
        <MiniMap size={{ width: 200, height: 200 }} viewBox={viewBox}>
            <Guides key="minimap-guides" camera={STATIC_CAMERA} />
            <Shapes minimap />
            <ScreenViews interactive={false} />
            <Frames interactive={false} />
        </MiniMap>
    );
};
