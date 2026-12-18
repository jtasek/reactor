import { canvasExtent } from 'src/app/canvasExtent';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import styles from './styles.css';
import React, { FC, useId, useRef } from 'react';

import {
    useActions,
    useCameraScale,
    useControls,
    useCurrentDocument,
    useEffects,
    useGestureInProgress
} from 'src/app/hooks';
import { MAX_SCALE, MIN_SCALE } from 'src/app/camera';

import { fitCanvas } from '../PanelLayout/fitCanvas';
import { STATUS_BAR_STYLE } from '../PanelLayout/geometry';
import { Slider } from '../Slider';

const ZOOM_PRESETS = [0.25, 0.5, 1, 2];

export const ZoomSlider: FC = () => {
    const id = useId();
    const popup = useRef<HTMLDivElement>(null);
    const scale = useCameraScale();
    const editing = useGestureInProgress();
    const { tools, ui } = useActions();
    const { grid } = useControls();
    const currentDocument = useCurrentDocument();
    const { viewSize } = useEffects();

    const percent = Math.round(scale * 100);
    const closePopup = () => popup.current?.hidePopover?.();

    // Presets and Fit can land between the keyboard's ten-percentage-point steps.
    const stepZoom = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
            event.preventDefault();
            tools.zoomIn();

            return;
        }

        if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
            event.preventDefault();
            tools.zoomOut();
        }
    };

    const fit = () => {
        closePopup();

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
        <div className={styles.pill} style={STATUS_BAR_STYLE} role="group" aria-label="Canvas zoom">
            <button
                type="button"
                className={styles.zoom}
                aria-label="Zoom out"
                title="Zoom out"
                disabled={scale <= MIN_SCALE}
                onClick={() => tools.zoomOut()}
            >
                <Minus size={16} aria-hidden="true" />
            </button>
            <button
                type="button"
                className={styles.zoom}
                popoverTarget={id}
                aria-label={`Zoom ${percent}%`}
            >
                {percent}% <ChevronDown size={14} aria-hidden="true" />
            </button>
            <button
                type="button"
                className={styles.zoom}
                aria-label="Zoom in"
                title="Zoom in"
                disabled={scale >= MAX_SCALE}
                onClick={() => tools.zoomIn()}
            >
                <Plus size={16} aria-hidden="true" />
            </button>
            <div ref={popup} className={styles.presets} id={id} popover="auto">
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
                <Slider
                    label="Zoom level"
                    min={MIN_SCALE}
                    max={MAX_SCALE}
                    step="any"
                    valueText={`${percent}%`}
                    onKeyDown={stepZoom}
                    value={scale}
                    onChange={(nextScale: number) => tools.zoom({ scale: nextScale })}
                />
                <div className={styles.presetActions}>
                    <button type="button" disabled={editing} onClick={fit}>
                        Fit
                    </button>
                    {ZOOM_PRESETS.map((value) => (
                        <button
                            type="button"
                            key={value}
                            onClick={() => {
                                tools.zoom({ scale: value });
                                closePopup();
                            }}
                        >
                            {value * 100}%
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};
