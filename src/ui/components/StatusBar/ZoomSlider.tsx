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

interface ViewportRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

const FIT_PADDING_PX = 24;
const TOP_BAR_CLEARANCE_PX = 76;
const BOTTOM_BAR_CLEARANCE_PX = 84;
const BOTTOM_PANEL_OFFSET_PX = 56;
const ZOOM_PRESETS = [0.25, 0.5, 1, 2];

function getPanelRects(selector: string): DOMRect[] {
    return Array.from(document.querySelectorAll(`${selector} > [data-panel]`), (panel) =>
        panel.getBoundingClientRect()
    );
}

function fitArea(rect: ViewportRect, bounds: Size) {
    const width = rect.right - rect.left;
    const height = rect.bottom - rect.top;

    if (width <= 0 || height <= 0) {
        return {
            scale: 0,
            point: { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }
        };
    }

    const padding = Math.min(FIT_PADDING_PX, width / 10, height / 10);

    return {
        scale: Math.min(
            (width - 2 * padding) / Math.max(1, bounds.width),
            (height - 2 * padding) / Math.max(1, bounds.height)
        ),
        point: { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 }
    };
}

/** On narrow canvases the largest clear space can be below the side panels. */
function canvasSpace(width: number, height: number, bounds: Size) {
    const leftPanels = getPanelRects('[data-dock$="left"]');
    const rightPanels = getPanelRects('[data-dock$="right"]');
    const left = Math.max(APPLICATION_BAR_SPACE_PX, ...leftPanels.map((rect) => rect.right));
    const right = Math.min(width, ...rightPanels.map((rect) => rect.left));
    const top = Math.max(
        TOP_BAR_CLEARANCE_PX,
        ...getPanelRects('[data-dock="top"]').map((rect) => rect.bottom)
    );
    const bottom = Math.min(
        height - BOTTOM_BAR_CLEARANCE_PX,
        ...getPanelRects('[data-dock="bottom"]').map((rect) => rect.top - BOTTOM_PANEL_OFFSET_PX)
    );

    const center = fitArea({ left, top, right, bottom }, bounds);

    if (right - left >= width / 2) {
        return center;
    }

    const below = Math.max(top, ...leftPanels.concat(rightPanels).map((rect) => rect.bottom));
    const lower = fitArea(
        { left: APPLICATION_BAR_SPACE_PX, top: below, right: width, bottom },
        bounds
    );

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

    const percent = Math.round(scale * 100);
    const closePopup = () => popup.current?.hidePopover?.();

    const fit = () => {
        closePopup();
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
                    step={ZOOM_STEP}
                    value={scale}
                    onChange={(nextScale: number) => tools.zoom({ scale: nextScale })}
                />
                <div>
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
