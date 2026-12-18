import type { Size } from 'src/app/types';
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
import { MAX_SCALE, MIN_SCALE, ZOOM_STEP } from 'src/app/camera';

import { APPLICATION_BAR_SPACE_PX } from '../PanelLayout/geometry';
import { Slider } from '../Slider';

function fitArea(left: number, top: number, right: number, bottom: number, bounds: Size) {
    const width = right - left;
    const height = bottom - top;
    const padding = Math.min(24, width / 10, height / 10);

    return {
        scale: Math.min(
            (width - 2 * padding) / Math.max(1, bounds.width),
            (height - 2 * padding) / Math.max(1, bounds.height)
        ),
        point: { x: (left + right) / 2, y: (top + bottom) / 2 }
    };
}

/** On narrow canvases the largest clear space can be below the side panels. */
function canvasSpace(width: number, height: number, bounds: Size) {
    const panels = (selector: string) =>
        Array.from(document.querySelectorAll(`${selector} > [data-panel]`), (panel) =>
            panel.getBoundingClientRect()
        );
    const leftPanels = panels('[data-dock$="left"]');
    const rightPanels = panels('[data-dock$="right"]');
    const left = Math.max(APPLICATION_BAR_SPACE_PX, ...leftPanels.map((rect) => rect.right));
    const right = Math.min(width, ...rightPanels.map((rect) => rect.left));
    const top = Math.max(76, ...panels('[data-dock="top"]').map((rect) => rect.bottom));
    const bottom = Math.min(
        height - 84,
        ...panels('[data-dock="bottom"]').map((rect) => rect.top - 56)
    );
    const center = fitArea(left, top, right, bottom, bounds);
    if (right - left >= width / 2) {
        return center;
    }

    const below = Math.max(top, ...leftPanels.concat(rightPanels).map((rect) => rect.bottom));
    const lower = fitArea(APPLICATION_BAR_SPACE_PX, below, width, bottom, bounds);

    return lower.scale > center.scale ? lower : center;
}

export const ZoomSlider: FC = () => {
    const id = useId();
    const popup = useRef<HTMLDivElement>(null);
    const scale = useCameraScale();
    const editing = useGestureInProgress();
    const { tools, ui } = useActions();
    const { grid } = useControls();
    const currentDocument = useCurrentDocument();
    const { viewSize } = useEffects();

    const fit = () => {
        popup.current?.hidePopover();
        const bounds = canvasExtent(currentDocument);
        if (!bounds) {
            tools.zoomReset();

            return;
        }

        const { width, height } = viewSize();
        const space = canvasSpace(width, height, bounds);
        if (space.scale <= 0) {
            return;
        }

        tools.zoomToAnchor({
            ...space,
            anchor: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        });
    };

    return (
        <div className={styles.pill} role="group" aria-label="Canvas zoom">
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
                aria-label={`Zoom ${Math.round(scale * 100)}%`}
            >
                {Math.round(scale * 100)}% <ChevronDown size={14} aria-hidden="true" />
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
                    step={ZOOM_STEP}
                    value={scale}
                    onChange={(scale: number) => tools.zoom({ scale })}
                />
                <div>
                    <button type="button" disabled={editing} onClick={fit}>
                        Fit
                    </button>
                    {[0.25, 0.5, 1, 2].map((value) => (
                        <button
                            type="button"
                            key={value}
                            onClick={() => {
                                tools.zoom({ scale: value });
                                popup.current?.hidePopover();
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
