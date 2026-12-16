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
