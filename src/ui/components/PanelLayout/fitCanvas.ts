import type { Size } from 'src/app/types';
import {
    APPLICATION_BAR_SPACE_PX,
    COMMAND_BAR_SPACE_PX,
    STATUS_BAR_HEIGHT_PX,
    TOOL_BAR_SPACE_PX
} from './geometry';

interface ViewportRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

const FIT_PADDING_PX = 24;
const BOTTOM_BAR_MARGIN_PX = 3;
const BOTTOM_BAR_CLEARANCE_PX = STATUS_BAR_HEIGHT_PX + TOOL_BAR_SPACE_PX + BOTTOM_BAR_MARGIN_PX;

function getPanelRects(selector: string): DOMRect[] {
    return Array.from(document.querySelectorAll(`${selector} > [data-panel]`), (panel) =>
        panel.getBoundingClientRect()
    );
}

function fitArea(rect: ViewportRect, bounds: Size) {
    const width = rect.right - rect.left;
    const height = rect.bottom - rect.top;

    if (width <= 0 || height <= 0) {
        return null;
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

/** The canvas between the panels docked at its sides. */
export function clearCanvas({ width, height }: Size): ViewportRect {
    const leftPanels = getPanelRects('[data-dock$="left"]');
    const rightPanels = getPanelRects('[data-dock$="right"]');
    const left = Math.max(APPLICATION_BAR_SPACE_PX, ...leftPanels.map((rect) => rect.right));
    const right = Math.min(width, ...rightPanels.map((rect) => rect.left));
    const top = Math.max(
        COMMAND_BAR_SPACE_PX,
        ...getPanelRects('[data-dock="top"]').map((rect) => rect.bottom)
    );
    const bottom = Math.min(
        height - BOTTOM_BAR_CLEARANCE_PX,
        ...getPanelRects('[data-dock="bottom"]').map((rect) => rect.top - TOOL_BAR_SPACE_PX)
    );

    return { left, top, right, bottom };
}

/** On narrow canvases the largest clear space can be below the side panels. */
export function fitCanvas({ width, height }: Size, bounds: Size) {
    const { left, top, right, bottom } = clearCanvas({ width, height });
    const center = fitArea({ left, top, right, bottom }, bounds);

    if (right - left >= width / 2) {
        return center;
    }

    const below = Math.max(
        top,
        ...getPanelRects(':is([data-dock$="left"], [data-dock$="right"])').map(
            (rect) => rect.bottom
        )
    );
    const lower = fitArea(
        { left: APPLICATION_BAR_SPACE_PX, top: below, right: width, bottom },
        bounds
    );

    if (!lower) {
        return center;
    }

    return !center || lower.scale > center.scale ? lower : center;
}
