import React, { type CSSProperties, type FC } from 'react';
import { canvasExtent } from 'src/app/canvasExtent';
import { MAX_SCALE, MIN_SCALE } from 'src/app/camera';
import {
    useActions,
    useCameraScale,
    useControls,
    useCurrentDocument,
    useEffects,
    useGestureInProgress
} from 'src/app/hooks';
import { fitCanvas } from '../PanelLayout/fitCanvas';
import { STATUS_BAR_STYLE } from '../PanelLayout/geometry';
import { ZoomControl } from '../ZoomControl';

const CANVAS_ZOOM_STYLE = {
    ...STATUS_BAR_STYLE,
    '--zoom-bottom': 'calc(var(--dock-bottom-inset) + var(--panel-gap))'
} as CSSProperties;

export const ZoomSlider: FC = () => {
    const scale = useCameraScale();
    const editing = useGestureInProgress();
    const { tools, ui } = useActions();
    const { grid } = useControls();
    const currentDocument = useCurrentDocument();
    const { viewSize } = useEffects();

    const fit = () => {
        const bounds = canvasExtent(currentDocument);

        if (!bounds) {
            tools.zoomReset();

            return;
        }

        const space = fitCanvas(viewSize(), bounds);

        if (!space) {
            return;
        }

        tools.zoomToAnchor({
            ...space,
            anchor: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        });
    };

    return (
        <ZoomControl
            label="Canvas zoom"
            scale={scale}
            min={MIN_SCALE}
            max={MAX_SCALE}
            fitDisabled={editing}
            style={CANVAS_ZOOM_STYLE}
            onZoomIn={() => tools.zoomIn()}
            onZoomOut={() => tools.zoomOut()}
            onChange={(nextScale) => tools.zoom({ scale: nextScale })}
            onFit={fit}
        >
            {grid.visible && (
                <label>
                    <input
                        type="checkbox"
                        checked={!!grid.lines}
                        onChange={() => ui.toggleGridLines()}
                    />{' '}
                    Grid lines
                </label>
            )}
        </ZoomControl>
    );
};
