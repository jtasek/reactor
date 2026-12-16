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
