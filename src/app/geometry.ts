import type { Box, Corner, Point, ResizeHandlerType, Shape, ShapeInput, Size, Text } from './types';
import { insidePolygon, mapPathPoints, pathOutline } from './pathGeometry';
import {
    DEFAULT_TEXT_FONT_SIZE,
    assertNever,
    boxCenter,
    getDistance,
    getShapeBounds,
    mapPointBetweenBoxes,
    movedEdges,
    overlaps,
    resizeBox,
    rotatePoint
} from './utils';

/** Half the stroke width shapes are drawn with (`.shape` in src/tools/styles.css). */
const STROKE_HALF_WIDTH = 1;

/** Extra reach of a press, in screen pixels, so thin strokes stay easy to hit. */
const HIT_SLOP_PX = 4;

const MIN_TEXT_SIZE = 1;

export function hasActiveWrapWidth(shape: Shape): shape is Text & { wrapWidth: number } {
    return shape.type === 'text' && shape.sizingMode !== 'auto-width' && (shape.wrapWidth ?? 0) > 0;
}

function scaleTextTypography(shape: Text, original: Text, scale: number) {
    const baseFontSize = original.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
    const nextFontSize = Math.max(MIN_TEXT_SIZE, baseFontSize * scale);
    const effectiveScale = nextFontSize / baseFontSize;

    shape.fontSize = nextFontSize;

    if (hasActiveWrapWidth(original)) {
        shape.wrapWidth = Math.max(MIN_TEXT_SIZE, original.wrapWidth * effectiveScale);
    }

    if (original.letterSpacing !== undefined && original.letterSpacing !== 0) {
        shape.letterSpacing = original.letterSpacing * effectiveScale;
    }
}

const translatePoint = (point: Point, delta: Point): Point => ({
    x: point.x + delta.x,
    y: point.y + delta.y
});

/** Moves a shape's geometry, and its measured bounds, by `delta` in place. */
/** How far a clone is offset from its original so it does not cover it. */
export const CLONE_OFFSET: Point = { x: 10, y: 10 };

export function translateShape(shape: ShapeInput, delta: Point): void {
    switch (shape.type) {
        case 'line':
            shape.start = translatePoint(shape.start, delta);
            shape.end = translatePoint(shape.end, delta);
            break;
        case 'path':
        case 'rectangle':
        case 'image':
        case 'ellipse':
        case 'text':
        case 'instance':
            shape.position = translatePoint(shape.position, delta);
            break;
        default:
            assertNever(shape);
    }

    // Shift the measured bounds too so the selection box and handles follow the
    // shape immediately, without waiting for the next getBBox measurement.
    if (shape.bounds) {
        shape.bounds = {
            topLeft: translatePoint(shape.bounds.topLeft, delta),
            bottomRight: translatePoint(shape.bounds.bottomRight, delta),
            width: shape.bounds.width,
            height: shape.bounds.height
        };
    }
}

/** `point` moved away from `origin` by `factor`. */
const scaleAbout = (point: Point, origin: Point, factor: number): Point => ({
    x: origin.x + (point.x - origin.x) * factor,
    y: origin.y + (point.y - origin.y) * factor
});

/**
 * Gives a shape `original`'s geometry and measured bounds scaled by `factor`
 * about `origin`, then moved by `delta`: how a group's shapes follow the group.
 */
export function placeShapeFrom(
    shape: Shape,
    original: Shape,
    origin: Point,
    factor: number,
    delta: Point
): void {
    const scaleAndTranslatePoint = (point: Point) =>
        translatePoint(scaleAbout(point, origin, factor), delta);

    switch (shape.type) {
        case 'rectangle':
        case 'image':
        case 'ellipse':
            if (original.type === shape.type) {
                shape.position = scaleAndTranslatePoint(original.position);
                shape.size = {
                    width: original.size.width * factor,
                    height: original.size.height * factor
                };
            }

            if (
                (shape.type === 'rectangle' || shape.type === 'image') &&
                original.type === shape.type &&
                original.cornerRadius !== undefined
            ) {
                shape.cornerRadius = original.cornerRadius * factor;
            }
            break;
        case 'line':
            if (original.type === 'line') {
                shape.start = scaleAndTranslatePoint(original.start);
                shape.end = scaleAndTranslatePoint(original.end);
            }
            break;
        case 'path':
            if (original.type === 'path') {
                shape.position = scaleAndTranslatePoint(original.position);
                shape.points = mapPathPoints(original.points, ({ x, y }) => ({
                    x: x * factor,
                    y: y * factor
                }));
            }
            break;
        case 'text':
            if (original.type === 'text') {
                shape.position = scaleAndTranslatePoint(original.position);
                scaleTextTypography(shape, original, factor);
            }
            break;
        case 'instance':
            if (original.type === 'instance') {
                shape.position = scaleAndTranslatePoint(original.position);
                if (original.size) {
                    shape.size = {
                        width: original.size.width * factor,
                        height: original.size.height * factor
                    };
                }
            }
            break;
        default:
            assertNever(shape);
    }

    if (!original.bounds) {
        delete shape.bounds;

        return;
    }

    {
        const topLeft = scaleAndTranslatePoint(original.bounds.topLeft);
        const bottomRight = scaleAndTranslatePoint(original.bounds.bottomRight);

        shape.bounds = {
            topLeft,
            bottomRight,
            width: bottomRight.x - topLeft.x,
            height: bottomRight.y - topLeft.y
        };
    }
}

/**
 * Project a text corner's drag onto its drawn diagonal before snapping.
 * A small vertical motion must not multiply by a long line's aspect ratio.
 */
export function textResizePoint(
    box: Box,
    handle: ResizeHandlerType,
    rotation: number,
    start: Point,
    pointer: Point
): Point {
    const edges = movedEdges(handle);
    const isCorner = (edges.left || edges.right) && (edges.top || edges.bottom);

    if (!isCorner || box.width <= 0 || box.height <= 0) {
        return pointer;
    }

    const center = boxCenter(box);
    const corner = rotatePoint(
        {
            x: edges.left ? box.topLeft.x : box.bottomRight.x,
            y: edges.top ? box.topLeft.y : box.bottomRight.y
        },
        center,
        rotation
    );
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const diagonalLengthSq = dx * dx + dy * dy;
    const projection = ((pointer.x - start.x) * dx + (pointer.y - start.y) * dy) / diagonalLengthSq;

    return { x: corner.x + projection * dx, y: corner.y + projection * dy };
}

/**
 * Resizes a box from a handle drag while locking it to `ratio` (width / height).
 * Corner handles keep the dominant axis and anchor the opposite corner; middle
 * handles drive their own axis, derive the other from the ratio, and stay
 * centred on the perpendicular axis.
 */
export function resizeAspectBox(
    oldBox: Box,
    handlerType: ResizeHandlerType,
    pointer: Point,
    ratio: number,
    min = 1
): Box {
    const free = resizeBox(oldBox, handlerType, pointer, min);

    const left = oldBox.topLeft.x;
    const top = oldBox.topLeft.y;
    const right = oldBox.bottomRight.x;
    const bottom = oldBox.bottomRight.y;
    const centerX = left + oldBox.width / 2;
    const centerY = top + oldBox.height / 2;

    const isHorizontalMiddle = handlerType === 'middleLeft' || handlerType === 'middleRight';
    const isVerticalMiddle = handlerType === 'middleTop' || handlerType === 'middleBottom';

    let width = free.width;
    let height = free.height;

    if (isHorizontalMiddle) {
        height = width / ratio;
    } else if (isVerticalMiddle) {
        width = height * ratio;
    } else if (width / ratio >= height) {
        height = width / ratio;
    } else {
        width = height * ratio;
    }

    const {
        left: movesLeft,
        right: movesRight,
        top: movesTop,
        bottom: movesBottom
    } = movedEdges(handlerType);

    let x = centerX - width / 2;

    if (movesLeft) {
        x = right - width;
    } else if (movesRight) {
        x = left;
    }

    let y = centerY - height / 2;

    if (movesTop) {
        y = bottom - height;
    } else if (movesBottom) {
        y = top;
    }

    return {
        topLeft: { x, y },
        bottomRight: { x: x + width, y: y + height },
        width,
        height
    };
}

/**
 * Moves a box resized in a rotated shape's unrotated frame so the shape is drawn
 * where it was: the shape rotates about its box's center, which moves as the box
 * changes size, so the box is shifted by how far the old and new pivots would
 * carry it apart.
 */
export function keepDrawnPlace(box: Box, oldCenter: Point, rotation: number): Box {
    const center = boxCenter(box);
    const drawn = rotatePoint(center, oldCenter, rotation);
    const shift = { x: drawn.x - center.x, y: drawn.y - center.y };

    return {
        topLeft: translatePoint(box.topLeft, shift),
        bottomRight: translatePoint(box.bottomRight, shift),
        width: box.width,
        height: box.height
    };
}

/**
 * Keeps a side the old box lacked, as a flat line's height, where it was: a
 * line's or pen's points have nothing to stretch along it, so the box must not
 * grow there.
 */
function keepFlatSides(box: Box, oldBox: Box): Box {
    const left = oldBox.width > 0 ? box.topLeft.x : oldBox.topLeft.x;
    const top = oldBox.height > 0 ? box.topLeft.y : oldBox.topLeft.y;
    const width = oldBox.width > 0 ? box.width : 0;
    const height = oldBox.height > 0 ? box.height : 0;

    return {
        topLeft: { x: left, y: top },
        bottomRight: { x: left + width, y: top + height },
        width,
        height
    };
}

/** Images never letterbox, and text scales with its font size. */
export const keepsAspectRatio = (shape: Shape) => shape.type === 'image' || shape.type === 'text';

/** A flat box counts as square. */
export const aspectRatio = (box: Box) =>
    box.width > 0 && box.height > 0 ? box.width / box.height : 1;

/**
 * Resizes a shape in place so the dragged handle follows `pointer`, from the shape
 * as it was when the drag began (`original`), so the result depends only on where
 * the pointer is. The shape is drawn rotated about its box center while its
 * geometry stays axis-aligned: the pointer is mapped into that unrotated frame,
 * and the resized box is moved so the opposite handle stays where it was drawn.
 */
export function resizeShapeFromHandle(
    shape: Shape,
    handlerType: ResizeHandlerType,
    pointer: Point,
    original: Shape
): void {
    const oldBox = getShapeBounds(original);
    const center = boxCenter(oldBox);
    const rotation = original.rotation ?? 0;
    const local = rotation ? rotatePoint(pointer, center, -rotation) : pointer;
    const free = resizeBox(oldBox, handlerType, local);
    const resized = keepsAspectRatio(original)
        ? resizeAspectBox(oldBox, handlerType, local, aspectRatio(oldBox))
        : original.type === 'line' || original.type === 'path'
          ? keepFlatSides(free, oldBox)
          : free;
    const box = rotation ? keepDrawnPlace(resized, center, rotation) : resized;
    const scaleX = oldBox.width > 0 ? box.width / oldBox.width : 1;
    const scaleY = oldBox.height > 0 ? box.height / oldBox.height : 1;

    switch (shape.type) {
        case 'image':
        case 'rectangle':
        case 'ellipse':
            shape.position = { x: box.topLeft.x, y: box.topLeft.y };
            shape.size = { width: box.width, height: box.height };
            break;

        case 'line':
            if (original.type === 'line') {
                shape.start = mapPointBetweenBoxes(original.start, oldBox, box);
                shape.end = mapPointBetweenBoxes(original.end, oldBox, box);
            }
            break;

        case 'path':
            if (original.type === 'path') {
                shape.position = { x: box.topLeft.x, y: box.topLeft.y };
                shape.points = mapPathPoints(original.points, (point) => {
                    const mapped = mapPointBetweenBoxes(
                        { x: original.position.x + point.x, y: original.position.y + point.y },
                        oldBox,
                        box
                    );

                    return { x: mapped.x - box.topLeft.x, y: mapped.y - box.topLeft.y };
                });
            }
            break;

        case 'text':
            if (original.type === 'text') {
                scaleTextTypography(shape, original, scaleY);
                // Text is placed at its baseline, below the top of its box.
                shape.position = {
                    x: box.topLeft.x + (original.position.x - oldBox.topLeft.x) * scaleX,
                    y: box.topLeft.y + (original.position.y - oldBox.topLeft.y) * scaleY
                };
            }
            break;

        case 'instance':
            shape.position = { x: box.topLeft.x, y: box.topLeft.y };
            shape.size = { width: box.width, height: box.height };
            break;

        default:
            assertNever(shape);
    }

    // The pivot follows the new box at once, rather than after the next measurement.
    shape.bounds = box;
}

/** How far from a shape's drawn geometry a press still hits it, in world units. */
export function hitTolerance(cameraScale: number): number {
    return STROKE_HALF_WIDTH + HIT_SLOP_PX / cameraScale;
}

function distanceToBox(point: Point, box: Box): number {
    const dx = Math.max(box.topLeft.x - point.x, 0, point.x - box.bottomRight.x);
    const dy = Math.max(box.topLeft.y - point.y, 0, point.y - box.bottomRight.y);

    return Math.hypot(dx, dy);
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const t =
        lengthSquared === 0
            ? 0
            : Math.max(
                  0,
                  Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared)
              );

    return getDistance(point, { x: start.x + t * dx, y: start.y + t * dy });
}

function distanceToPolyline(point: Point, points: Point[]): number {
    if (points.length === 1) {
        return getDistance(point, points[0]);
    }

    let distance = Infinity;

    for (let index = 1; index < points.length; index++) {
        distance = Math.min(distance, distanceToSegment(point, points[index - 1], points[index]));
    }

    return distance;
}

/** A corner radius a rectangle of `size` can take: at most half its shorter side, at least none. */
export const limitCornerRadius = (size: Size, radius: number) =>
    Math.min(Math.max(0, radius), Math.min(size.width, size.height) / 2);

/** The way in from each corner of a box, along its diagonal. */
export const CORNER_INWARD: Record<Corner, Point> = {
    topLeft: { x: 1, y: 1 },
    topRight: { x: -1, y: 1 },
    bottomRight: { x: -1, y: -1 },
    bottomLeft: { x: 1, y: -1 }
};

/** Radius of a selection handle in screen pixels. */
export const HANDLE_RADIUS = 5;

/** A box's corners, clockwise from its top left. */
export const CORNERS: Corner[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

export const isCorner = (value: string): value is Corner => Object.hasOwn(CORNER_INWARD, value);

/**
 * Whether `point` hits `shape` where it is drawn: within `tolerance` of its
 * outline, or anywhere inside a closed shape (rectangle, image, text,
 * ellipse). Lines and pens are open, so only their stroke hits (see
 * `hitsSelectedBox` for dragging a selected one from inside its box). Shapes are drawn
 * rotated about their box center, so the point is tested in the unrotated frame.
 */
export function hitTestShape(shape: Shape, point: Point, tolerance: number): boolean {
    const bounds = getShapeBounds(shape);
    const local = shape.rotation ? rotatePoint(point, boxCenter(bounds), -shape.rotation) : point;

    switch (shape.type) {
        case 'rectangle':
        case 'image':
        case 'text':
        case 'instance':
            return distanceToBox(local, bounds) <= tolerance;
        case 'ellipse': {
            const rx = shape.size.width / 2;
            const ry = shape.size.height / 2;
            // Inflating the radii approximates the band around the outline.
            const dx = (local.x - (shape.position.x + rx)) / (rx + tolerance);
            const dy = (local.y - (shape.position.y + ry)) / (ry + tolerance);

            return dx * dx + dy * dy <= 1;
        }
        case 'line':
            return distanceToSegment(local, shape.start, shape.end) <= tolerance;
        case 'path': {
            const outline = pathOutline(shape);

            if (outline.length === 0) {
                return false;
            }
            const inPath = { x: local.x - shape.position.x, y: local.y - shape.position.y };

            return (
                distanceToPolyline(inPath, shape.closed ? [...outline, outline[0]] : outline) <=
                    tolerance ||
                (Boolean(shape.closed) && insidePolygon(inPath, outline))
            );
        }
        default:
            return assertNever(shape);
    }
}

/**
 * Whether `point` falls in the box of a selected line or path, so it can be dragged
 * from inside its selection box. Presses try `hitTestShape` on every shape first, so
 * shapes drawn inside that box can still be pressed.
 */
export function hitsSelectedBox(shape: Shape, point: Point, tolerance: number): boolean {
    if (!shape.selected || (shape.type !== 'line' && shape.type !== 'path')) {
        return false;
    }
    if (shape.type === 'path' && shape.points.length === 0) {
        return false;
    }
    const bounds = getShapeBounds(shape);
    const local = shape.rotation ? rotatePoint(point, boxCenter(bounds), -shape.rotation) : point;

    return distanceToBox(local, bounds) <= tolerance;
}

function boxCorners(box: Pick<Box, 'topLeft' | 'bottomRight'>): Point[] {
    return [
        box.topLeft,
        { x: box.bottomRight.x, y: box.topLeft.y },
        box.bottomRight,
        { x: box.topLeft.x, y: box.bottomRight.y }
    ];
}

/** Whether the projections of two point sets onto `axis` do not overlap. */
function separatedAlong(axis: Point, a: Point[], b: Point[]): boolean {
    const project = (points: Point[]) => points.map((point) => point.x * axis.x + point.y * axis.y);
    const pa = project(a);
    const pb = project(b);

    return Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa);
}

/**
 * Whether a shape's drawn bounding box (rotated with the shape) intersects an
 * axis-aligned `area`, such as a marquee. Rotated boxes are compared with the
 * separating axis test.
 */
export function shapeIntersectsBox(
    shape: Shape,
    area: Pick<Box, 'topLeft' | 'bottomRight'>
): boolean {
    const bounds = getShapeBounds(shape);
    const { rotation } = shape;

    if (!rotation) {
        return overlaps(area, bounds);
    }

    const center = boxCenter(bounds);
    const corners = boxCorners(bounds).map((corner) => rotatePoint(corner, center, rotation));
    const radians = (rotation * Math.PI) / 180;
    const axes = [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: Math.cos(radians), y: Math.sin(radians) },
        { x: -Math.sin(radians), y: Math.cos(radians) }
    ];

    return !axes.some((axis) => separatedAlong(axis, corners, boxCorners(area)));
}

/** The direction each resize handle points from the box center, in degrees clockwise from +x. */
const HANDLE_DIRECTIONS: Record<ResizeHandlerType, number> = {
    middleRight: 0,
    bottomRight: 45,
    middleBottom: 90,
    bottomLeft: 135,
    middleLeft: 180,
    topLeft: 225,
    middleTop: 270,
    topRight: 315
};

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

/** The resize cursor for a handle of a shape drawn rotated by `rotation` degrees. */
export function resizeCursor(handlerType: ResizeHandlerType, rotation = 0): string {
    const direction = (((HANDLE_DIRECTIONS[handlerType] + rotation) % 180) + 180) % 180;

    return RESIZE_CURSORS[Math.round(direction / 45) % RESIZE_CURSORS.length];
}
