import { createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { expect, test } from '@playwright/test';
import { drawRect, openEditor, pointer, shapes } from './support/editor';

test('hybrid canvas renderer paints unselected shapes on <canvas> while R-tree hit-testing and marquee selection work', async ({
    page
}) => {
    await openEditor(page, [], { canvasBacked: true });
    const canvas = page.locator('canvas');
    await expect(canvas).toBeVisible();

    await drawRect(page, { x: 180, y: 180 }, { x: 260, y: 260 });
    await drawRect(page, { x: 320, y: 180 }, { x: 400, y: 260 });

    // Deselect by clicking empty canvas; unselected shapes have zero SVG DOM nodes in #shapes.
    await pointer(page, 'pointerdown', { x: 50, y: 50 });
    await pointer(page, 'pointerup', { x: 50, y: 50 });
    await expect(shapes(page)).toHaveCount(0);

    // A visible canvas element alone does not prove that the artwork was painted.
    await expect
        .poll(() =>
            canvas.evaluate((element: HTMLCanvasElement) => {
                const scale = element.width / element.clientWidth;
                const ctx = element.getContext('2d')!;

                return [180, 320].every(
                    (x) => ctx.getImageData(x * scale, 220 * scale, 1, 1).data[3] > 0
                );
            })
        )
        .toBe(true);

    // Click the first rectangle (R-tree hit-test with no SVG DOM node) -> selects it.
    await pointer(page, 'pointerdown', { x: 220, y: 220 });
    await pointer(page, 'pointerup', { x: 220, y: 220 });
    await expect(shapes(page)).toHaveCount(1);

    // Marquee-select across both rectangles -> both become selected.
    await pointer(page, 'pointerdown', { x: 150, y: 150 });
    await pointer(page, 'pointermove', { x: 430, y: 290 });
    await pointer(page, 'pointerup', { x: 430, y: 290 });
    await expect(shapes(page)).toHaveCount(2);
    await expect(shapes(page).first().locator('rect').first()).toHaveAttribute('x', '180');
    await expect(shapes(page).last().locator('rect').first()).toHaveAttribute('x', '320');
});

test('Canvas keeps artwork above frame fills and shows hover without repainting the shape in SVG', async ({
    page
}) => {
    const box = createShape({
        type: 'rectangle',
        name: 'Box',
        order: 'a0',
        position: { x: 400, y: 240 },
        size: { width: 80, height: 80 },
        parentFrameId: 'frame',
        selected: false
    });
    const document = createDocument({
        camera: { scale: 1.5, position: { x: -100, y: -60 } },
        frames: {
            frame: {
                id: 'frame',
                name: 'Frame',
                visible: true,
                locked: false,
                fill: '#ffffff',
                position: { x: 350, y: 200 },
                size: { width: 200, height: 200 }
            }
        },
        shapes: { [box.id]: box }
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await openEditor(page, [], { canvasBacked: true });
    // The camera moves the left edge to x=500 and the center to (560, 360).
    await page.mouse.move(560, 360);
    await expect(shapes(page)).toHaveCount(1);
    await expect(shapes(page).locator('[data-guide-outline]')).toHaveCSS('opacity', '0');
    const canvas = page.locator('#frame-grips ~ foreignObject canvas');
    const surface = (await page.locator('svg#surface').boundingBox())!;
    const bounds = (await canvas.boundingBox())!;
    for (const key of ['x', 'y', 'width', 'height'] as const) {
        expect(bounds[key]).toBeCloseTo(surface[key]);
    }

    await expect
        .poll(() =>
            canvas.evaluate((element: HTMLCanvasElement) => {
                const scale = element.width / element.clientWidth;
                const alpha = (x: number) =>
                    element.getContext('2d')!.getImageData(x * scale, 360 * scale, 1, 1).data[3];

                // Only the artwork belongs on Canvas. The opaque frame fill belongs below it.
                return alpha(500) > 0 && alpha(480) === 0;
            })
        )
        .toBe(true);
    await page.mouse.move(800, 400);
    await expect(shapes(page)).toHaveCount(0);
});

test('dragging a lower shape preserves the foreground and commits even between frames', async ({
    page
}) => {
    const shapes = ['#ff0000', '#0000ff'].map((fill, index) =>
        createShape({
            type: 'rectangle',
            name: fill,
            fill,
            order: `a${index}`,
            position: { x: 400 + index * 120, y: 240 },
            size: { width: 100, height: 100 },
            selected: false
        })
    );
    const doc = createDocument({ shapes: Object.fromEntries(shapes.map((s) => [s.id, s])) });
    const saved = serializePersistedState({
        currentDocumentId: doc.id,
        documents: { [doc.id]: doc }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await openEditor(page, [], { canvasBacked: true });
    const pixel = (x: number) =>
        page.locator('canvas').evaluate((canvas: HTMLCanvasElement, x) => {
            const dpr = canvas.width / canvas.clientWidth;
            return Array.from(canvas.getContext('2d')!.getImageData(x * dpr, 290 * dpr, 1, 1).data);
        }, x);
    const red = [255, 0, 0, 255];
    const blue = [0, 0, 255, 255];
    await expect.poll(() => pixel(450)).toEqual(red);
    await pointer(page, 'pointerdown', { x: 450, y: 290 });
    await pointer(page, 'pointermove', { x: 530, y: 290 });
    await expect.poll(() => pixel(505)).toEqual(red);
    await expect.poll(() => pixel(550)).toEqual(blue);
    await pointer(page, 'pointerup', { x: 530, y: 290 });
    await expect.poll(() => pixel(550)).toEqual(blue);
    await page.locator('svg#surface').evaluate((surface) => {
        const rect = surface.getBoundingClientRect();
        for (const [type, x] of [
            ['pointerdown', 505],
            ['pointermove', 365],
            ['pointerup', 365]
        ] as const) {
            surface.dispatchEvent(
                new PointerEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    pointerId: 1,
                    pointerType: 'mouse',
                    isPrimary: true,
                    button: 0,
                    buttons: type === 'pointerup' ? 0 : 1,
                    clientX: rect.x + x,
                    clientY: rect.y + 290
                })
            );
        }
    });
    await expect.poll(() => pixel(365)).toEqual(red);
    await expect.poll(() => pixel(505)).toEqual([0, 0, 0, 0]);
});

test('paints Screen view artwork on <canvas> without duplicate SVG shapes and keeps selection overlays', async ({
    page
}) => {
    const box = createShape({
        type: 'rectangle',
        name: 'Card',
        fill: '#2266dd',
        order: 'a0',
        position: { x: 40, y: 40 },
        size: { width: 100, height: 80 },
        parentFrameId: 'screen',
        selected: false
    });
    const doc = createDocument({
        frames: {
            screen: {
                id: 'screen',
                kind: 'screen',
                name: 'Home',
                visible: true,
                locked: false,
                fill: '#ffffff',
                position: { x: 0, y: 0 },
                size: { width: 320, height: 240 }
            },
            view: {
                id: 'view',
                kind: 'view',
                screenId: 'screen',
                name: 'Desktop',
                visible: true,
                locked: false,
                position: { x: 300, y: 160 },
                size: { width: 320, height: 240 }
            }
        },
        shapes: { [box.id]: box }
    });
    const saved = serializePersistedState({
        currentDocumentId: doc.id,
        documents: { [doc.id]: doc }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await openEditor(page, [], { canvasBacked: true });

    const pixel = (x: number, y: number) =>
        page.locator('canvas').evaluate(
            (canvas: HTMLCanvasElement, point) => {
                const dpr = canvas.width / canvas.clientWidth;

                return Array.from(
                    canvas.getContext('2d')!.getImageData(point.x * dpr, point.y * dpr, 1, 1).data
                );
            },
            { x, y }
        );
    const blue = [34, 102, 221, 255];

    const projected = page.locator('#screen-views > [data-screen-view="view"] > g[data-shape-id]');

    // Unselected projected shape is painted on Canvas2D with zero SVG shape nodes in #screen-views.
    await expect(projected).toHaveCount(0);
    await expect.poll(() => pixel(390, 240)).toEqual(blue);

    const surface = (await page.locator('svg#surface').boundingBox())!;

    // Clicking the shape inside the Screen view mounts only its selection overlay (no artwork SVG).
    await page.mouse.click(surface.x + 390, surface.y + 240);
    await expect(projected).toHaveCount(1);
    await expect(page.locator('#screen-views [data-guide-outline]')).toHaveCount(0);

    // Dragging the shape inside the Screen view repaints Canvas2D at the new location.
    await page.mouse.move(surface.x + 390, surface.y + 240);
    await page.mouse.down();
    await page.mouse.move(surface.x + 470, surface.y + 240);
    await page.mouse.up();
    await expect.poll(() => pixel(470, 240)).toEqual(blue);
    await expect.poll(() => pixel(350, 240)).toEqual([0, 0, 0, 0]);
});
