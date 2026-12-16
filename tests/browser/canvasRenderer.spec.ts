import { expect, test } from '@playwright/test';
import { drawRect, pointer, shapes } from './support/editor';

test('hybrid canvas renderer paints unselected shapes on <canvas> while R-tree hit-testing and marquee selection work', async ({
    page
}) => {
    await page.goto('/?renderer=canvas');
    const surface = page.locator('svg#surface');
    const canvas = page.locator('canvas');

    await expect(surface).toBeVisible();
    await expect(canvas).toBeVisible();

    await page.getByRole('button', { name: 'More panels' }).click();
    await page.getByRole('checkbox', { name: 'Inspector', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: 'Explorer', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: 'Toolbar', exact: true }).check();

    // Draw two rectangles on the canvas.
    await drawRect(page, { x: 180, y: 180 }, { x: 260, y: 260 });
    await drawRect(page, { x: 320, y: 180 }, { x: 400, y: 260 });

    // Deselect by clicking empty canvas; unselected shapes have zero SVG DOM nodes in #shapes.
    await pointer(page, 'pointerdown', { x: 50, y: 50 });
    await pointer(page, 'pointerup', { x: 50, y: 50 });
    await expect(shapes(page)).toHaveCount(0);

    // Click the first rectangle (R-tree hit-test with no SVG DOM node) -> selects it.
    await pointer(page, 'pointerdown', { x: 220, y: 220 });
    await pointer(page, 'pointerup', { x: 220, y: 220 });
    await expect(shapes(page)).toHaveCount(1);

    // Marquee-select across both rectangles -> both become selected.
    await pointer(page, 'pointerdown', { x: 150, y: 150 });
    await pointer(page, 'pointermove', { x: 430, y: 290 });
    await pointer(page, 'pointerup', { x: 430, y: 290 });
    await expect(shapes(page)).toHaveCount(2);
});
