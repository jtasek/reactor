import { containerStatesOf } from 'src/app/containerState';
import { renderedFrame, renderedShape } from 'src/app/frameLayout';
import { frameVisibility } from 'src/app/frameState';
import { resolveModes } from 'src/app/inheritedModes';
import { viewLayoutRoot } from 'src/app/screenLayouts';
import { projectScreenViews } from 'src/app/screenProjection';
import { isScreenSourceShape, screenOwners } from 'src/app/screenViews';
import { documentSpatialIndex, type SpatialIndex } from 'src/app/spatialIndex';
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

interface PanSnapshot {
    docId: string;
    width: number;
    height: number;
    dpr: number;
    x: number;
    y: number;
    scale: number;
    sceneVersion: number;
    themeKey: string;
    editingId?: string;
}

interface PixelStrip {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Computes the 1 or 2 non-overlapping backing-pixel strips exposed by a camera pan `(dx, dy)`. */
function exposedPanStrips(width: number, height: number, dx: number, dy: number): PixelStrip[] {
    const strips: PixelStrip[] = [];
    if (dx !== 0) {
        strips.push({ x: dx > 0 ? 0 : width + dx, y: 0, width: Math.abs(dx), height });
    }

    if (dy !== 0) {
        strips.push({
            x: Math.max(dx, 0),
            y: dy > 0 ? 0 : height + dy,
            width: width - Math.abs(dx),
            height: Math.abs(dy)
        });
    }

    return strips;
}

export type CanvasRenderMode = 'full' | 'static-cache' | 'pan-blit' | 'cached';

export interface CanvasRendererOptions {
    getDocument: () => Document;
    /** In the hybrid editor, SVG owns frame backgrounds and placed Screen views. */
    shapesOnly?: boolean;
    editingShapeId?: () => string | undefined;
    /** Shape IDs actively being dragged/resized/rotated; cached background skips them. */
    getActiveShapeIds?: () => ReadonlySet<string>;
    /** Optional offscreen canvas factory (defaults to `document.createElement('canvas')`). */
    createOffscreenCanvas?: () => HTMLCanvasElement | null;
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
 * Imperative high-DPI Canvas 2D renderer with R-tree viewport culling,
 * offscreen static-layer caching during active edits, incremental pan blitting,
 * and `requestAnimationFrame` dirty-flag coalescing.
 */
export class CanvasRenderer {
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D | null;
    private readonly options: CanvasRendererOptions;
    private bufferCanvas: HTMLCanvasElement | null = null;
    private bufferCtx: CanvasRenderingContext2D | null = null;
    private rafId: number | null = null;
    private disposed = false;
    private resizeObserver: ResizeObserver | null = null;
    private cssWidth = 0;
    private cssHeight = 0;
    private dpr = 1;
    private sceneVersion = 0;
    private staticLayer: { key: string; index: SpatialIndex } | null = null;
    private panState: PanSnapshot | null = null;
    /** Number of shapes drawn in the most recent frame (useful for telemetry & tests). */
    lastDrawnCount = 0;
    /** Rendering strategy used by the most recent frame (useful for telemetry & tests). */
    lastRenderMode: CanvasRenderMode = 'full';

    constructor(canvas: HTMLCanvasElement, options: CanvasRendererOptions) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.options = options;

        this.syncSize();

        if (typeof ResizeObserver !== 'undefined') {
            this.resizeObserver = new ResizeObserver(() => {
                this.syncSize();
                this.invalidateStatic();
                this.scheduleRender();
            });
            this.resizeObserver.observe(canvas);
        }
    }

    /** Marks static cached artwork dirty (call on non-active scene, theme, or image changes). */
    invalidateStatic(): void {
        this.sceneVersion += 1;
        this.staticLayer = null;
        this.panState = null;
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
            this.staticLayer = null;
            this.panState = null;
        }
        if (this.canvas.height !== targetH) {
            this.canvas.height = targetH;
            this.staticLayer = null;
            this.panState = null;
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
        const viewport = this.viewportBox(document);
        const cullPadding = this.options.cullPadding ?? DEFAULT_CULL_PADDING_PX / safeScale;
        const theme = this.options.getThemeColors?.();
        const defaultStroke =
            theme?.defaultStroke ?? this.options.defaultStroke ?? DEFAULT_CANVAS_COLOR;
        const defaultTextColor =
            theme?.defaultTextColor ?? this.options.defaultTextColor ?? DEFAULT_CANVAS_COLOR;
        const themeKey = `${defaultStroke}|${defaultTextColor}`;
        const editingId = this.options.editingShapeId?.();
        const activeIds = this.options.getActiveShapeIds?.();

        // Fast path 1: During active drag/resize/rotate, blit cached static layer and paint only active shapes.
        if (
            activeIds?.size &&
            this.ensureBuffer() &&
            this.renderWithStaticCache(
                ctx,
                document,
                position,
                safeScale,
                dpr,
                viewport,
                cullPadding,
                defaultStroke,
                defaultTextColor,
                themeKey,
                editingId,
                activeIds
            )
        ) {
            return;
        }

        // Fast path 2: On pure integer-pixel camera pan, shift existing bitmap and repaint only exposed strips.
        if (
            !activeIds?.size &&
            this.tryRenderPanBlit(
                ctx,
                document,
                position,
                safeScale,
                dpr,
                cullPadding,
                defaultStroke,
                defaultTextColor,
                themeKey,
                editingId
            )
        ) {
            return;
        }

        // Full viewport repaint.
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

        const drawn = this.paintScene(
            ctx,
            document,
            viewport,
            cullPadding,
            defaultStroke,
            defaultTextColor,
            editingId
        );

        this.lastDrawnCount = drawn;
        this.lastRenderMode = 'full';
        this.panState = activeIds?.size
            ? null
            : {
                  docId: document.id,
                  width: this.canvas.width,
                  height: this.canvas.height,
                  dpr,
                  x: position.x,
                  y: position.y,
                  scale: safeScale,
                  sceneVersion: this.sceneVersion,
                  themeKey,
                  editingId
              };
    }

    private ensureBuffer(): boolean {
        if (!this.bufferCanvas) {
            const created =
                this.options.createOffscreenCanvas?.() ??
                (typeof globalThis.document !== 'undefined'
                    ? globalThis.document.createElement('canvas')
                    : null);
            if (!created) {
                return false;
            }
            const ctx = created.getContext('2d');
            if (!ctx) {
                return false;
            }
            this.bufferCanvas = created;
            this.bufferCtx = ctx;
        }

        if (this.bufferCanvas.width !== this.canvas.width) {
            this.bufferCanvas.width = this.canvas.width;
            this.staticLayer = null;
        }
        if (this.bufferCanvas.height !== this.canvas.height) {
            this.bufferCanvas.height = this.canvas.height;
            this.staticLayer = null;
        }

        return this.bufferCtx !== null;
    }

    private renderWithStaticCache(
        ctx: CanvasRenderingContext2D,
        document: Document,
        position: { x: number; y: number },
        safeScale: number,
        dpr: number,
        viewport: Box,
        cullPadding: number,
        defaultStroke: string,
        defaultTextColor: string,
        themeKey: string,
        editingId: string | undefined,
        activeIds: ReadonlySet<string>
    ): boolean {
        const bufferCanvas = this.bufferCanvas!;
        const bufferCtx = this.bufferCtx!;
        const key = JSON.stringify([
            document.id,
            this.canvas.width,
            this.canvas.height,
            dpr,
            position.x,
            position.y,
            safeScale,
            themeKey,
            editingId ?? '',
            this.sceneVersion,
            [...activeIds].sort()
        ]);

        if (this.staticLayer?.key !== key) {
            bufferCtx.setTransform(1, 0, 0, 1, 0, 0);
            bufferCtx.clearRect(0, 0, bufferCanvas.width, bufferCanvas.height);
            bufferCtx.setTransform(
                safeScale * dpr,
                0,
                0,
                safeScale * dpr,
                position.x * dpr,
                position.y * dpr
            );
            this.paintScene(
                bufferCtx,
                document,
                viewport,
                cullPadding,
                defaultStroke,
                defaultTextColor,
                editingId,
                activeIds
            );
            this.staticLayer = { key, index: documentSpatialIndex(document) };
        }

        // Compositing the active set last is only correct while nothing covers it.
        for (const id of activeIds) {
            if (this.staticLayer.index.overlapsHigherShape(document, id, activeIds)) {
                return false;
            }
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.drawImage(bufferCanvas, 0, 0);
        ctx.setTransform(
            safeScale * dpr,
            0,
            0,
            safeScale * dpr,
            position.x * dpr,
            position.y * dpr
        );

        const drawn = this.paintActiveShapes(
            ctx,
            document,
            defaultStroke,
            defaultTextColor,
            editingId,
            activeIds
        );

        this.panState = null;
        this.lastDrawnCount = drawn;
        this.lastRenderMode = 'static-cache';

        return true;
    }

    private tryRenderPanBlit(
        ctx: CanvasRenderingContext2D,
        document: Document,
        position: { x: number; y: number },
        safeScale: number,
        dpr: number,
        cullPadding: number,
        defaultStroke: string,
        defaultTextColor: string,
        themeKey: string,
        editingId: string | undefined
    ): boolean {
        const prev = this.panState;
        if (
            !prev ||
            prev.docId !== document.id ||
            prev.width !== this.canvas.width ||
            prev.height !== this.canvas.height ||
            prev.dpr !== dpr ||
            prev.scale !== safeScale ||
            prev.sceneVersion !== this.sceneVersion ||
            prev.themeKey !== themeKey ||
            prev.editingId !== editingId
        ) {
            return false;
        }

        const dx = position.x - prev.x;
        const dy = position.y - prev.y;
        if (dx === 0 && dy === 0) {
            this.lastDrawnCount = 0;
            this.lastRenderMode = 'cached';
            return true;
        }

        const shiftX = dx * dpr;
        const shiftY = dy * dpr;
        if (
            !Number.isInteger(shiftX) ||
            !Number.isInteger(shiftY) ||
            Math.abs(shiftX) >= this.canvas.width ||
            Math.abs(shiftY) >= this.canvas.height ||
            !this.ensureBuffer()
        ) {
            return false;
        }

        const bufferCanvas = this.bufferCanvas!;
        const bufferCtx = this.bufferCtx!;

        bufferCtx.setTransform(1, 0, 0, 1, 0, 0);
        bufferCtx.clearRect(0, 0, bufferCanvas.width, bufferCanvas.height);
        bufferCtx.drawImage(this.canvas, 0, 0);

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.drawImage(bufferCanvas, shiftX, shiftY);

        const strips = exposedPanStrips(this.canvas.width, this.canvas.height, shiftX, shiftY);
        let drawn = 0;

        for (const strip of strips) {
            const worldStrip = rectToBox({
                x: (strip.x / dpr - position.x) / safeScale,
                y: (strip.y / dpr - position.y) / safeScale,
                width: strip.width / dpr / safeScale,
                height: strip.height / dpr / safeScale
            });

            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.beginPath();
            ctx.rect(strip.x, strip.y, strip.width, strip.height);
            ctx.clip();
            ctx.setTransform(
                safeScale * dpr,
                0,
                0,
                safeScale * dpr,
                position.x * dpr,
                position.y * dpr
            );

            drawn += this.paintScene(
                ctx,
                document,
                worldStrip,
                cullPadding,
                defaultStroke,
                defaultTextColor,
                editingId
            );
            ctx.restore();
        }

        prev.x = position.x;
        prev.y = position.y;
        this.staticLayer = null;
        this.lastDrawnCount = drawn;
        this.lastRenderMode = 'pan-blit';

        return true;
    }

    private paintScene(
        ctx: CanvasRenderingContext2D,
        document: Document,
        region: Box,
        cullPadding: number,
        defaultStroke: string,
        defaultTextColor: string,
        editingId: string | undefined,
        excludedIds?: ReadonlySet<string>
    ): number {
        const owners = screenOwners(document.frames);
        const simulation = this.options.getContext?.();
        const renderOptions: RenderOptions = {
            defaultStroke,
            defaultTextColor,
            resolveImage: this.options.resolveImage
        };

        let drawn = 0;
        const paint = (shape: Shape, viewId?: string) => {
            renderOptions.context =
                shape.bindings || shape.type === 'instance'
                    ? resolveModes(document, {
                          simulation,
                          viewId,
                          frameId: shape.parentFrameId,
                          instances: shape.type === 'instance' ? [shape] : []
                      }).modes
                    : undefined;
            renderShape(ctx, document, shape, renderOptions);
            drawn += 1;
        };

        if (!this.options.shapesOnly) {
            const visibleFrames = this.collectVisibleFrames(document, owners, region, cullPadding);
            this.paintFrameBackgrounds(ctx, document, visibleFrames);
            this.paintScreenViews(ctx, document, visibleFrames, simulation, paint);
        }

        this.paintCanvasShapes(
            ctx,
            document,
            owners,
            region,
            cullPadding,
            editingId,
            excludedIds,
            paint
        );

        return drawn;
    }

    private paintActiveShapes(
        ctx: CanvasRenderingContext2D,
        document: Document,
        defaultStroke: string,
        defaultTextColor: string,
        editingId: string | undefined,
        activeIds: ReadonlySet<string>
    ): number {
        const owners = screenOwners(document.frames);
        const states = containerStatesOf(document);
        const simulation = this.options.getContext?.();
        const canvasFrame = (id: string) => renderedFrame(document, id);
        const renderOptions: RenderOptions = {
            defaultStroke,
            defaultTextColor,
            resolveImage: this.options.resolveImage
        };

        const idsToPaint = activeIds.size === 1 ? activeIds : document.shapesIds;
        let drawn = 0;
        for (const id of idsToPaint) {
            if (
                !activeIds.has(id) ||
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

            withClipping(ctx, shape.parentFrameId, canvasFrame, () => {
                renderOptions.context =
                    shape.bindings || shape.type === 'instance'
                        ? resolveModes(document, {
                              simulation,
                              frameId: shape.parentFrameId,
                              instances: shape.type === 'instance' ? [shape] : []
                          }).modes
                        : undefined;
                renderShape(ctx, document, shape, renderOptions);
                drawn += 1;
            });
        }

        return drawn;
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
            if (!frame) continue;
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
        editingId: string | undefined,
        excludedIds: ReadonlySet<string> | undefined,
        paint: (shape: Shape) => void
    ): void {
        const index = documentSpatialIndex(document);
        const candidateIds = index.queryRect(viewport, cullPadding);
        const states = containerStatesOf(document);
        const canvasFrame = (id: string) => renderedFrame(document, id);

        for (const id of candidateIds) {
            if (
                id === editingId ||
                excludedIds?.has(id) ||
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
        this.bufferCanvas = null;
        this.bufferCtx = null;
        this.staticLayer = null;
        this.panState = null;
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
