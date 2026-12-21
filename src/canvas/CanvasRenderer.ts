import { DEFAULT_BORDER_WIDTH } from 'src/app/border';
import { instanceBox, instanceSource } from 'src/app/componentSource';
import { containerStatesOf } from 'src/app/containerState';
import { frameLayout, renderedFrame, renderedShape, type FrameLayout } from 'src/app/frameLayout';
import { frameVisibility } from 'src/app/frameState';
import { resolveModes } from 'src/app/inheritedModes';
import { ARROW_HEAD } from 'src/app/lineGeometry';
import { drawnBox, rotatedBounds } from 'src/app/membership';
import { viewLayoutRoot } from 'src/app/screenLayouts';
import { projectScreenViews } from 'src/app/screenProjection';
import { isScreenSourceShape, screenOwners } from 'src/app/screenViews';
import { documentSpatialIndex, type SpatialIndex } from 'src/app/spatialIndex';
import type { Box, Document, Frame, Shape, VariableContext } from 'src/app/types';
import { getShapeBounds, isShapeVisible, overlaps, rectToBox } from 'src/app/utils';
import {
    DEFAULT_CANVAS_COLOR,
    renderFrameBackground,
    renderShape,
    traceRoundedRect,
    type RenderOptions
} from './renderShape';

const DEFAULT_CULL_PADDING_PX = 16;
const DIRTY_WORLD_PADDING = 2;
const DIRTY_AA_PADDING_PX = 2;
const DEGREES_PER_HALF_TURN = 180;
const ARROW_MITER_RATIO = 1 / Math.sin((ARROW_HEAD.angle * Math.PI) / DEGREES_PER_HALF_TURN);
const MAX_DIRTY_AREA_RATIO = 0.5;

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

interface RenderFrame {
    document: Document;
    width: number;
    height: number;
    dpr: number;
    x: number;
    y: number;
    scale: number;
    defaultStroke: string;
    defaultTextColor: string;
    editingId?: string;
    editingViewId?: string;
    cullPadding: number;
}

interface PaintRegion {
    region: Box;
    excludedIds?: ReadonlySet<string>;
    index?: SpatialIndex;
}

interface PaintContext {
    layout: FrameLayout;
    owners: Map<string, string | undefined>;
    states: ReturnType<typeof containerStatesOf>;
}

interface StaticLayer {
    frame: RenderFrame;
    orderedIds: readonly string[];
    index: SpatialIndex;
    owners: Map<string, string | undefined>;
    states: ReturnType<typeof containerStatesOf>;
    screenViewBoxes: readonly Box[];
    lastActiveRect: PixelRect | null;
    hasCanvasPixels: boolean;
}

interface BufferLayer {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
}

function sameScene(a: RenderFrame, b: RenderFrame): boolean {
    return (
        a.document === b.document &&
        a.width === b.width &&
        a.height === b.height &&
        a.dpr === b.dpr &&
        a.scale === b.scale &&
        a.defaultStroke === b.defaultStroke &&
        a.defaultTextColor === b.defaultTextColor &&
        a.editingId === b.editingId &&
        a.editingViewId === b.editingViewId &&
        a.cullPadding === b.cullPadding
    );
}

function canReuseBackground(
    layer: StaticLayer,
    frame: RenderFrame,
    activeIds: ReadonlySet<string>
) {
    return (
        sameScene(layer.frame, frame) &&
        layer.frame.x === frame.x &&
        layer.frame.y === frame.y &&
        layer.orderedIds.length === activeIds.size &&
        layer.orderedIds.every((id) => activeIds.has(id))
    );
}

function applyCamera(ctx: CanvasRenderingContext2D, { scale, dpr, x, y }: RenderFrame) {
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, x * dpr, y * dpr);
}

function clearLayer(ctx: CanvasRenderingContext2D, frame: RenderFrame) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, frame.width, frame.height);
}

interface PixelRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Computes the 1 or 2 non-overlapping backing-pixel strips exposed by a camera pan `(dx, dy)`. */
function exposedPanStrips(width: number, height: number, dx: number, dy: number): PixelRect[] {
    const strips: PixelRect[] = [];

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

function shapeDirtyMargin(shape: Shape): number {
    const strokeHalf = (shape.borderWidth ?? DEFAULT_BORDER_WIDTH) / 2;

    if (shape.type === 'line' && shape.arrow) {
        // Cover both the projecting tip and the stroked ends of the two wings.
        return (
            Math.max(strokeHalf * ARROW_MITER_RATIO, ARROW_HEAD.length + strokeHalf) +
            DIRTY_WORLD_PADDING
        );
    }

    if (shape.type === 'rectangle' && shape.rotation) {
        return strokeHalf * Math.SQRT2 + DIRTY_WORLD_PADDING;
    }

    return strokeHalf + DIRTY_WORLD_PADDING;
}

function activeShapesPixelRect(
    frame: RenderFrame,
    layer: StaticLayer,
    layout: FrameLayout
): PixelRect | null {
    const { document, scale, dpr, x: camX, y: camY, width, height, editingId } = frame;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const id of layer.orderedIds) {
        if (
            (id === editingId && !frame.editingViewId) ||
            isScreenSourceShape(document, layer.owners, id) ||
            !isShapeVisible(document, id, layer.states)
        ) {
            continue;
        }

        const shape = renderedShape(document, id, layout) ?? document.shapes[id];

        if (!shape) {
            continue;
        }

        // Glyphs, nested artwork and sharp path joins can extend beyond selection bounds.
        if (shape.type === 'text' || shape.type === 'instance' || shape.type === 'path') {
            return { x: 0, y: 0, width, height };
        }

        const box = drawnBox(shape);
        const margin = shapeDirtyMargin(shape);

        minX = Math.min(minX, box.topLeft.x - margin);
        minY = Math.min(minY, box.topLeft.y - margin);
        maxX = Math.max(maxX, box.bottomRight.x + margin);
        maxY = Math.max(maxY, box.bottomRight.y + margin);
    }

    if (!Number.isFinite(minX)) {
        return null;
    }

    const pxLeft = Math.max(0, Math.floor((minX * scale + camX) * dpr) - DIRTY_AA_PADDING_PX);
    const pxTop = Math.max(0, Math.floor((minY * scale + camY) * dpr) - DIRTY_AA_PADDING_PX);
    const pxRight = Math.min(width, Math.ceil((maxX * scale + camX) * dpr) + DIRTY_AA_PADDING_PX);
    const pxBottom = Math.min(height, Math.ceil((maxY * scale + camY) * dpr) + DIRTY_AA_PADDING_PX);

    if (pxRight <= pxLeft || pxBottom <= pxTop) {
        return null;
    }

    return {
        x: pxLeft,
        y: pxTop,
        width: pxRight - pxLeft,
        height: pxBottom - pxTop
    };
}

function unionPixelRect(a: PixelRect | null, b: PixelRect | null): PixelRect | null {
    if (!a) {
        return b;
    }

    if (!b) {
        return a;
    }

    const left = Math.min(a.x, b.x);
    const top = Math.min(a.y, b.y);
    const right = Math.max(a.x + a.width, b.x + b.width);
    const bottom = Math.max(a.y + a.height, b.y + b.height);

    return { x: left, y: top, width: right - left, height: bottom - top };
}

function restoreRegion(
    ctx: CanvasRenderingContext2D,
    background: HTMLCanvasElement,
    { x, y, width, height }: PixelRect
) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(x, y, width, height);
    ctx.drawImage(background, x, y, width, height, x, y, width, height);
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
}

function shouldUseDirtyRegion(dirty: PixelRect, frame: RenderFrame): boolean {
    return dirty.width * dirty.height < frame.width * frame.height * MAX_DIRTY_AREA_RATIO;
}

export type CanvasRenderMode = 'full' | 'static-cache' | 'dirty-region' | 'pan-blit' | 'cached';

export interface CanvasRendererOptions {
    getDocument: () => Document;
    /** In the hybrid editor, SVG owns top-level frame backgrounds. */
    shapesOnly?: boolean;
    /** Paint placed Screen views even when `shapesOnly` is true. */
    includeScreenViews?: boolean;
    editingShapeId?: () => string | undefined;
    editingViewId?: () => string | undefined;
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
    private buffer: BufferLayer | null = null;
    private rafId: number | null = null;
    private disposed = false;
    private resizeObserver: ResizeObserver | null = null;
    private cssWidth = 0;
    private cssHeight = 0;
    private dpr = 1;
    private staticLayer: StaticLayer | null = null;
    private panState: RenderFrame | null = null;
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
            this.invalidateStatic();
        }
        if (this.canvas.height !== targetH) {
            this.canvas.height = targetH;
            this.invalidateStatic();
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

    private currentFrame(): RenderFrame {
        const document = this.options.getDocument();
        const { position } = document.camera;
        const scale = safeCameraScale(document.camera.scale);
        const theme = this.options.getThemeColors?.();

        return {
            document,
            width: this.canvas.width,
            height: this.canvas.height,
            dpr: this.dpr,
            x: position.x,
            y: position.y,
            scale,
            defaultStroke:
                theme?.defaultStroke ?? this.options.defaultStroke ?? DEFAULT_CANVAS_COLOR,
            defaultTextColor:
                theme?.defaultTextColor ?? this.options.defaultTextColor ?? DEFAULT_CANVAS_COLOR,
            editingId: this.options.editingShapeId?.(),
            editingViewId: this.options.editingViewId?.(),
            cullPadding: this.options.cullPadding ?? DEFAULT_CULL_PADDING_PX / scale
        };
    }

    /** Synchronously paints the visible viewport. */
    renderNow(): void {
        const ctx = this.ctx;
        if (!ctx || this.disposed) {
            return;
        }

        const frame = this.currentFrame();
        const activeIds = this.options.getActiveShapeIds?.();
        if (activeIds?.size && this.tryRenderEdit(ctx, frame, activeIds)) {
            return;
        }

        if (!activeIds?.size && this.tryRenderPanBlit(ctx, frame)) {
            return;
        }

        clearLayer(ctx, frame);
        applyCamera(ctx, frame);
        this.lastDrawnCount = this.paintScene(ctx, frame, {
            region: this.viewportBox(frame.document)
        });
        this.lastRenderMode = 'full';
        this.panState = activeIds?.size ? null : frame;

        if (this.staticLayer) {
            this.staticLayer.hasCanvasPixels = false;
            this.staticLayer.lastActiveRect = null;
        }
    }

    private createBuffer(): BufferLayer | null {
        const canvas =
            this.options.createOffscreenCanvas?.() ?? globalThis.document?.createElement('canvas');
        const ctx = canvas?.getContext('2d');

        return canvas && ctx ? { canvas, ctx } : null;
    }

    private getBuffer(): BufferLayer | null {
        this.buffer ??= this.createBuffer();
        if (!this.buffer) {
            return null;
        }

        const { canvas } = this.buffer;
        if (canvas.width !== this.canvas.width || canvas.height !== this.canvas.height) {
            canvas.width = this.canvas.width;
            canvas.height = this.canvas.height;
            this.staticLayer = null;
        }

        return this.buffer;
    }

    private buildStaticLayer(
        buffer: BufferLayer,
        frame: RenderFrame,
        activeIds: ReadonlySet<string>,
        layout: FrameLayout
    ): StaticLayer {
        const { document } = frame;
        const index = documentSpatialIndex(document);
        const owners = screenOwners(document.frames);
        const states = containerStatesOf(document);

        const viewport = this.viewportBox(document);
        clearLayer(buffer.ctx, frame);
        applyCamera(buffer.ctx, frame);
        this.paintScene(
            buffer.ctx,
            frame,
            { region: viewport, excludedIds: activeIds, index },
            { layout, owners, states }
        );

        const screenViewBoxes =
            !this.options.shapesOnly || this.options.includeScreenViews
                ? this.collectVisibleFrames(
                      document,
                      owners,
                      viewport,
                      frame.cullPadding,
                      layout,
                      true
                  ).map((view) =>
                      rectToBox({
                          x: view.position.x,
                          y: view.position.y,
                          width: view.size.width,
                          height: view.size.height
                      })
                  )
                : [];

        // Preserve drawing order once per edit, even when selection order differs.
        const orderedIds =
            activeIds.size === 1
                ? [...activeIds]
                : document.shapesIds.filter((id) => activeIds.has(id));

        return {
            frame,
            index,
            orderedIds,
            owners,
            states,
            screenViewBoxes,
            lastActiveRect: null,
            hasCanvasPixels: false
        };
    }

    private tryRenderEdit(
        ctx: CanvasRenderingContext2D,
        frame: RenderFrame,
        activeIds: ReadonlySet<string>
    ): boolean {
        const buffer = this.getBuffer();

        if (!buffer) {
            return false;
        }

        const layout = frameLayout(frame.document);

        if (!this.staticLayer || !canReuseBackground(this.staticLayer, frame, activeIds)) {
            this.staticLayer = this.buildStaticLayer(buffer, frame, activeIds, layout);
        }

        const layer = this.staticLayer;

        // Compositing the active set last is only correct while nothing covers it.
        for (const id of activeIds) {
            if (
                layer.index.overlapsHigherShape(frame.document, id, activeIds) ||
                overlapsScreenView(frame.document, id, layout, layer.screenViewBoxes)
            ) {
                layer.hasCanvasPixels = false;
                layer.lastActiveRect = null;

                return false;
            }
        }

        const nextRect = activeShapesPixelRect(frame, layer, layout);
        const dirty = unionPixelRect(layer.lastActiveRect, nextRect);
        const partial = layer.hasCanvasPixels && (!dirty || shouldUseDirtyRegion(dirty, frame));

        layer.lastActiveRect = nextRect;
        layer.hasCanvasPixels = true;
        this.panState = null;
        this.lastRenderMode = partial ? 'dirty-region' : 'static-cache';

        if (partial && !dirty) {
            this.lastDrawnCount = 0;

            return true;
        }

        ctx.save();
        if (partial && dirty) {
            restoreRegion(ctx, buffer.canvas, dirty);
        } else {
            clearLayer(ctx, frame);
            ctx.drawImage(buffer.canvas, 0, 0);
        }

        applyCamera(ctx, frame);
        this.lastDrawnCount = this.paintScene(
            ctx,
            frame,
            { orderedIds: layer.orderedIds },
            { layout, owners: layer.owners, states: layer.states }
        );
        ctx.restore();

        return true;
    }

    private tryRenderPanBlit(ctx: CanvasRenderingContext2D, frame: RenderFrame): boolean {
        const prev = this.panState;
        if (!prev || !sameScene(prev, frame)) {
            return false;
        }

        const { x, y, dpr, scale, width, height } = frame;
        const shiftX = (x - prev.x) * dpr;
        const shiftY = (y - prev.y) * dpr;
        if (shiftX === 0 && shiftY === 0) {
            this.lastDrawnCount = 0;
            this.lastRenderMode = 'cached';

            return true;
        }

        if (
            !Number.isInteger(shiftX) ||
            !Number.isInteger(shiftY) ||
            Math.abs(shiftX) >= width ||
            Math.abs(shiftY) >= height
        ) {
            return false;
        }

        const buffer = this.getBuffer();
        if (!buffer) {
            return false;
        }

        // The pan copy overwrites any cached edit background.
        this.staticLayer = null;
        clearLayer(buffer.ctx, frame);
        buffer.ctx.drawImage(this.canvas, 0, 0);
        clearLayer(ctx, frame);
        ctx.drawImage(buffer.canvas, shiftX, shiftY);

        this.lastDrawnCount = 0;
        for (const strip of exposedPanStrips(width, height, shiftX, shiftY)) {
            const region = rectToBox({
                x: (strip.x / dpr - x) / scale,
                y: (strip.y / dpr - y) / scale,
                width: strip.width / dpr / scale,
                height: strip.height / dpr / scale
            });

            ctx.save();
            ctx.beginPath();
            ctx.rect(strip.x, strip.y, strip.width, strip.height);
            ctx.clip();
            applyCamera(ctx, frame);
            this.lastDrawnCount += this.paintScene(ctx, frame, { region });
            ctx.restore();
        }

        this.panState = frame;
        this.lastRenderMode = 'pan-blit';

        return true;
    }

    private paintScene(
        ctx: CanvasRenderingContext2D,
        frame: RenderFrame,
        source: PaintRegion | { orderedIds: readonly string[] },
        shared?: PaintContext
    ): number {
        const { document, cullPadding, editingId, defaultStroke, defaultTextColor } = frame;
        const layout = shared?.layout ?? frameLayout(document);
        const owners = shared?.owners ?? screenOwners(document.frames);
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

        let visibleFrames: Frame[] | undefined;
        if ('region' in source && !this.options.shapesOnly && document.framesIds.length > 0) {
            visibleFrames = this.collectVisibleFrames(
                document,
                owners,
                source.region,
                cullPadding,
                layout
            );
            this.paintFrameBackgrounds(ctx, document, visibleFrames, layout);
        }

        const states = shared?.states ?? containerStatesOf(document);
        const canvasFrame = (id: string) => renderedFrame(document, id, layout);
        const ids = 'orderedIds' in source ? source.orderedIds : this.visibleIds(frame, source);

        for (const id of ids) {
            if (
                (id === editingId && !frame.editingViewId) ||
                isScreenSourceShape(document, owners, id) ||
                !isShapeVisible(document, id, states)
            ) {
                continue;
            }

            const shape = renderedShape(document, id, layout) ?? document.shapes[id];

            if (!shape) {
                continue;
            }

            withClipping(ctx, shape.parentFrameId, canvasFrame, () => paint(shape));
        }

        if (
            'region' in source &&
            document.framesIds.length > 0 &&
            (!this.options.shapesOnly || this.options.includeScreenViews)
        ) {
            const viewFrames =
                visibleFrames ??
                this.collectVisibleFrames(
                    document,
                    owners,
                    source.region,
                    cullPadding,
                    layout,
                    true
                );
            this.paintScreenViews(ctx, frame, {
                region: source.region,
                visibleFrames: viewFrames,
                simulation,
                paint
            });
        }

        return drawn;
    }

    private visibleIds(
        frame: RenderFrame,
        { region, excludedIds, index = documentSpatialIndex(frame.document) }: PaintRegion
    ) {
        const ids = index.queryRect(region, frame.cullPadding);

        return excludedIds ? ids.filter((id) => !excludedIds.has(id)) : ids;
    }

    private collectVisibleFrames(
        document: Document,
        owners: Map<string, string | undefined>,
        viewport: Box,
        cullPadding: number,
        layout: FrameLayout,
        viewsOnly = false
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
            if (viewsOnly && document.frames[frameId]?.kind !== 'view') {
                continue;
            }
            if (owners.get(frameId) || !visibleFrame(frameId)) {
                continue;
            }
            const frame = renderedFrame(document, frameId, layout);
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

        return viewsOnly ? visible : sortByFrameDepth(visible, document);
    }

    private paintFrameBackgrounds(
        ctx: CanvasRenderingContext2D,
        document: Document,
        visibleFrames: Frame[],
        layout: FrameLayout
    ): void {
        const canvasFrame = (id: string) => renderedFrame(document, id, layout);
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
        renderFrame: RenderFrame,
        {
            region,
            visibleFrames,
            simulation,
            paint
        }: {
            region: Box;
            visibleFrames: Frame[];
            simulation: VariableContext | undefined;
            paint: (shape: Shape, viewId?: string) => void;
        }
    ): void {
        const { document, cullPadding } = renderFrame;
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

            const localRegion = offsetPaddedBox(
                region,
                -placed.position.x,
                -placed.position.y,
                cullPadding
            );

            ctx.save();
            ctx.translate(placed.position.x, placed.position.y);
            const local = new Map(projection.frames.map((frame) => [frame.id, frame]));
            local.set(projection.screen.id, projection.screen);
            const localFrame = (id: string) => local.get(id);

            // Top-level FrameGrips are hidden while editing a component, so paint the focused screen here.
            if (
                this.options.shapesOnly &&
                document.editingComponentId &&
                (projection.screen.fill !== undefined || projection.screen.stroke !== undefined)
            ) {
                renderFrameBackground(ctx, projection.screen, projection.screen);
            }

            for (const frame of sortByFrameDepth(projection.frames, document)) {
                if (
                    (frame.fill === undefined && frame.stroke === undefined) ||
                    !overlaps(
                        localRegion,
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
                withClipping(ctx, frame.parentFrameId, localFrame, () => {
                    renderFrameBackground(ctx, frame, frame);
                });
            }
            for (const shape of projection.shapes) {
                if (
                    (shape.id === renderFrame.editingId && renderFrame.editingViewId === view.id) ||
                    !overlaps(localRegion, projectedShapeBox(document, shape))
                ) {
                    continue;
                }
                withClipping(ctx, shape.parentFrameId, localFrame, () => paint(shape, view.id));
            }
            ctx.restore();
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
        this.buffer = null;
        this.staticLayer = null;
        this.panState = null;
    }
}

function offsetPaddedBox(box: Box, dx: number, dy: number, padding: number): Box {
    const left = box.topLeft.x + dx - padding;
    const top = box.topLeft.y + dy - padding;
    const right = box.bottomRight.x + dx + padding;
    const bottom = box.bottomRight.y + dy + padding;

    return {
        topLeft: { x: left, y: top },
        bottomRight: { x: right, y: bottom },
        width: right - left,
        height: bottom - top
    };
}

function projectedShapeBox(document: Document, shape: Shape): Box {
    if (shape.type === 'instance') {
        const source = instanceSource(document, shape);
        const box = source ? instanceBox(shape, source) : (shape.bounds ?? getShapeBounds(shape));

        return rotatedBounds(box, shape.rotation ?? 0);
    }

    return drawnBox(shape);
}

function overlapsScreenView(
    document: Document,
    id: string,
    layout: FrameLayout,
    screenViewBoxes: readonly Box[]
): boolean {
    if (screenViewBoxes.length === 0) {
        return false;
    }

    const shape = renderedShape(document, id, layout) ?? document.shapes[id];
    if (!shape) {
        return false;
    }

    const box = drawnBox(shape);

    return screenViewBoxes.some((viewBox) => overlaps(box, viewBox));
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
