import { responsiveDocument } from './support/responsiveModes';
import { CanvasRenderer } from 'src/canvas/CanvasRenderer';
import { borderDashArray } from 'src/app/border';
import { createShape } from 'src/app/factories';
import { computeImageDrawRects, renderFrameBackground, renderShape } from 'src/canvas/renderShape';
import { readEntity } from 'src/app/services/documentStorage';
import type { Frame, Shape } from 'src/app/types';
import { createTestStore } from './support/store';

function createMockContext() {
    const calls: { method: string; args: unknown[] }[] = [];
    const record =
        (method: string) =>
        (...args: unknown[]) => {
            calls.push({ method, args });
        };

    const ctx = {
        calls,
        globalAlpha: 1,
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left' as CanvasTextAlign,
        textBaseline: 'alphabetic' as CanvasTextBaseline,
        save: record('save'),
        restore: record('restore'),
        setTransform: record('setTransform'),
        clearRect: record('clearRect'),
        translate: record('translate'),
        rotate: record('rotate'),
        scale: record('scale'),
        beginPath: record('beginPath'),
        closePath: record('closePath'),
        rect: record('rect'),
        roundRect: record('roundRect'),
        ellipse: record('ellipse'),
        moveTo: record('moveTo'),
        lineTo: record('lineTo'),
        bezierCurveTo: record('bezierCurveTo'),
        quadraticCurveTo: record('quadraticCurveTo'),
        fill: record('fill'),
        stroke: record('stroke'),
        clip: record('clip'),
        setLineDash: record('setLineDash'),
        fillText: record('fillText'),
        drawImage: record('drawImage'),
        measureText: (text: string) => ({ width: text.length * 8 })
    };

    return ctx as unknown as CanvasRenderingContext2D & {
        calls: { method: string; args: unknown[] }[];
    };
}

describe('Canvas 2D renderer', () => {
    it('computes image source/dest rects for contain, cover, and fill', () => {
        // Wide 200x100 image in a 100x100 square box.
        expect(computeImageDrawRects(200, 100, 10, 20, 100, 100, 'fill')).toEqual({
            sx: 0,
            sy: 0,
            sw: 200,
            sh: 100,
            dx: 10,
            dy: 20,
            dw: 100,
            dh: 100
        });
        expect(computeImageDrawRects(200, 100, 10, 20, 100, 100, 'contain')).toEqual({
            sx: 0,
            sy: 0,
            sw: 200,
            sh: 100,
            dx: 10,
            dy: 45,
            dw: 100,
            dh: 50
        });
        expect(computeImageDrawRects(200, 100, 10, 20, 100, 100, 'cover')).toEqual({
            sx: 50,
            sy: 0,
            sw: 100,
            sh: 100,
            dx: 10,
            dy: 20,
            dw: 100,
            dh: 100
        });
    });

    it('centers a portrait image when fitting or cropping at an offset', () => {
        expect(computeImageDrawRects(100, 200, 15, 25, 80, 80, 'contain')).toEqual({
            sx: 0,
            sy: 0,
            sw: 100,
            sh: 200,
            dx: 35,
            dy: 25,
            dw: 40,
            dh: 80
        });
        expect(computeImageDrawRects(100, 200, 15, 25, 80, 80, 'cover')).toEqual({
            sx: 0,
            sy: 50,
            sw: 100,
            sh: 100,
            dx: 15,
            dy: 25,
            dw: 80,
            dh: 80
        });
    });

    it('does not stroke a previous canvas path when a shape has no points', () => {
        const { store } = createTestStore();
        const ctx = createMockContext();
        ctx.beginPath();
        ctx.rect(0, 0, 50, 50);
        renderShape(
            ctx,
            store.state.currentDocument,
            {
                id: 'empty',
                type: 'path',
                name: 'Empty',
                order: 'a0',
                locked: false,
                visible: true,
                selected: false,
                position: { x: 0, y: 0 },
                points: []
            },
            { defaultStroke: '#111', defaultTextColor: '#111' }
        );
        expect(ctx.calls.some((call) => call.method === 'stroke')).toBe(false);
    });

    it('maps borderStyle to canvas dash arrays', () => {
        expect(borderDashArray('solid', 2)).toEqual([]);
        expect(borderDashArray(undefined, 2)).toEqual([]);
        expect(borderDashArray('dashed', 2)).toEqual([6, 4]);
        expect(borderDashArray('dotted', 3)).toEqual([3, 3]);
    });

    it('renders rectangle, ellipse, line+arrow, path, text, and image primitives', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;
        const ctx = createMockContext();
        const opts = {
            defaultStroke: '#000000',
            defaultTextColor: '#111111',
            resolveImage: () =>
                ({
                    complete: true,
                    naturalWidth: 200,
                    naturalHeight: 100
                }) as unknown as CanvasImageSource & {
                    complete: boolean;
                    naturalWidth: number;
                    naturalHeight: number;
                }
        };

        renderShape(
            ctx,
            doc,
            {
                id: 'r1',
                type: 'rectangle',
                name: 'Rect',
                order: 'a0',
                locked: false,
                visible: true,
                selected: false,
                position: { x: 10, y: 20 },
                size: { width: 80, height: 40 },
                cornerRadius: 8,
                fill: '#ff0000',
                stroke: '#00ff00',
                borderWidth: 2,
                borderStyle: 'dashed',
                rotation: 45,
                opacity: 0.5
            },
            opts
        );
        expect(ctx.calls.some((c) => c.method === 'roundRect')).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'rotate')).toBe(true);
        expect(
            ctx.calls.some(
                (c) => c.method === 'setLineDash' && JSON.stringify(c.args) === '[[6,4]]'
            )
        ).toBe(true);

        ctx.calls.length = 0;
        renderShape(
            ctx,
            doc,
            {
                id: 'arrow',
                type: 'line',
                name: 'Arrow',
                order: 'a1',
                locked: false,
                visible: true,
                selected: false,
                start: { x: 0, y: 10 },
                end: { x: 80, y: 10 },
                arrow: true
            },
            opts
        );
        const segments = ctx.calls.filter((call) => call.method === 'lineTo');
        expect(segments).toHaveLength(3);
        expect(segments[1].args).toEqual([80, 10]);
        expect(ctx.calls.filter((call) => call.method === 'stroke')).toHaveLength(2);

        ctx.calls.length = 0;
        renderShape(
            ctx,
            doc,
            {
                id: 'p1',
                type: 'path',
                name: 'Curve',
                order: 'a1',
                locked: false,
                visible: true,
                selected: false,
                position: { x: 50, y: 60 },
                points: [
                    { x: 0, y: 0, out: { x: 10, y: 0 } },
                    { x: 20, y: 20, in: { x: 10, y: 20 } }
                ],
                closed: true,
                fill: '#123456'
            },
            opts
        );
        expect(ctx.calls.some((c) => c.method === 'translate' && c.args[0] === 50)).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'bezierCurveTo')).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'closePath')).toBe(true);

        ctx.calls.length = 0;
        renderShape(
            ctx,
            doc,
            {
                id: 't1',
                type: 'text',
                name: 'Label',
                order: 'a2',
                locked: false,
                visible: true,
                selected: false,
                position: { x: 100, y: 50 },
                value: 'A😀B',
                fontSize: 16,
                fontFamily: 'Inter, sans-serif',
                textAlign: 'center',
                letterSpacing: 2
            },
            opts
        );
        expect(ctx.letterSpacing).toBe('2px');
        expect(ctx.calls.filter((c) => c.method === 'fillText').map((c) => c.args[0])).toEqual([
            'A😀B'
        ]);

        ctx.calls.length = 0;
        renderShape(
            ctx,
            doc,
            {
                id: 'i1',
                type: 'image',
                name: 'Photo',
                order: 'a3',
                locked: false,
                visible: true,
                selected: false,
                position: { x: 0, y: 0 },
                size: { width: 100, height: 100 },
                source: 'https://example.com/a.png',
                fit: 'cover',
                cornerRadius: 12
            },
            opts
        );
        expect(ctx.calls.some((c) => c.method === 'clip')).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'drawImage')).toBe(true);
    });

    it('renders styled frame backgrounds and skips unstyled frames', () => {
        const ctx = createMockContext();
        const frame = { position: { x: 0, y: 0 }, size: { width: 200, height: 100 } };

        renderFrameBackground(ctx, frame, {});
        expect(ctx.calls).toHaveLength(0);

        renderFrameBackground(ctx, frame, {
            fill: '#ffffff',
            stroke: '#cccccc',
            borderWidth: 2,
            cornerRadius: 10
        });
        expect(ctx.calls.some((c) => c.method === 'roundRect')).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'fill')).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'stroke')).toBe(true);
    });

    it('culls off-screen shapes via R-tree and clips shapes inside clipContent frames', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;
        doc.camera = { position: { x: 0, y: 0 }, scale: 1 };

        const frame: Frame = readEntity('frames', {
            id: 'clip-frame',
            name: 'Card',
            kind: 'frame',
            position: { x: 0, y: 0 },
            size: { width: 200, height: 200 },
            locked: false,
            visible: true,
            fill: '#ffffff',
            clipContent: true
        });
        doc.frames[frame.id] = frame;

        // 2 shapes inside viewport (0..400, 0..300), 10 shapes far off-screen.
        for (let i = 0; i < 12; i++) {
            const id = `s-${i}`;
            doc.shapes[id] = {
                id,
                type: 'rectangle',
                name: id,
                order: String(i).padStart(4, '0'),
                parentFrameId: i === 0 ? frame.id : undefined,
                locked: false,
                visible: true,
                selected: false,
                position: i < 2 ? { x: i * 50, y: 20 } : { x: 5000 + i * 100, y: 5000 },
                size: { width: 40, height: 40 }
            };
            doc.shapesIds.push(id);
        }

        const ctx = createMockContext();
        const canvas = {
            width: 400,
            height: 300,
            clientWidth: 400,
            clientHeight: 300,
            getContext: () => ctx
        } as unknown as HTMLCanvasElement;

        const renderer = new CanvasRenderer(canvas, {
            getDocument: () => doc
        });

        renderer.renderNow();

        expect(renderer.lastDrawnCount).toBe(2);
        expect(ctx.calls.some((c) => c.method === 'clip')).toBe(true);
        expect(ctx.calls.some((c) => c.method === 'setTransform')).toBe(true);

        renderer.dispose();
    });

    it('avoids DPR backing-store growth when canvas is temporarily hidden (clientWidth === 0) and paints parent frames before children', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;
        doc.camera = { position: { x: 0, y: 0 }, scale: 1 };

        // Add child frame before parent frame to verify depth-ordered painting.
        const childFrame: Frame = readEntity('frames', {
            id: 'a-child',
            name: 'Child',
            kind: 'frame',
            parentFrameId: 'z-parent',
            position: { x: 10, y: 10 },
            size: { width: 80, height: 80 },
            locked: false,
            visible: true,
            fill: '#00ff00'
        });
        const parentFrame: Frame = readEntity('frames', {
            id: 'z-parent',
            name: 'Parent',
            kind: 'frame',
            position: { x: 0, y: 0 },
            size: { width: 200, height: 200 },
            locked: false,
            visible: true,
            fill: '#ff0000',
            clipContent: true
        });
        doc.frames[childFrame.id] = childFrame;
        doc.frames[parentFrame.id] = parentFrame;

        vi.stubGlobal('window', { devicePixelRatio: 2 });

        try {
            const ctx = createMockContext();
            const fills: string[] = [];
            const origFill = ctx.fill.bind(ctx);
            ctx.fill = () => {
                fills.push(String(ctx.fillStyle));
                origFill();
            };

            const canvas = {
                width: 400,
                height: 300,
                clientWidth: 400,
                clientHeight: 300,
                getContext: () => ctx
            };

            const renderer = new CanvasRenderer(canvas as unknown as HTMLCanvasElement, {
                getDocument: () => doc
            });

            expect(canvas.width).toBe(800);
            expect(canvas.height).toBe(600);

            // Simulate temporarily hiding canvas (clientWidth/Height = 0).
            canvas.clientWidth = 0;
            canvas.clientHeight = 0;
            renderer.syncSize();
            renderer.syncSize();

            expect(canvas.width).toBe(800);
            expect(canvas.height).toBe(600);

            renderer.renderNow();
            // Parent (#ff0000) paints before child (#00ff00), and child is clipped by parent.
            expect(fills).toEqual(['#ff0000', '#00ff00']);
            expect(ctx.calls.some((c) => c.method === 'clip')).toBe(true);

            renderer.dispose();
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

it('paints each placed view once with its inherited colors and responsive layout', () => {
    const { store } = createTestStore();
    const { frames, shapes, shapesIds, dimensions, variables } = responsiveDocument();
    Object.assign(store.state.currentDocument, {
        frames,
        shapes,
        shapesIds,
        dimensions,
        variables
    });
    store.actions.setEditorReady();
    const ctx = createMockContext();
    const colors: string[] = [];
    ctx.fill = () => {
        colors.push(String(ctx.fillStyle));
    };
    const canvas = {
        width: 1400,
        height: 600,
        getContext: () => ctx
    } as unknown as HTMLCanvasElement;
    const renderer = new CanvasRenderer(canvas, {
        getDocument: () => store.state.currentDocument,
        getViews: () => store.state.currentDocument.screenViewGeometry
    });
    renderer.renderNow();
    expect(colors).toEqual(['#112233', '#ddeeff']);
    expect(renderer.lastDrawnCount).toBe(4);
    expect(ctx.calls.filter((c) => c.method === 'rect').map((c) => c.args[2])).toEqual([240, 80]);
    expect(ctx.calls.filter((c) => c.method === 'translate').map((c) => c.args)).toEqual([
        [500, 100],
        [100, 100]
    ]);
    renderer.dispose();
});

it('clips projected artwork to the local view and nested frame', () => {
    const { store } = createTestStore();
    const { frames, shapes, shapesIds, dimensions, variables } = responsiveDocument();
    frames.screen.clipContent = true;
    frames.content.clipContent = true;
    frames.desktop.visible = false;
    Object.assign(store.state.currentDocument, {
        frames,
        shapes,
        shapesIds,
        dimensions,
        variables
    });
    store.actions.setEditorReady();
    const ctx = createMockContext();
    const canvas = {
        width: 800,
        height: 600,
        getContext: () => ctx
    } as unknown as HTMLCanvasElement;
    const renderer = new CanvasRenderer(canvas, { getDocument: () => store.state.currentDocument });
    renderer.renderNow();
    const beforeFill = ctx.calls.slice(
        0,
        ctx.calls.findIndex((c) => c.method === 'fill')
    );
    expect(beforeFill.filter((c) => c.method === 'clip')).toHaveLength(2);
    expect(beforeFill.filter((c) => c.method === 'rect').map((c) => c.args)).toEqual(
        expect.arrayContaining([
            [0, 0, 360, 240],
            [0, 0, 260, 240]
        ])
    );
    renderer.dispose();
});

it('paints Screen views in shapesOnly mode when includeScreenViews is enabled and hides only the edited view shape', () => {
    const { store } = createTestStore();
    const { frames, shapes, shapesIds, dimensions, variables } = responsiveDocument();
    frames.screen.fill = '#ffffff';
    Object.assign(store.state.currentDocument, {
        frames,
        shapes,
        shapesIds,
        dimensions,
        variables
    });
    store.actions.setEditorReady();

    const ctx = createMockContext();
    const fills: string[] = [];
    ctx.fill = () => {
        fills.push(String(ctx.fillStyle));
    };
    const canvas = {
        width: 1400,
        height: 600,
        getContext: () => ctx
    } as unknown as HTMLCanvasElement;
    const textId = Object.values(shapes).find((shape) => shape.type === 'text')!.id;
    const renderer = new CanvasRenderer(canvas, {
        getDocument: () => store.state.currentDocument,
        shapesOnly: true,
        includeScreenViews: true,
        getViews: () => store.state.currentDocument.screenViewGeometry,
        editingShapeId: () => textId,
        editingViewId: () => 'desktop'
    });

    renderer.renderNow();

    // Top-level screen fill is skipped in shapesOnly mode; both views' artwork still paints.
    expect(fills).toEqual(['#112233', '#ddeeff']);
    // 2 shapes per view minus 1 text-edited shape in 'desktop' = 3 drawn shapes.
    expect(renderer.lastDrawnCount).toBe(3);
    renderer.dispose();
});

it('falls back to full paint when an active canvas shape overlaps a placed Screen view', () => {
    const { store } = createTestStore();
    const { frames, shapes, shapesIds, dimensions, variables } = responsiveDocument();
    const dragged = createShape({
        type: 'rectangle',
        name: 'Dragged',
        order: 'z0',
        position: { x: 120, y: 120 },
        size: { width: 80, height: 80 },
        fill: '#ff0000'
    });
    Object.assign(store.state.currentDocument, {
        frames,
        shapes: { ...shapes, [dragged.id]: dragged },
        shapesIds: [...shapesIds, dragged.id],
        dimensions,
        variables
    });
    store.actions.setEditorReady();

    const mainCtx = createMockContext();
    const bufferCtx = createMockContext();
    const mainCanvas = {
        width: 1400,
        height: 600,
        getContext: () => mainCtx
    } as unknown as HTMLCanvasElement;
    const bufferCanvas = {
        width: 1400,
        height: 600,
        getContext: () => bufferCtx
    } as unknown as HTMLCanvasElement;
    const renderer = new CanvasRenderer(mainCanvas, {
        getDocument: () => store.state.currentDocument,
        shapesOnly: true,
        includeScreenViews: true,
        getViews: () => store.state.currentDocument.screenViewGeometry,
        getActiveShapeIds: () => new Set([dragged.id]),
        createOffscreenCanvas: () => bufferCanvas
    });

    renderer.renderNow();

    expect(renderer.lastRenderMode).toBe('full');
    renderer.dispose();
});

it('culls projected Screen view shapes outside the exposed pan strip', () => {
    const { store } = createTestStore();
    const shapes: Record<string, Shape> = {};
    const shapesIds: string[] = [];

    for (let i = 0; i < 20; i += 1) {
        const shape = createShape({
            id: `s${i}`,
            type: 'rectangle',
            name: `Card ${i}`,
            order: `a${String(i).padStart(2, '0')}`,
            parentFrameId: 'screen',
            position: { x: i * 100, y: 20 },
            size: { width: 80, height: 60 },
            fill: '#3b82f6'
        });
        shapes[shape.id] = shape;
        shapesIds.push(shape.id);
    }

    Object.assign(store.state.currentDocument, {
        frames: {
            screen: {
                id: 'screen',
                kind: 'screen',
                name: 'Wide',
                visible: true,
                locked: false,
                position: { x: 0, y: 0 },
                size: { width: 2000, height: 200 }
            },
            view: {
                id: 'view',
                kind: 'view',
                screenId: 'screen',
                name: 'Wide View',
                visible: true,
                locked: false,
                position: { x: 0, y: 0 },
                size: { width: 2000, height: 200 }
            }
        },
        shapes,
        shapesIds
    });
    store.actions.setEditorReady();

    const mainCtx = createMockContext();
    const bufferCtx = createMockContext();
    const mainCanvas = {
        width: 400,
        height: 200,
        getContext: () => mainCtx
    } as unknown as HTMLCanvasElement;
    const bufferCanvas = {
        width: 400,
        height: 200,
        getContext: () => bufferCtx
    } as unknown as HTMLCanvasElement;
    const renderer = new CanvasRenderer(mainCanvas, {
        getDocument: () => store.state.currentDocument,
        shapesOnly: true,
        includeScreenViews: true,
        getViews: () => store.state.currentDocument.screenViewGeometry,
        createOffscreenCanvas: () => bufferCanvas
    });

    // Initial viewport x=[0..400]: only the first 5 shapes (x=0..480 with cullPadding) draw.
    renderer.renderNow();
    expect(renderer.lastDrawnCount).toBeLessThan(8);

    // Pan left by 50px (exposing x=[400..450]): pan-blit draws only the ~1-2 shapes in that strip.
    store.state.currentDocument.camera.position.x = -50;
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('pan-blit');
    expect(renderer.lastDrawnCount).toBeLessThanOrEqual(2);
    renderer.dispose();
});

it('reuses offscreen static layer cache during active shape drags and rebuilds on invalidateStatic', () => {
    const { store } = createTestStore();
    const doc = store.state.currentDocument;
    doc.camera = { position: { x: 0, y: 0 }, scale: 1 };

    for (let i = 0; i < 20; i++) {
        const id = `r-${i}`;
        doc.shapes[id] = {
            id,
            type: 'rectangle',
            name: id,
            order: String(i).padStart(4, '0'),
            locked: false,
            visible: true,
            selected: i === 0,
            position: { x: (i % 5) * 60, y: Math.floor(i / 5) * 60 },
            size: { width: 40, height: 40 }
        };
        doc.shapesIds.push(id);
    }

    const mainCtx = createMockContext();
    const bufferCtx = createMockContext();
    const mainCanvas = {
        width: 400,
        height: 300,
        clientWidth: 400,
        clientHeight: 300,
        getContext: () => mainCtx
    } as unknown as HTMLCanvasElement;
    const bufferCanvas = {
        width: 0,
        height: 0,
        getContext: () => bufferCtx
    } as unknown as HTMLCanvasElement;

    const active = new Set<string>(['r-0']);
    const renderer = new CanvasRenderer(mainCanvas, {
        getDocument: () => doc,
        shapesOnly: true,
        getActiveShapeIds: () => active,
        createOffscreenCanvas: () => bufferCanvas
    });

    // First drag frame: populates buffer with 19 static shapes, blits buffer, draws 1 active shape.
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('static-cache');
    expect(renderer.lastDrawnCount).toBe(1);
    expect(bufferCtx.calls.filter((c) => c.method === 'rect')).toHaveLength(19);
    expect(mainCtx.calls.some((c) => c.method === 'drawImage')).toBe(true);

    // Second drag frame: moving active shape uses dirty-region repaint without touching the offscreen buffer.
    bufferCtx.calls.length = 0;
    mainCtx.calls.length = 0;
    const dragged = doc.shapes['r-0'];
    if (dragged.type !== 'rectangle') {
        throw new Error('Expected a rectangle');
    }

    dragged.position = { x: 15, y: 15 };
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('dirty-region');
    expect(renderer.lastDrawnCount).toBe(1);
    expect(bufferCtx.calls).toHaveLength(0);
    const dirtyBlits = mainCtx.calls.filter((c) => c.method === 'drawImage');
    expect(dirtyBlits).toHaveLength(1);
    // 9-arg sub-rect blit covering only the union of old (0..40) and new (15..55) bounds + margin.
    expect(dirtyBlits[0].args).toHaveLength(9);
    expect(Number(dirtyBlits[0].args[3])).toBeLessThan(100);
    expect(Number(dirtyBlits[0].args[4])).toBeLessThan(100);
    expect(mainCtx.calls.some((c) => c.method === 'clip')).toBe(true);

    // Crossing a higher shape must preserve drawing order, then resume with a full blit before dirty-region.
    dragged.position = { x: 45, y: 0 };
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('full');

    dragged.position = { x: 0, y: 0 };
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('static-cache');
    expect(bufferCtx.calls).toHaveLength(0);

    dragged.position = { x: 5, y: 5 };
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('dirty-region');
    expect(bufferCtx.calls).toHaveLength(0);

    dragged.position = { x: 0, y: 0 };

    // Explicitly invalidating static layer forces buffer rebuild on next frame.
    renderer.invalidateStatic();
    renderer.renderNow();
    expect(bufferCtx.calls.filter((c) => c.method === 'rect')).toHaveLength(19);

    // Selection order differs from painting order and can change between frames.
    active.clear();
    active.add('r-1');
    active.add('r-0');
    renderer.renderNow();
    mainCtx.calls.length = 0;
    bufferCtx.calls.length = 0;
    active.delete('r-1');
    active.add('r-1');
    renderer.renderNow();
    expect(bufferCtx.calls).toHaveLength(0);
    const clipIndex = mainCtx.calls.findIndex((c) => c.method === 'clip');
    const paintedRects = mainCtx.calls
        .slice(clipIndex + 1)
        .filter((c) => c.method === 'rect')
        .map((c) => c.args[0]);
    expect(paintedRects).toEqual([0, 60]);

    renderer.dispose();
});

function activeEdit(shape: Shape) {
    const { store } = createTestStore();
    const doc = store.state.currentDocument;
    doc.camera = { position: { x: 0, y: 0 }, scale: 1 };
    doc.shapes[shape.id] = shape;
    doc.shapesIds.push(shape.id);

    const mainCtx = createMockContext();
    const bufferCtx = createMockContext();
    const mainCanvas = {
        width: 400,
        height: 300,
        clientWidth: 400,
        clientHeight: 300,
        getContext: () => mainCtx
    } as unknown as HTMLCanvasElement;
    const bufferCanvas = {
        width: 0,
        height: 0,
        getContext: () => bufferCtx
    } as unknown as HTMLCanvasElement;

    const active = new Set<string>([shape.id]);
    const renderer = new CanvasRenderer(mainCanvas, {
        getDocument: () => doc,
        shapesOnly: true,
        getActiveShapeIds: () => active,
        createOffscreenCanvas: () => bufferCanvas
    });

    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('static-cache');

    mainCtx.calls.length = 0;

    return { renderer, mainCtx, doc };
}

const activeShape = {
    id: 'active',
    name: 'Active',
    order: '0000',
    locked: false,
    visible: true,
    selected: true
};

it('skips drawing in dirty-region mode when active shapes remain completely off-screen', () => {
    const { renderer, mainCtx, doc } = activeEdit({
        ...activeShape,
        type: 'rectangle',
        position: { x: 2000, y: 2000 },
        size: { width: 40, height: 40 }
    });
    const offscreen = doc.shapes[activeShape.id];
    assert(offscreen.type === 'rectangle');
    offscreen.position = { x: 2050, y: 2050 };

    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('dirty-region');
    expect(renderer.lastDrawnCount).toBe(0);
    expect(mainCtx.calls).toHaveLength(0);

    renderer.dispose();
});

it('clears the outer corners of a thick rotated rectangle', () => {
    const { renderer, mainCtx } = activeEdit({
        ...activeShape,
        type: 'rectangle',
        position: { x: 100, y: 100 },
        size: { width: 40, height: 40 },
        rotation: 45,
        borderWidth: 40
    });
    renderer.renderNow();

    const cleared = mainCtx.calls.find((call) => call.method === 'clearRect');
    expect(cleared?.args[0]).toBeLessThanOrEqual(120 - 40 * Math.SQRT2);
    renderer.dispose();
});

it('includes the miter at the tip of a thick arrow in the repaint', () => {
    const { renderer, mainCtx } = activeEdit({
        ...activeShape,
        type: 'line',
        start: { x: 100, y: 100 },
        end: { x: 180, y: 100 },
        arrow: true,
        borderWidth: 40
    });
    renderer.renderNow();

    const cleared = mainCtx.calls.find((call) => call.method === 'clearRect');
    expect(Number(cleared?.args[0]) + Number(cleared?.args[2])).toBeGreaterThanOrEqual(220);
    renderer.dispose();
});

it('restores the entire background when glyphs can overflow the text box', () => {
    const { renderer } = activeEdit({
        ...activeShape,
        type: 'text',
        position: { x: 100, y: 100 },
        value: 'Overflow',
        fontSize: 64,
        bounds: {
            topLeft: { x: 100, y: 50 },
            bottomRight: { x: 140, y: 110 },
            width: 40,
            height: 60
        }
    });
    renderer.renderNow();

    expect(renderer.lastRenderMode).toBe('static-cache');
    renderer.dispose();
});

it('uses incremental pan-blit on integer-pixel camera pan and skips unchanged frames', () => {
    const { store } = createTestStore();
    const doc = store.state.currentDocument;
    doc.camera = { position: { x: 0, y: 0 }, scale: 1 };

    // 10 columns spaced 50px apart (x = 0..450); viewport is 400x300.
    for (let i = 0; i < 10; i++) {
        const id = `col-${i}`;
        doc.shapes[id] = {
            id,
            type: 'rectangle',
            name: id,
            order: String(i).padStart(4, '0'),
            locked: false,
            visible: true,
            selected: false,
            position: { x: i * 50, y: 50 },
            size: { width: 30, height: 30 }
        };
        doc.shapesIds.push(id);
    }

    const mainCtx = createMockContext();
    const bufferCtx = createMockContext();
    const mainCanvas = {
        width: 400,
        height: 300,
        clientWidth: 400,
        clientHeight: 300,
        getContext: () => mainCtx
    } as unknown as HTMLCanvasElement;
    const bufferCanvas = {
        width: 0,
        height: 0,
        getContext: () => bufferCtx
    } as unknown as HTMLCanvasElement;

    const renderer = new CanvasRenderer(mainCanvas, {
        getDocument: () => doc,
        shapesOnly: true,
        cullPadding: 0,
        createOffscreenCanvas: () => bufferCanvas
    });

    // Initial full render draws 9 shapes in [0..400] (col-0..col-8; col-8's stroke touches x=400).
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('full');
    expect(renderer.lastDrawnCount).toBe(9);

    // Repeating render with identical camera & scene is a cached no-op.
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('cached');
    expect(renderer.lastDrawnCount).toBe(0);

    // Pan left by 20px (camera.position.x = -20 -> exposes world x = 400..420, which has 1 shape col-8).
    mainCtx.calls.length = 0;
    doc.camera.position.x = -20;
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('pan-blit');
    expect(renderer.lastDrawnCount).toBe(1);
    expect(mainCtx.calls.some((c) => c.method === 'drawImage' && c.args[1] === -20)).toBe(true);
    expect(mainCtx.calls.some((c) => c.method === 'clip')).toBe(true);

    // Zooming falls back cleanly to a full repaint.
    doc.camera.scale = 2;
    renderer.renderNow();
    expect(renderer.lastRenderMode).toBe('full');

    renderer.dispose();
});

it('repaints whole backing pixels along both exposed edges at fractional display scale', () => {
    const { store } = createTestStore();
    const doc = store.state.currentDocument;
    doc.camera = { position: { x: 0, y: 0 }, scale: 1 };
    const ctx = createMockContext();
    const canvas = {
        clientWidth: 401,
        clientHeight: 303,
        getContext: () => ctx
    } as unknown as HTMLCanvasElement;
    const buffer = createMockContext();
    vi.stubGlobal('window', { devicePixelRatio: 1.25 });
    try {
        const renderer = new CanvasRenderer(canvas, {
            getDocument: () => doc,
            shapesOnly: true,
            createOffscreenCanvas: () =>
                ({ getContext: () => buffer }) as unknown as HTMLCanvasElement
        });
        renderer.renderNow();
        doc.camera.position = { x: -4, y: -8 };
        renderer.renderNow();
        expect(renderer.lastRenderMode).toBe('pan-blit');
        expect(ctx.calls.filter((c) => c.method === 'rect').map((c) => c.args)).toEqual([
            [496, 0, 5, 379],
            [0, 369, 496, 10]
        ]);
        renderer.dispose();
    } finally {
        vi.unstubAllGlobals();
    }
});
