import { HANDLE_RADIUS } from './geometry';
import type { GroupFrame } from './membership';
import type { Box, Camera, Point, Size } from './types';
import { boxCenter, rotatePoint } from './utils';

export const SELECTION_BUTTON_SIZE = 28;
const RADIUS = SELECTION_BUTTON_SIZE / 2;
const HANDLE_CLEARANCE = 8;
// Round outwards to keep at least 8px between the circular button and the 5px handle.
const OFFSET = Math.ceil((RADIUS + HANDLE_RADIUS + HANDLE_CLEARANCE) / Math.SQRT2);
const MARGIN = RADIUS + 4;
const MIN_DISTANCE = 2 * RADIUS + 6;
const REACH = 6;

function clampToAxis(value: number, limit: number) {
    return Math.max(MARGIN, Math.min(value, limit));
}

/** Clamp only the offscreen corner unless the buttons would collide. */
function fitAxis(first: number, second: number, length: number) {
    const limit = length - MARGIN;
    const low = clampToAxis(Math.min(first, second), limit);
    const high = clampToAxis(Math.max(first, second), limit);
    const gap = Math.min(MIN_DISTANCE, Math.abs(second - first));
    const start = Math.min(low, limit - gap) - RADIUS;
    const end = Math.max(high - RADIUS, start + gap);

    return first < second ? [start, end] : [end, start];
}

function isNearAxis(
    value: number,
    min: number,
    max: number,
    button: number,
    alreadyShown: boolean
) {
    const start = alreadyShown ? Math.min(min, button) : min;
    const end = alreadyShown ? Math.max(max, button + 2 * RADIUS) : max;

    return value >= start - REACH && value <= end + REACH;
}

/** Apply diagonal offsets in the shape's local axes at a constant screen distance. */
export function selectionButtons({ box, rotation }: GroupFrame, camera: Camera, viewport: Size) {
    const center = boxCenter(box);
    const origin = {
        x: center.x * camera.scale + camera.position.x,
        y: center.y * camera.scale + camera.position.y
    };
    const dx = (box.width * camera.scale) / 2 + OFFSET;
    const dy = (box.height * camera.scale) / 2 + OFFSET;

    function edge(side: number) {
        const x = origin.x + side * dx;
        const menu = rotatePoint({ x, y: origin.y - dy }, origin, rotation);
        const ai = rotatePoint({ x, y: origin.y + dy }, origin, rotation);
        const overflow =
            Math.max(0, MARGIN - Math.min(menu.x, ai.x)) +
            Math.max(0, Math.max(menu.x, ai.x) + MARGIN - viewport.width) +
            Math.max(0, MARGIN - Math.min(menu.y, ai.y)) +
            Math.max(0, Math.max(menu.y, ai.y) + MARGIN - viewport.height);

        return { menu, ai, overflow };
    }

    const right = edge(1);
    const left = right.overflow ? edge(-1) : right;
    const { menu, ai } = left.overflow < right.overflow ? left : right;
    const [menuLeft, aiLeft] = fitAxis(menu.x, ai.x, viewport.width);
    const [menuTop, aiTop] = fitAxis(menu.y, ai.y, viewport.height);

    return { menu: { left: menuLeft, top: menuTop }, ai: { left: aiLeft, top: aiTop } };
}

/** Keep the menu reachable from the selection without intercepting unrelated clicks. */
export function selectionMenuShown(
    extent: Box,
    camera: Camera,
    pointer: { current: Point; inside: boolean },
    menu: { left: number; top: number },
    alreadyShown = false
) {
    if (!pointer.inside) {
        return false;
    }

    const { scale, position } = camera;
    const x = pointer.current.x * scale + position.x;
    const y = pointer.current.y * scale + position.y;

    return (
        isNearAxis(
            x,
            extent.topLeft.x * scale + position.x,
            extent.bottomRight.x * scale + position.x,
            menu.left,
            alreadyShown
        ) &&
        isNearAxis(
            y,
            extent.topLeft.y * scale + position.y,
            extent.bottomRight.y * scale + position.y,
            menu.top,
            alreadyShown
        )
    );
}
