import { containerStatesOf } from 'src/app/containerState';
import { renderedFrame, renderedShape } from 'src/app/frameLayout';
import { frameVisibility } from 'src/app/frameState';
import { viewLayoutRoot } from 'src/app/screenLayouts';
import { isScreenSourceShape, screenOwners } from 'src/app/screenViews';
import { projectScreenViews } from 'src/app/screenProjection';
import { resolveModes } from 'src/app/inheritedModes';
import { documentSpatialIndex } from 'src/app/spatialIndex';
import type { Box, Document, Frame, Shape, VariableContext } from 'src/app/types';
import { isShapeVisible, overlaps, rectToBox } from 'src/app/utils';
import {
    renderFrameBackground,
    renderShape,
    traceRoundedRect,
    type ImageDrawSource
} from './renderShape';

export interface CanvasRendererOptions {
    getDocument: () => Document;
    /** Projections at the local origin, cached by the editor. */
    getViews?: () => Document['screenViewGeometry'];
    getContext?: () => VariableContext;
    resolveImage?: (source: string) => (CanvasImageSource & ImageDrawSource) | undefined;
    defaultStroke?: string;
    defaultTextColor?: string;
    getThemeColors?: () => { defaultStroke: string; defaultTextColor: string };
    /** Extra world-space padding around the viewport when culling (in canvas units). */
    cullPadding?: number;
}

/**
 * Imperative high-DPI Canvas 2D renderer with R-tree viewport culling and
 * `requestAnimationFrame` dirty-flag coalescing.
 */
export class CanvasRenderer {
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D | null;
    private options: CanvasRendererOptions;
    private rafId: number | null = null;
    private disposed = false;
    private resizeObserver: ResizeObserver | null = null;
    private cssWidth = 0;
    private cssHeight = 0;
    private dpr = 1;
    /** Number of shapes drawn in the most recent frame (useful for telemetry & tests). */
    lastDrawnCount = 0;

    constructor(canvas: HTMLCanvasElement, options: CanvasRendererOptions) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.options = options;

        this.syncSize();

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                this.syncSize();
                this.scheduleRender();
            });
            this.resizeObserver.observe(canvas);
        }
    }

    /** Updates backing store dimensions to match CSS size × devicePixelRatio. */
    syncSize(): void {
        const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const width =
            this.canvas.clientWidth > 0
                ? this.canvas.clientWidth
                : this.cssWidth || this.canvas.width / dpr;
        const height =
            this.canvas.clientHeight > 0
                ? this.canvas.clientHeight
                : this.cssHeight || this.canvas.height / dpr;

        this.dpr = dpr;
        this.cssWidth = width;
        this.cssHeight = height;

        const targetW = Math.max(1, Math.round(width * dpr));
        const targetH = Math.max(1, Math.round(height * dpr));

        if (this.canvas.width !== targetW) {
            this.canvas.width = targetW;
        }
        if (this.canvas.height !== targetH) {
            this.canvas.height = targetH;
        }
    }

    /** Coalesces multiple mutations into a single repaint on the next animation frame. */
    scheduleRender(): void {
        if (this.disposed || this.rafId !== null) {
            return;
        }
        this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            if (!this.disposed) {
                this.renderNow();
            }
        });
    }

    /** Computes the world-space viewport box currently visible on the canvas. */
    viewportBox(document: Document): Box {
        const { position, scale } = document.camera;
        const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
        const left = -position.x / safeScale;
        const top = -position.y / safeScale;
        const width = this.cssWidth / safeScale;
        const height = this.cssHeight / safeScale;

        return {
            topLeft: { x: left, y: top },
            bottomRight: { x: left + width, y: top + height },
            width,
            height
        };
    }

    /** Synchronously paints the visible viewport. */
    renderNow(): void {
        const ctx = this.ctx;
        if (!ctx || this.disposed) {
            return;
        }

        const document = this.options.getDocument();
        const { position, scale } = document.camera;
        const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
        const dpr = this.dpr;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        // Apply DPR + camera transform in a single matrix call.
        ctx.setTransform(
            safeScale * dpr,
            0,
            0,
            safeScale * dpr,
            position.x * dpr,
            position.y * dpr
        );

        const viewport = this.viewportBox(document);
        const visibleFrame = frameVisibility(document);

        // 1. Paint visible styled Frame backgrounds under shapes (culled to viewport).
        const cullPadding = this.options.cullPadding ?? 16 / safeScale;
        const paddedViewport = {
            topLeft: { x: viewport.topLeft.x - cullPadding, y: viewport.topLeft.y - cullPadding },
            bottomRight: {
                x: viewport.bottomRight.x + cullPadding,
                y: viewport.bottomRight.y + cullPadding
            }
        };

        const owners = screenOwners(document.frames);
        const visibleFrames: Frame[] = [];
        for (const frameId of document.framesIds) {
            if (owners.get(frameId) || !visibleFrame(frameId)) {
                continue;
            }
            const frame = renderedFrame(document, frameId);
            if (!frame) continue;
            if (
                !overlaps(
                    paddedViewport,
                    rectToBox({
                        x: frame.position.x,
                        y: frame.position.y,
                        width: frame.size.width,
                        height: frame.size.height
                    })
                )
            ) {
                continue;
            }
            visibleFrames.push(frame);
        }

        // Paint parent frames before their nested children so child backgrounds are never covered.
        visibleFrames.sort(
            (a, b) => this.frameDepth(document, a.id) - this.frameDepth(document, b.id)
        );

        for (const frame of visibleFrames) {
            const styleFrame =
                frame.kind === 'view' ? (viewLayoutRoot(document, frame) ?? frame) : frame;
            const clipFrames = this.clippingAncestors(document, frame.parentFrameId);
            if (clipFrames.length > 0) {
                ctx.save();
                for (const clipFrame of clipFrames) {
                    traceRoundedRect(
                        ctx,
                        clipFrame.position.x,
                        clipFrame.position.y,
                        clipFrame.size.width,
                        clipFrame.size.height,
                        clipFrame.cornerRadius
                    );
                    ctx.clip();
                }
                renderFrameBackground(ctx, frame, styleFrame);
                ctx.restore();
            } else {
                renderFrameBackground(ctx, frame, styleFrame);
            }
        }

        // 2. Query R-tree spatial index for viewport-culled shapes in drawing order.
        const index = documentSpatialIndex(document);
        const candidateIds = index.queryRect(viewport, cullPadding);
        const states = containerStatesOf(document);
        const simulation = this.options.getContext?.();
        const theme = this.options.getThemeColors?.();
        const renderOptions = {
            defaultStroke: theme?.defaultStroke ?? this.options.defaultStroke ?? '#111827',
            defaultTextColor: theme?.defaultTextColor ?? this.options.defaultTextColor ?? '#111827',
            resolveImage: this.options.resolveImage
        };

        let drawn = 0;

        const paint = (shape: Shape, viewId?: string) => {
            const context =
                shape.bindings || shape.type === 'instance'
                    ? resolveModes(document, {
                          simulation,
                          viewId,
                          frameId: shape.parentFrameId,
                          instances: shape.type === 'instance' ? [shape] : []
                      }).modes
                    : undefined;
            renderShape(ctx, document, shape, { ...renderOptions, context });
            drawn += 1;
        };

        // Views use local geometry. Translate once per placement, never mutate source shapes.
        if (visibleFrames.some((frame) => frame.kind === 'view')) {
            const views =
                this.options.getViews?.() ??
                projectScreenViews(document, simulation, { x: 0, y: 0 });
            const visibleIds = new Set(visibleFrames.map((frame) => frame.id));
            for (const { view, projection } of views) {
                if (!projection || !visibleIds.has(view.id)) {
                    continue;
                }

                const { position } = document.frames[view.id];
                ctx.save();
                ctx.translate(position.x, position.y);
                for (const frame of projection.frames) {
                    renderFrameBackground(ctx, frame, frame);
                }
                for (const shape of projection.shapes) {
                    paint(shape, view.id);
                }
                ctx.restore();
            }
        }

        for (const id of candidateIds) {
            if (isScreenSourceShape(document, owners, id)) {
                continue;
            }
            if (!isShapeVisible(document, id, states)) continue;
            const shape = renderedShape(document, id) ?? document.shapes[id];
            if (!shape) continue;

            const clipFrames = this.clippingAncestors(document, shape.parentFrameId);
            if (clipFrames.length > 0) {
                ctx.save();
                for (const clipFrame of clipFrames) {
                    traceRoundedRect(
                        ctx,
                        clipFrame.position.x,
                        clipFrame.position.y,
                        clipFrame.size.width,
                        clipFrame.size.height,
                        clipFrame.cornerRadius
                    );
                    ctx.clip();
                }
                paint(shape);
                ctx.restore();
            } else {
                paint(shape);
            }
        }

        this.lastDrawnCount = drawn;
    }

    private frameDepth(document: Document, frameId: string): number {
        let depth = 0;
        let current = document.frames[frameId]?.parentFrameId;
        const visited = new Set<string>([frameId]);

        while (current && !visited.has(current)) {
            visited.add(current);
            depth += 1;
            current = document.frames[current]?.parentFrameId;
        }

        return depth;
    }

    private clippingAncestors(document: Document, frameId: string | undefined): Frame[] {
        const result: Frame[] = [];
        let current = frameId;
        const visited = new Set<string>();

        while (current && !visited.has(current)) {
            visited.add(current);
            const frame = renderedFrame(document, current);
            if (!frame) break;
            if (frame.clipContent) {
                result.push(frame);
            }
            current = frame.parentFrameId;
        }

        return result;
    }

    dispose(): void {
        this.disposed = true;
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
        this.resizeObserver?.disconnect();
        this.resizeObserver = null;
    }
}
