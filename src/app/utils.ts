import { type ContainerStates, containerStatesOf } from './containerState';
import { TEXT_ASCENT_RATIO, TEXT_CHAR_WIDTH_RATIO } from '../shared/textMetrics';
import { frameState } from './frameState';
import { mapPathPoints, pathOutline } from './pathGeometry';
import {
    Box,
    Component,
    Document,
    Ellipse,
    Group,
    Image,
    ImageFit,
    Line,
    Path,
    Point,
    Rectangle,
    ResizeHandlerType,
    Shape,
    ShapeInput,
    Text,
    TextAlign,
    Vector
} from './types';

export function stringifyPath(path: Point[]): string {
    return path.map((point: Point) => `${point.x}, ${point.y}`).join(' ');
}

/** Exhaustiveness check for switches over a union: unreachable when every case is handled. */
export function assertNever(value: never): never {
    throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}

export function debounce<A extends unknown[]>(
    fn: (...args: A) => void,
    delay: number
): (...args: A) => void {
    let timer: ReturnType<typeof setTimeout> | undefined;

    return (...args: A) => {
        if (timer !== undefined) {
            clearTimeout(timer);
        }

        timer = setTimeout(() => fn(...args), delay);
    };
}

export function getDistance(p1: Point, p2: Point): number {
    return Math.hypot(Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
}

export function getRectBoundingBox(
    shape: Pick<Rectangle | Image | Ellipse, 'position' | 'size'>
): Box {
    const topLeft = { ...shape.position };
    const bottomRight = {
        x: shape.position.x + shape.size.width,
        y: shape.position.y + shape.size.height
    };

    return {
        topLeft,
        bottomRight,
        width: shape.size.width,
        height: shape.size.height
    };
}

export function getEllipseBoundingBox(ellipse: Pick<Ellipse, 'position' | 'size'>): Box {
    return getRectBoundingBox(ellipse);
}

export function getLineBoundingBox(line: Pick<Line, 'start' | 'end'>): Box {
    const topLeft = {
        x: Math.min(line.start.x, line.end.x),
        y: Math.min(line.start.y, line.end.y)
    };
    const bottomRight = {
        x: Math.max(line.start.x, line.end.x),
        y: Math.max(line.start.y, line.end.y)
    };
    const width = Math.abs(line.end.x - line.start.x);
    const height = Math.abs(line.end.y - line.start.y);

    return { topLeft, bottomRight, height, width };
}

export function getPathBoundingBox(path: Pick<Path, 'position' | 'points' | 'closed'>) {
    const points = pathOutline(path);

    if (points.length === 0) {
        return {
            topLeft: { ...path.position },
            bottomRight: { ...path.position },
            width: 0,
            height: 0
        };
    }

    const { minX, minY, maxX, maxY } = points.reduce(
        (acc, { x, y }) => ({
            minX: Math.min(acc.minX, x),
            minY: Math.min(acc.minY, y),
            maxX: Math.max(acc.maxX, x),
            maxY: Math.max(acc.maxY, y)
        }),
        {
            minX: points[0].x,
            minY: points[0].y,
            maxX: points[0].x,
            maxY: points[0].y
        }
    );

    const topLeft = { x: path.position.x + minX, y: path.position.y + minY };
    const bottomRight = { x: path.position.x + maxX, y: path.position.y + maxY };
    const width = maxX - minX;
    const height = maxY - minY;

    return {
        topLeft,
        bottomRight,
        width,
        height
    };
}

export const DEFAULT_TEXT_FONT_SIZE = 24; // matches .shape font-size: 1.5rem
export const DEFAULT_TEXT_FONT_FAMILY = 'Roboto, sans-serif';

export function imagePreserveAspectRatio(fit?: ImageFit): string {
    switch (fit) {
        case 'cover':
            return 'xMidYMid slice';
        case 'fill':
            return 'none';
        default:
            return 'xMidYMid meet';
    }
}

export function textAnchor(align?: TextAlign): 'start' | 'middle' | 'end' {
    switch (align) {
        case 'center':
            return 'middle';
        case 'right':
            return 'end';
        default:
            return 'start';
    }
}

export function clampCornerRadius(size: { width: number; height: number }, radius = 0): number {
    return Math.max(0, Math.min(radius, size.width / 2, size.height / 2));
}

export function getTextBoundingBox(
    text: Pick<Text, 'position' | 'value' | 'fontSize' | 'textAlign' | 'letterSpacing'>
): Box {
    const value = text.value;
    const fontSize = text.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
    const tracking = Math.max(0, value.length - 1) * (text.letterSpacing ?? 0);
    const width = Math.max(0, value.length * fontSize * TEXT_CHAR_WIDTH_RATIO + tracking);
    const height = fontSize;
    const offsetX =
        text.textAlign === 'center' ? -width / 2 : text.textAlign === 'right' ? -width : 0;

    // SVG <text> anchors at the baseline, shifted horizontally by textAnchor.
    const topLeft = {
        x: text.position.x + offsetX,
        y: text.position.y - fontSize * TEXT_ASCENT_RATIO
    };
    const bottomRight = {
        x: topLeft.x + width,
        y: topLeft.y + height
    };

    return {
        topLeft,
        bottomRight,
        width,
        height
    };
}

export function getBoundingBox(shape: ShapeInput): Box {
    switch (shape.type) {
        case 'line':
            return getLineBoundingBox(shape);
        case 'ellipse':
            return getEllipseBoundingBox(shape);
        case 'path':
            return getPathBoundingBox(shape);
        case 'text':
            return getTextBoundingBox(shape);
        case 'rectangle':
        case 'image':
            return getRectBoundingBox(shape);
        case 'instance':
            return rectToBox({
                x: shape.position.x,
                y: shape.position.y,
                width: shape.size?.width ?? 0,
                height: shape.size?.height ?? 0
            });
        default:
            return assertNever(shape);
    }
}

/**
 * Returns the exact bounds measured from the rendered SVG element when available
 * (see getBBox measurement in the Shape component), falling back to the analytic
 * box for shapes that have not been measured yet.
 */
export function getShapeBounds(shape: ShapeInput): Box {
    return shape.bounds ?? getBoundingBox(shape);
}

export function rectToBox(rect: { x: number; y: number; width: number; height: number }): Box {
    return {
        topLeft: { x: rect.x, y: rect.y },
        bottomRight: { x: rect.x + rect.width, y: rect.y + rect.height },
        width: rect.width,
        height: rect.height
    };
}

export function boxesEqual(a: Box, b: Box, epsilon = 0.5): boolean {
    return (
        Math.abs(a.topLeft.x - b.topLeft.x) < epsilon &&
        Math.abs(a.topLeft.y - b.topLeft.y) < epsilon &&
        Math.abs(a.width - b.width) < epsilon &&
        Math.abs(a.height - b.height) < epsilon
    );
}

/**
 * A detached copy of what a shape draws: its type and geometry, plus a text's
 * content or an image's source. Metadata such as ids, names and flags is left out.
 */
export function shapeGeometry(shape: Shape): ShapeInput {
    switch (shape.type) {
        case 'rectangle':
            return {
                type: shape.type,
                position: { ...shape.position },
                size: { ...shape.size },
                cornerRadius: shape.cornerRadius
            };
        case 'image':
            return {
                type: shape.type,
                position: { ...shape.position },
                size: { ...shape.size },
                source: shape.source,
                ...(shape.fit === undefined ? {} : { fit: shape.fit }),
                ...(shape.cornerRadius === undefined ? {} : { cornerRadius: shape.cornerRadius })
            };
        case 'ellipse':
            return {
                type: shape.type,
                position: { ...shape.position },
                size: { ...shape.size }
            };
        case 'line':
            return {
                type: shape.type,
                start: { ...shape.start },
                end: { ...shape.end },
                ...(shape.arrow && { arrow: shape.arrow })
            };
        case 'path':
            return {
                type: shape.type,
                position: { ...shape.position },
                points: mapPathPoints(shape.points, (point) => ({ ...point })),
                ...(shape.closed && { closed: shape.closed })
            };
        case 'text':
            return {
                type: shape.type,
                position: { ...shape.position },
                value: shape.value,
                fontSize: shape.fontSize,
                ...(shape.fontWeight === undefined ? {} : { fontWeight: shape.fontWeight }),
                ...(shape.textAlign === undefined ? {} : { textAlign: shape.textAlign }),
                ...(shape.lineHeight === undefined ? {} : { lineHeight: shape.lineHeight }),
                ...(shape.letterSpacing === undefined
                    ? {}
                    : { letterSpacing: shape.letterSpacing }),
                ...(shape.fontFamily === undefined ? {} : { fontFamily: shape.fontFamily }),
                ...(shape.wrapWidth === undefined ? {} : { wrapWidth: shape.wrapWidth }),
                ...(shape.sizingMode === undefined ? {} : { sizingMode: shape.sizingMode })
            };
        case 'instance':
            return {
                type: shape.type,
                componentId: shape.componentId,
                variantId: shape.variantId,
                prototypeVisible: shape.prototypeVisible,
                ...(shape.prototypeVisibleWhen
                    ? {
                          prototypeVisibleWhen: JSON.parse(
                              JSON.stringify(shape.prototypeVisibleWhen)
                          )
                      }
                    : {}),
                ...(shape.stateBindings ? { stateBindings: { ...shape.stateBindings } } : {}),
                ...(shape.variantMode ? { variantMode: shape.variantMode } : {}),
                ...(shape.modeOverrides ? { modeOverrides: { ...shape.modeOverrides } } : {}),
                position: { ...shape.position },
                ...(shape.size ? { size: { ...shape.size } } : {}),
                overrides: Object.fromEntries(
                    Object.entries(shape.overrides).map(([key, value]) => [
                        key,
                        value && typeof value === 'object' ? { ...value } : value
                    ])
                )
            };
        default:
            return assertNever(shape);
    }
}

/**
 * A stable string describing only what a shape draws. Used to decide when a
 * shape must be re-measured, so toggling unrelated state such as `selected` does
 * not force an expensive getBBox reflow.
 */
/** How a shape is drawn beyond its geometry, as it is copied: only what it sets. */
export function shapeStyle(
    shape: Shape
): Partial<Pick<Shape, 'opacity' | 'fill' | 'stroke' | 'borderWidth' | 'borderStyle'>> {
    return {
        ...(shape.opacity === undefined ? {} : { opacity: shape.opacity }),
        ...(shape.fill === undefined ? {} : { fill: shape.fill }),
        ...(shape.stroke === undefined ? {} : { stroke: shape.stroke }),
        ...(shape.borderWidth === undefined ? {} : { borderWidth: shape.borderWidth }),
        ...(shape.borderStyle === undefined ? {} : { borderStyle: shape.borderStyle })
    };
}

/** Whether `value` is a color as shapes keep them, `#rrggbb`. */
export const isHexColor = (value: string) => /^#[0-9a-f]{6}$/i.test(value);

/** Whether a shape is drawn with an outline that a stroke colors. */
export function isStrokedShape(shape: Pick<Shape, 'type'>): boolean {
    switch (shape.type) {
        case 'rectangle':
        case 'ellipse':
        case 'line':
        case 'path':
            return true;
        case 'image':
        case 'text':
        case 'instance':
            return false;
        default:
            return assertNever(shape.type);
    }
}

/** Whether a shape takes a `fill` color: closed shapes plus text. */
export function isFillableShape(
    shape: Pick<Shape, 'type'> & Partial<Pick<Path, 'closed'>>
): boolean {
    return shape.type === 'text' || isClosedShape(shape);
}
export function isClosedShape(shape: Pick<Shape, 'type'> & Partial<Pick<Path, 'closed'>>): boolean {
    switch (shape.type) {
        case 'rectangle':
        case 'ellipse':
            return true;
        case 'path':
            return Boolean(shape.closed);
        case 'image':
        case 'line':
        case 'text':
        case 'instance':
            return false;
        default:
            return assertNever(shape.type);
    }
}

export function shapeGeometryKey(shape: Shape): string {
    const geometry = shapeGeometry(shape);

    if (geometry.type === 'instance') {
        delete geometry.modeOverrides;
        delete geometry.prototypeVisible;
        delete geometry.prototypeVisibleWhen;
        delete geometry.stateBindings;
    }

    return JSON.stringify(geometry);
}

export function movedEdges(handlerType: ResizeHandlerType) {
    return {
        left:
            handlerType === 'topLeft' ||
            handlerType === 'middleLeft' ||
            handlerType === 'bottomLeft',
        right:
            handlerType === 'topRight' ||
            handlerType === 'middleRight' ||
            handlerType === 'bottomRight',
        top: handlerType === 'topLeft' || handlerType === 'middleTop' || handlerType === 'topRight',
        bottom:
            handlerType === 'bottomLeft' ||
            handlerType === 'middleBottom' ||
            handlerType === 'bottomRight'
    };
}

/**
 * Returns a new box after dragging a resize handle to `pointer`. The edges the
 * handle controls follow the pointer; the opposite edges stay fixed and the box
 * is clamped so it never collapses past `min`.
 */
export function resizeBox(box: Box, handlerType: ResizeHandlerType, pointer: Point, min = 1): Box {
    let left = box.topLeft.x;
    let top = box.topLeft.y;
    let right = box.bottomRight.x;
    let bottom = box.bottomRight.y;

    const {
        left: movesLeft,
        right: movesRight,
        top: movesTop,
        bottom: movesBottom
    } = movedEdges(handlerType);

    if (movesLeft) {
        left = Math.min(pointer.x, right - min);
    }
    if (movesRight) {
        right = Math.max(pointer.x, left + min);
    }
    if (movesTop) {
        top = Math.min(pointer.y, bottom - min);
    }
    if (movesBottom) {
        bottom = Math.max(pointer.y, top + min);
    }

    return {
        topLeft: { x: left, y: top },
        bottomRight: { x: right, y: bottom },
        width: right - left,
        height: bottom - top
    };
}

/** Maps a point from one box's local space into another box (proportional scale). */
export function mapPointBetweenBoxes(point: Point, from: Box, to: Box): Point {
    const fx = from.width > 0 ? (point.x - from.topLeft.x) / from.width : 0;
    const fy = from.height > 0 ? (point.y - from.topLeft.y) / from.height : 0;

    return {
        x: to.topLeft.x + fx * to.width,
        y: to.topLeft.y + fy * to.height
    };
}

export function overlaps(
    source?: Pick<Box, 'topLeft' | 'bottomRight'>,
    target?: Pick<Box, 'topLeft' | 'bottomRight'>
) {
    if (!source || !target) {
        return false;
    }

    if (source.bottomRight.x < target.topLeft.x || source.bottomRight.y < target.topLeft.y) {
        return false;
    }

    if (target.bottomRight.x < source.topLeft.x || target.bottomRight.y < source.topLeft.y) {
        return false;
    }

    return true;
}

export function getPropValue(prop: unknown): string | undefined {
    if (prop === undefined || prop === null) {
        return;
    }

    if (Array.isArray(prop)) {
        return `${prop.length} item(s)`;
    }

    if (typeof prop === 'object') {
        return '[object]';
    }

    if (typeof prop === 'function') {
        return '[function]';
    }

    return prop.toString();
}

export function vector(p1: Point, p2: Point): Vector {
    return {
        x: p2.x - p1.x,
        y: p2.y - p1.y
    };
}

export function dot(u: Point, v: Point): number {
    return u.x * v.x + u.y * v.y;
}

/** Whether a group or component containing `shapeId` matches `predicate`. */
function inContainer(
    document: Document,
    shapeId: string,
    predicate: (container: Group | Component) => boolean
): boolean {
    const matches = (container: Group | Component | undefined) =>
        Boolean(container && predicate(container) && container.shapesIds?.includes(shapeId));

    return (
        Boolean(document.groupsIds?.some((id) => matches(document.groups?.[id]))) ||
        Boolean(document.componentsIds?.some((id) => matches(document.components?.[id])))
    );
}

/**
 * A shape is immutable when it is locked itself, when the document is locked, or
 * when it belongs to any locked group, layer, or component.
 */
export function isShapeLocked(
    document: Document | undefined,
    shapeId: string,
    states?: ContainerStates
): boolean {
    return (
        Boolean(document?.shapes?.[shapeId]?.locked) ||
        isShapeLockedExternally(document, shapeId, states)
    );
}

/**
 * Whether a shape is locked by its document or by a group, layer, or component
 * containing it, rather than by its own flag, so unlocking the shape itself would not help.
 */
export function isShapeLockedExternally(
    document: Document | undefined,
    shapeId: string,
    states = document && containerStatesOf(document)
): boolean {
    const shape = document?.shapes?.[shapeId];

    if (!document || !shape) {
        return false;
    }

    const layerLocked = Boolean(shape.layerId && document.layers?.[shape.layerId]?.locked);

    return (
        document.locked ||
        layerLocked ||
        frameState(document, shape.parentFrameId)?.lockedBy !== undefined ||
        (states?.locked.has(shapeId) ??
            inContainer(document, shapeId, (container) => container.locked))
    );
}

/**
 * A shape is visible only when it is visible itself and no group, layer, or component
 * containing it is hidden. When a layer is isolated in this tab, shapes on that layer
 * stay visible even if the layer is hidden, while shapes on other layers are hidden.
 */
export function isShapeVisible(
    document: Document | undefined,
    shapeId: string,
    states = document && containerStatesOf(document)
): boolean {
    const shape = document?.shapes?.[shapeId];

    if (!document || !shape?.visible) {
        return false;
    }

    if (document.editingComponentId) {
        return Boolean(
            document.components[document.editingComponentId]?.shapesIds.includes(shapeId)
        );
    }

    if (document.sourceOnlyShapesIds.has(shapeId)) {
        return false;
    }

    if (frameState(document, shape.parentFrameId)?.hiddenBy !== undefined) {
        return false;
    }

    const isolatedLayerId =
        document.isolatedLayerId && document.layers?.[document.isolatedLayerId]
            ? document.isolatedLayerId
            : null;
    const shapeLayer = shape.layerId ? document.layers?.[shape.layerId] : undefined;

    if (shapeLayer) {
        if (isolatedLayerId !== null) {
            if (shapeLayer.id !== isolatedLayerId) {
                return false;
            }
        } else if (!shapeLayer.visible) {
            return false;
        }
    }

    if (states) {
        return !states.hidden.has(shapeId);
    }

    return !inContainer(document, shapeId, (container) => !container.visible);
}

/** Effective opacity of `shape`, combining its own opacity with its layer's opacity when set. */
export function effectiveShapeOpacity(
    document: Pick<Document, 'layers'>,
    shape: Pick<Shape, 'opacity' | 'layerId'>
): number | undefined {
    const layerOpacity = shape.layerId ? document.layers?.[shape.layerId]?.opacity : undefined;

    if (shape.opacity === undefined && layerOpacity === undefined) {
        return undefined;
    }

    return (shape.opacity ?? 1) * (layerOpacity ?? 1);
}

/** Geometric center of a box. */
export function boxCenter(box: Box): Point {
    return {
        x: box.topLeft.x + box.width / 2,
        y: box.topLeft.y + box.height / 2
    };
}

/** Rotates `point` around `center` by `angle` degrees (clockwise in SVG's y-down space). */
export function rotatePoint(point: Point, center: Point, angle: number): Point {
    const radians = (angle * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const dx = point.x - center.x;
    const dy = point.y - center.y;

    return {
        x: center.x + dx * cos - dy * sin,
        y: center.y + dx * sin + dy * cos
    };
}

/** Angle in degrees of the vector from `center` to `point`, measured from the +x axis. */
export function angleBetween(center: Point, point: Point): number {
    return (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI;
}
