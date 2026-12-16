import type { BorderStyle } from './types';

/** Matches the canvas's `.shape` stroke width, which outlines have always had. */
export const DEFAULT_BORDER_WIDTH = 2;

/** Shared dash lengths in drawing units. Solid strokes have no dash pattern. */
export function borderDashArray(style: BorderStyle | undefined, width: number): number[] {
    switch (style) {
        case 'dashed':
            return [3 * width, 2 * width];
        case 'dotted':
            return [width, width];
        default:
            return [];
    }
}

export function borderDash(style: BorderStyle | undefined, width: number): string | undefined {
    if (!style || style === 'solid') {
        return undefined;
    }

    return borderDashArray(style, width).join(' ');
}

/** The CSS properties that draw a shape's border on the canvas: see `.shape`. */
export function borderStyleVariables(shape: { borderWidth?: number; borderStyle?: BorderStyle }) {
    const width = shape.borderWidth ?? DEFAULT_BORDER_WIDTH;

    return {
        '--shape-stroke-width': width,
        '--shape-stroke-dash': borderDash(shape.borderStyle, width) ?? 'none'
    };
}
