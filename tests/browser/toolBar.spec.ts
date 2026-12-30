import { expect, test } from '@playwright/test';
import { drawRect, openEditor, pointer, selectTool, shapes } from './support/editor';

test('similar tools share a button that keeps the one last used', async ({ page }) => {
    await openEditor(page);
    const tools = page.getByRole('list', { name: 'Tools' });
    const pressed = tools.getByRole('button', { pressed: true });
    const more = tools.getByRole('button', { name: 'Choose Select, Move' });
    const pressedBox = (await pressed.boundingBox())!;
    const moreBox = (await more.boundingBox())!;
    expect(moreBox.x).toBeGreaterThanOrEqual(pressedBox.x + pressedBox.width);

    await more.click();
    const menu = page.getByRole('menu', { name: 'Choose Select, Move' });

    await expect(menu.getByRole('menuitemradio', { name: /Select/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();
    await expect(pressed).toHaveAttribute('title', 'Move the selected shapes');

    await page.keyboard.press('r');
    await expect(pressed).toHaveAttribute('title', 'Draws a rectangle or square');
    await tools.getByRole('button', { name: 'Move the selected shapes', exact: true }).click();
    await expect(pressed).toHaveAttribute('title', 'Move the selected shapes');

    // A tool chosen by its shortcut takes the button too.
    await page.keyboard.press('v');
    await page.keyboard.press('r');
    await expect(
        tools.getByRole('button', { name: 'Selects shapes and groups', exact: true })
    ).toBeVisible();
});

test('Shift draws a rectangle with equal sides', async ({ page }) => {
    await openEditor(page);
    await selectTool(page, 'Draws a rectangle or square');
    await pointer(page, 'pointerdown', { x: 300, y: 300 });
    await page.keyboard.down('Shift');
    await pointer(page, 'pointermove', { x: 260, y: 220 });
    await pointer(page, 'pointerup', { x: 260, y: 220 });
    await page.keyboard.up('Shift');

    const rect = shapes(page).first().locator('rect[data-cy]');

    await expect(rect).toHaveAttribute('width', '80');
    await expect(rect).toHaveAttribute('height', '80');
    await expect(rect).toHaveAttribute('x', '220');
    await expect(rect).toHaveAttribute('y', '220');
});

test('the zoom menu keeps both grid styles available', async ({ page }) => {
    await openEditor(page);
    const grid = page.locator('#canvas-grid');
    await expect(grid.locator('circle')).toHaveCount(1);
    await page.getByRole('button', { name: 'Zoom 100%' }).click();
    await page.getByRole('checkbox', { name: 'Grid lines' }).check();
    await expect(grid.locator('path')).toHaveCount(1);
    await page.getByRole('button', { name: '50%', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Zoom 50%' })).toBeVisible();
    await expect(page.locator('#camera')).toHaveAttribute('transform', /scale\(0\.5\)/);
});

test('the zoom slider preserves a preset between keyboard steps', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Zoom 100%' }).click();
    await page.getByRole('button', { name: '25%', exact: true }).click();
    await page.getByRole('button', { name: 'Zoom 25%' }).click();

    const slider = page.getByRole('slider', { name: 'Zoom level' });

    await expect(slider).toHaveValue('0.25');
    await slider.press('ArrowRight');
    await expect(slider).toHaveValue('0.35');
    await expect(page.getByRole('button', { name: 'Zoom 35%' })).toBeVisible();
});

test('Fit keeps artwork between docked panels and zoom clear of drawing tools', async ({
    page
}) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await openEditor(page, ['Explorer', 'Inspector']);
    await page.getByRole('button', { name: 'More panels' }).click();
    await drawRect(page, { x: 420, y: 300 }, { x: 800, y: 400 });
    const pill = page.getByRole('group', { name: 'Canvas zoom' });
    await pill.getByRole('button', { name: 'Zoom 100%' }).click();
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const rect = (await shapes(page).locator('rect[data-cy]').boundingBox())!;
    const left = (await page.locator('[data-panel="explorer"]').boundingBox())!;
    const right = (await page.locator('[data-panel="inspector"]').boundingBox())!;
    expect(rect.width).toBeGreaterThan(380);
    expect(rect.x).toBeGreaterThan(left.x + left.width);
    expect(rect.x + rect.width).toBeLessThan(right.x);
    for (const width of [1280, 700, 320]) {
        await page.setViewportSize({ width, height: 820 });
        const tools = (await page.getByRole('list', { name: 'Tools' }).boundingBox())!;
        const zoom = (await pill.boundingBox())!;
        expect(tools.x + tools.width).toBeLessThanOrEqual(zoom.x);
        expect(zoom.x + zoom.width).toBeGreaterThanOrEqual(width - 16);
        expect(zoom.y + zoom.height).toBeLessThanOrEqual(795);
    }

    await pill.getByRole('button', { name: /^Zoom .*%$/ }).click();
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const narrow = (await shapes(page).locator('rect[data-cy]').boundingBox())!;
    expect(narrow.width).toBeGreaterThan(150);
    expect(narrow.x + narrow.width).toBeLessThan(320);
    const inspector = (await page.locator('[data-panel="inspector"]').boundingBox())!;
    expect(narrow.y).toBeGreaterThan(inspector.y + inspector.height);
});
