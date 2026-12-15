import { DEFAULT_BORDER_WIDTH } from 'src/app/border';
import { applyInstanceOverrides } from 'src/app/componentProps';
import { instanceBox, instanceComponent, instanceSource } from 'src/app/componentSource';
import { instanceModes } from 'src/app/inheritedModes';
import { arrowHeadPoints } from 'src/app/lineGeometry';
import { themeColors } from 'src/app/themeColors';
import type {
    BorderStyle,
    Document,
    Frame,
    ImageFit,
    Path,
    Shape,
    VariableContext
} from 'src/app/types';
import {
    assertNever,
    boxCenter,
    clampCornerRadius,
    DEFAULT_TEXT_FONT_FAMILY,
    DEFAULT_TEXT_FONT_SIZE,
    effectiveShapeOpacity,
    getShapeBounds
} from 'src/app/utils';

export interface ImageDrawSource {
    naturalWidth: number;
    naturalHeight: number;
    complete: boolean;
}

export interface RenderOptions {
    /** Default stroke color when a shape has no explicit `stroke`. */
    defaultStroke: string;
    /** Default text color when a text shape has no explicit `fill`. */
    defaultTextColor: string;
    /** Optional image lookup returning a loaded `CanvasImageSource` + natural dimensions. */
    resolveImage?: (source: string) => (CanvasImageSource & ImageDrawSource) | undefined;
    /** Active variable mode context. */
    context?: VariableContext;
    /** Already-themed flag (avoids double-theming nested instances). */
    themed?: boolean;
    /** Cycle guard for nested component instances. */
    ancestors?: ReadonlySet<string>;
}

/** Traces a rectangle (rounded when `radius > 0`) on `ctx`. */
export function traceRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    radius = 0
): void {
    const r = clampCornerRadius({ width, height }, radius);
    ctx.beginPath();
    if (r <= 0) {
        ctx.rect(x, y, width, height);
        return;
    }
    if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(x, y, width, height, r);
        return;
    }
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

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

/**
 * Computes source and destination rectangles for `ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh)`
 * matching SVG `preserveAspectRatio` for `contain`, `cover`, and `fill`.
 */
export function computeImageDrawRects(
    imageWidth: number,
    imageHeight: number,
    destX: number,
    destY: number,
    destW: number,
    destH: number,
    fit: ImageFit = 'contain'
): {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
    dx: number;
    dy: number;
    dw: number;
    dh: number;
} {
    if (fit === 'fill' || imageWidth <= 0 || imageHeight <= 0 || destW <= 0 || destH <= 0) {
        return {
            sx: 0,
            sy: 0,
            sw: imageWidth,
            sh: imageHeight,
            dx: destX,
            dy: destY,
            dw: destW,
            dh: destH
        };
    }

    const imageRatio = imageWidth / imageHeight;
    const destRatio = destW / destH;

    if (fit === 'cover') {
        if (imageRatio > destRatio) {
            const sw = imageHeight * destRatio;
            return {
                sx: (imageWidth - sw) / 2,
                sy: 0,
                sw,
                sh: imageHeight,
                dx: destX,
                dy: destY,
                dw: destW,
                dh: destH
            };
        }
        const sh = imageWidth / destRatio;
        return {
            sx: 0,
            sy: (imageHeight - sh) / 2,
            sw: imageWidth,
            sh,
            dx: destX,
            dy: destY,
            dw: destW,
            dh: destH
        };
    }

    // 'contain': letterbox centered inside destination bounds.
    if (imageRatio > destRatio) {
        const dh = destW / imageRatio;
        return {
            sx: 0,
            sy: 0,
            sw: imageWidth,
            sh: imageHeight,
            dx: destX,
            dy: destY + (destH - dh) / 2,
            dw: destW,
            dh
        };
    }
    const dw = destH * imageRatio;
    return {
        sx: 0,
        sy: 0,
        sw: imageWidth,
        sh: imageHeight,
        dx: destX + (destW - dw) / 2,
        dy: destY,
        dw,
        dh: destH
    };
}

/** Draws a styled Frame's background `fill`, `stroke`, `borderWidth`, and `cornerRadius`. */
export function renderFrameBackground(
    ctx: CanvasRenderingContext2D,
    frame: Pick<Frame, 'position' | 'size'>,
    styleFrame: Pick<Frame, 'fill' | 'stroke' | 'borderWidth' | 'cornerRadius'>
): void {
    if (styleFrame.fill === undefined && styleFrame.stroke === undefined) {
        return;
    }

    ctx.save();
    traceRoundedRect(
        ctx,
        frame.position.x,
        frame.position.y,
        frame.size.width,
        frame.size.height,
        styleFrame.cornerRadius
    );
    if (styleFrame.fill !== undefined) {
        ctx.fillStyle = styleFrame.fill;
        ctx.fill();
    }
    if (styleFrame.stroke !== undefined) {
        const borderWidth = styleFrame.borderWidth ?? 1;
        if (borderWidth > 0) {
            ctx.strokeStyle = styleFrame.stroke;
            ctx.lineWidth = borderWidth;
            ctx.stroke();
        }
    }
    ctx.restore();
}

function tracePath(ctx: CanvasRenderingContext2D, shape: Path): void {
    const { points, closed } = shape;
    if (points.length === 0) {
        return;
    }
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);

    for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const curr = points[i];
        if (prev.out || curr.in) {
            const c1 = prev.out ?? prev;
            const c2 = curr.in ?? curr;
            ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, curr.x, curr.y);
        } else {
            ctx.lineTo(curr.x, curr.y);
        }
    }

    if (closed && points.length > 1) {
        const last = points[points.length - 1];
        const first = points[0];
        if (last.out || first.in) {
            const c1 = last.out ?? last;
            const c2 = first.in ?? first;
            ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, first.x, first.y);
        }
        ctx.closePath();
    }
}

function drawTextWithTracking(
    ctx: CanvasRenderingContext2D,
    line: string,
    x: number,
    y: number,
    align: CanvasTextAlign,
    letterSpacing: number
): void {
    if (!letterSpacing || line.length <= 1) {
        ctx.textAlign = align;
        ctx.fillText(line, x, y);
        return;
    }

    const baseWidth = ctx.measureText(line).width;
    const totalWidth = baseWidth + (line.length - 1) * letterSpacing;
    let cursorX = align === 'center' ? x - totalWidth / 2 : align === 'right' ? x - totalWidth : x;

    ctx.textAlign = 'left';
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        ctx.fillText(ch, cursorX, y);
        cursorX += ctx.measureText(ch).width + letterSpacing;
    }
}

function paintFillAndStroke(
    ctx: CanvasRenderingContext2D,
    shape: Shape,
    defaultStroke: string,
    fillable: boolean
): void {
    if (fillable && shape.fill !== undefined) {
        ctx.fillStyle = shape.fill;
        ctx.fill();
    }
    const borderWidth = shape.borderWidth ?? DEFAULT_BORDER_WIDTH;
    if (borderWidth > 0) {
        ctx.strokeStyle = shape.stroke ?? defaultStroke;
        ctx.lineWidth = borderWidth;
        const dash = borderDashArray(shape.borderStyle, borderWidth);
        if (typeof ctx.setLineDash === 'function') {
            ctx.setLineDash(dash);
        }
        ctx.stroke();
    }
}

/** Draws a single `shape` onto `ctx` in canvas world coordinates. */
export function renderShape(
    ctx: CanvasRenderingContext2D,
    document: Document,
    shape: Shape,
    options: RenderOptions
): void {
    const context = options.context ?? {};
    const painted = options.themed ? shape : themeColors(shape, document, context);
    const opacity = effectiveShapeOpacity(document, painted);

    ctx.save();

    if (opacity !== undefined && opacity < 1) {
        ctx.globalAlpha *= opacity;
    }

    if (painted.rotation) {
        const bounds =
            painted.type === 'instance' && !painted.bounds
                ? (() => {
                      const source = instanceSource(document, painted, options.ancestors);
                      return source ? instanceBox(painted, source) : getShapeBounds(painted);
                  })()
                : getShapeBounds(painted);
        const center = boxCenter(bounds);
        ctx.translate(center.x, center.y);
        ctx.rotate((painted.rotation * Math.PI) / 180);
        ctx.translate(-center.x, -center.y);
    }

    switch (painted.type) {
        case 'rectangle':
            traceRoundedRect(
                ctx,
                painted.position.x,
                painted.position.y,
                painted.size.width,
                painted.size.height,
                painted.cornerRadius
            );
            paintFillAndStroke(ctx, painted, options.defaultStroke, true);
            break;

        case 'ellipse': {
            const rx = painted.size.width / 2;
            const ry = painted.size.height / 2;
            ctx.beginPath();
            ctx.ellipse(
                painted.position.x + rx,
                painted.position.y + ry,
                Math.max(0, rx),
                Math.max(0, ry),
                0,
                0,
                Math.PI * 2
            );
            paintFillAndStroke(ctx, painted, options.defaultStroke, true);
            break;
        }

        case 'line': {
            ctx.beginPath();
            ctx.moveTo(painted.start.x, painted.start.y);
            ctx.lineTo(painted.end.x, painted.end.y);
            paintFillAndStroke(ctx, painted, options.defaultStroke, false);

            if (painted.arrow) {
                const head = arrowHeadPoints(painted.start, painted.end);
                if (head.length > 0) {
                    ctx.beginPath();
                    ctx.moveTo(head[0].x, head[0].y);
                    for (let i = 1; i < head.length; i++) {
                        ctx.lineTo(head[i].x, head[i].y);
                    }
                    paintFillAndStroke(ctx, painted, options.defaultStroke, false);
                }
            }
            break;
        }

        case 'path':
            if (painted.position.x || painted.position.y) {
                ctx.translate(painted.position.x, painted.position.y);
            }
            tracePath(ctx, painted);
            paintFillAndStroke(ctx, painted, options.defaultStroke, Boolean(painted.closed));
            break;

        case 'text': {
            const fontSize = painted.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
            const fontWeight = painted.fontWeight ?? 400;
            const fontFamily = painted.fontFamily ?? DEFAULT_TEXT_FONT_FAMILY;
            const align: CanvasTextAlign = painted.textAlign ?? 'left';
            const letterSpacing = painted.letterSpacing ?? 0;

            ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
            ctx.fillStyle = painted.fill ?? options.defaultTextColor;
            ctx.textBaseline = 'alphabetic';

            const lines = painted.textLayout?.lines ?? painted.value.split(/\r?\n/);
            const lineHeight =
                painted.textLayout?.lineHeight ?? fontSize * (painted.lineHeight ?? 1.2);

            for (let i = 0; i < lines.length; i++) {
                drawTextWithTracking(
                    ctx,
                    lines[i].trimEnd(),
                    painted.position.x,
                    painted.position.y + i * lineHeight,
                    align,
                    letterSpacing
                );
            }
            break;
        }

        case 'image': {
            const img = options.resolveImage?.(painted.source);
            const radius = painted.cornerRadius
                ? clampCornerRadius(painted.size, painted.cornerRadius)
                : 0;

            if (radius > 0) {
                traceRoundedRect(
                    ctx,
                    painted.position.x,
                    painted.position.y,
                    painted.size.width,
                    painted.size.height,
                    radius
                );
                ctx.clip();
            }

            if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
                const { sx, sy, sw, sh, dx, dy, dw, dh } = computeImageDrawRects(
                    img.naturalWidth,
                    img.naturalHeight,
                    painted.position.x,
                    painted.position.y,
                    painted.size.width,
                    painted.size.height,
                    painted.fit
                );
                ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
            } else {
                traceRoundedRect(
                    ctx,
                    painted.position.x,
                    painted.position.y,
                    painted.size.width,
                    painted.size.height,
                    radius
                );
                ctx.strokeStyle = options.defaultStroke;
                ctx.lineWidth = 1;
                ctx.stroke();
            }
            break;
        }

        case 'instance': {
            const source = instanceSource(document, painted, options.ancestors);
            if (!source) {
                break;
            }
            const component = instanceComponent(document, painted);
            const nextAncestors = new Set(options.ancestors ?? []).add(
                component?.id ?? painted.componentId
            );
            const instanceContext = instanceModes(document, context, painted);
            const box = instanceBox(painted, source);
            const sx = source.box.width > 0 ? box.width / source.box.width : 1;
            const sy = source.box.height > 0 ? box.height / source.box.height : 1;

            ctx.translate(
                painted.position.x - source.box.topLeft.x * sx,
                painted.position.y - source.box.topLeft.y * sy
            );
            if (sx !== 1 || sy !== 1) {
                ctx.scale(sx, sy);
            }

            for (const member of source.shapes) {
                const memberPainted = themeColors(member, document, instanceContext);
                const resolved =
                    component && !painted.projectedSource
                        ? applyInstanceOverrides(
                              memberPainted,
                              painted,
                              component,
                              document,
                              instanceContext
                          )
                        : memberPainted;
                if (!resolved.visible) {
                    continue;
                }
                renderShape(ctx, document, resolved, {
                    ...options,
                    context: instanceContext,
                    themed: true,
                    ancestors: nextAncestors
                });
            }
            break;
        }

        default:
            assertNever(painted);
    }

    ctx.restore();
}
