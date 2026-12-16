import { containerStatesOf } from 'src/app/containerState';
import { renderedFrame, renderedShape } from 'src/app/frameLayout';
import { frameVisibility } from 'src/app/frameState';
import { resolveModes } from 'src/app/inheritedModes';
import { viewLayoutRoot } from 'src/app/screenLayouts';
import { projectScreenViews } from 'src/app/screenProjection';
import { isScreenSourceShape, screenOwners } from 'src/app/screenViews';
import { documentSpatialIndex } from 'src/app/spatialIndex';
import type { Box, Document, Frame, Shape, VariableContext } from 'src/app/types';
import { isShapeVisible, overlaps, rectToBox } from 'src/app/utils';
import {
    DEFAULT_CANVAS_COLOR,
    renderFrameBackground,
    renderShape,
    traceRoundedRect,
    type RenderOptions
} from './renderShape';

const DEFAULT_CULL_PADDING_PX = 16;

function safeCameraScale(scale: number): number {
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

function computeFrameDepth(document: Document, frameId: string): number {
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

/** Returns a new array of `frames` ordered parents-before-children. */
function sortByFrameDepth(frames: Frame[], document: Document): Frame[] {
    const depths = new Map<string, number>();
    for (const frame of frames) {
        depths.set(frame.id, computeFrameDepth(document, frame.id));
    }

    return [...frames].sort((a, b) => (depths.get(a.id) ?? 0) - (depths.get(b.id) ?? 0));
}

export interface CanvasRendererOptions {
    getDocument: () => Document;
    /** In the hybrid editor, SVG owns frame backgrounds and placed Screen views. */
    shapesOnly?: boolean;
    editingShapeId?: () => string | undefined;
    /** Projections at the local origin, cached by the editor. */
    getViews?: () => Document['screenViewGeometry'];
    getContext?: () => VariableContext;
    resolveImage?: RenderOptions['resolveImage'];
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
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D | null;
    private readonly options: CanvasRendererOptions;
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
        const safeScale = safeCameraScale(scale);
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
        const safeScale = safeCameraScale(scale);
        const dpr = this.dpr;

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.setTransform(
            safeScale * dpr,
            0,
            0,
            safeScale * dpr,
            position.x * dpr,
            position.y * dpr
        );

        const viewport = this.viewportBox(document);
        const cullPadding = this.options.cullPadding ?? DEFAULT_CULL_PADDING_PX / safeScale;
        const owners = screenOwners(document.frames);

        const simulation = this.options.getContext?.();
        const theme = this.options.getThemeColors?.();
        const renderOptions = {
            defaultStroke:
                theme?.defaultStroke ?? this.options.defaultStroke ?? DEFAULT_CANVAS_COLOR,
            defaultTextColor:
                theme?.defaultTextColor ?? this.options.defaultTextColor ?? DEFAULT_CANVAS_COLOR,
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

        if (!this.options.shapesOnly) {
            const visibleFrames = this.collectVisibleFrames(
                document,
                owners,
                viewport,
                cullPadding
            );
            this.paintFrameBackgrounds(ctx, document, visibleFrames);
            this.paintScreenViews(ctx, document, visibleFrames, simulation, paint);
        }

        this.paintCanvasShapes(ctx, document, owners, viewport, cullPadding, paint);

        this.lastDrawnCount = drawn;
    }

    private collectVisibleFrames(
        document: Document,
        owners: Map<string, string | undefined>,
        viewport: Box,
        cullPadding: number
    ): Frame[] {
        const visibleFrame = frameVisibility(document);
        const paddedViewport = {
            topLeft: { x: viewport.topLeft.x - cullPadding, y: viewport.topLeft.y - cullPadding },
            bottomRight: {
                x: viewport.bottomRight.x + cullPadding,
                y: viewport.bottomRight.y + cullPadding
            }
        };

        const visible: Frame[] = [];
        for (const frameId of document.framesIds) {
            if (owners.get(frameId) || !visibleFrame(frameId)) {
                continue;
            }
            const frame = renderedFrame(document, frameId);
            if (!frame) {
                continue;
            }

            const box = rectToBox({
                x: frame.position.x,
                y: frame.position.y,
                width: frame.size.width,
                height: frame.size.height
            });
            if (overlaps(paddedViewport, box)) {
                visible.push(frame);
            }
        }

        return sortByFrameDepth(visible, document);
    }

    private paintFrameBackgrounds(
        ctx: CanvasRenderingContext2D,
        document: Document,
        visibleFrames: Frame[]
    ): void {
        const canvasFrame = (id: string) => renderedFrame(document, id);
        for (const frame of visibleFrames) {
            const styleFrame =
                frame.kind === 'view' ? (viewLayoutRoot(document, frame) ?? frame) : frame;
            withClipping(ctx, frame.parentFrameId, canvasFrame, () => {
                renderFrameBackground(ctx, frame, styleFrame);
            });
        }
    }

    private paintScreenViews(
        ctx: CanvasRenderingContext2D,
        document: Document,
        visibleFrames: Frame[],
        simulation: VariableContext | undefined,
        paint: (shape: Shape, viewId?: string) => void
    ): void {
        const placements = new Map<string, Frame>();
        for (const frame of visibleFrames) {
            if (frame.kind === 'view') {
                placements.set(frame.id, frame);
            }
        }

        if (!placements.size) {
            return;
        }

        // Views use local geometry. Translate once per placement, never mutate source shapes.
        const views =
            this.options.getViews?.() ?? projectScreenViews(document, simulation, { x: 0, y: 0 });
        for (const { view, projection } of views) {
            const placed = placements.get(view.id);
            if (!projection || !placed) {
                continue;
            }

            ctx.save();
            ctx.translate(placed.position.x, placed.position.y);
            const local = new Map(projection.frames.map((frame) => [frame.id, frame]));
            local.set(projection.screen.id, projection.screen);
            const localFrame = (id: string) => local.get(id);

            for (const frame of sortByFrameDepth(projection.frames, document)) {
                if (frame.fill === undefined && frame.stroke === undefined) {
                    continue;
                }
                withClipping(ctx, frame.parentFrameId, localFrame, () => {
                    renderFrameBackground(ctx, frame, frame);
                });
            }
            for (const shape of projection.shapes) {
                withClipping(ctx, shape.parentFrameId, localFrame, () => paint(shape, view.id));
            }
            ctx.restore();
        }
    }

    private paintCanvasShapes(
        ctx: CanvasRenderingContext2D,
        document: Document,
        owners: Map<string, string | undefined>,
        viewport: Box,
        cullPadding: number,
        paint: (shape: Shape) => void
    ): void {
        const index = documentSpatialIndex(document);
        const candidateIds = index.queryRect(viewport, cullPadding);
        const states = containerStatesOf(document);
        const canvasFrame = (id: string) => renderedFrame(document, id);

        const editingId = this.options.editingShapeId?.();

        for (const id of candidateIds) {
            if (
                id === editingId ||
                isScreenSourceShape(document, owners, id) ||
                !isShapeVisible(document, id, states)
            ) {
                continue;
            }

            const shape = renderedShape(document, id) ?? document.shapes[id];
            if (!shape) {
                continue;
            }

            withClipping(ctx, shape.parentFrameId, canvasFrame, () => paint(shape));
        }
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

function withClipping(
    ctx: CanvasRenderingContext2D,
    parentId: string | undefined,
    frameAt: (id: string) => Frame | undefined,
    paint: () => void
) {
    if (!parentId) {
        paint();

        return;
    }

    const visited = new Set<string>();
    const clips: Frame[] = [];
    for (
        let frame = frameAt(parentId);
        frame && !visited.has(frame.id);
        frame = frame.parentFrameId ? frameAt(frame.parentFrameId) : undefined
    ) {
        visited.add(frame.id);
        if (frame.clipContent) {
            clips.push(frame);
        }
    }

    if (!clips.length) {
        paint();

        return;
    }

    ctx.save();
    for (const { position, size, cornerRadius } of clips) {
        traceRoundedRect(ctx, position.x, position.y, size.width, size.height, cornerRadius);
        ctx.clip();
    }
    paint();
    ctx.restore();
}
