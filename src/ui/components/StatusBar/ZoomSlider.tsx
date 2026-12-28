import React, { type CSSProperties, type FC } from 'react';
import { MAX_SCALE, MIN_SCALE } from 'src/app/camera';
import { useActions, useCameraScale, useControls, useGestureInProgress } from 'src/app/hooks';
import { ZoomFitCommand } from 'src/commands/zoom';
import { STATUS_BAR_STYLE } from '../PanelLayout/geometry';
import { ZoomControl } from '../ZoomControl';

const CANVAS_ZOOM_STYLE = {
    ...STATUS_BAR_STYLE,
    '--zoom-bottom': 'calc(var(--dock-bottom-inset) + var(--panel-gap))'
} as CSSProperties;

export const ZoomSlider: FC = () => {
    const scale = useCameraScale();
    const editing = useGestureInProgress();
    const { tools, ui, runCommand } = useActions();
    const { grid } = useControls();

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
            onFit={() => runCommand(ZoomFitCommand)}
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
