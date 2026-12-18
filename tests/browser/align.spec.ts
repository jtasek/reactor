import { expect, test } from '@playwright/test';
import { drawRect, openEditor, pointer, shapes } from './support/editor';

test('the inspector aligns and spaces the selection, which its keys do too', async ({ page }) => {
    await openEditor(page, ['Inspector']);
    await drawRect(page, { x: 300, y: 100 }, { x: 340, y: 140 });
    await drawRect(page, { x: 400, y: 200 }, { x: 460, y: 260 });

    const align = page.getByRole('toolbar', { name: 'Align menu' });
    const space = page.getByRole('toolbar', { name: 'Space menu' });

    // One shape is not enough to align.
    await expect(align).toHaveCount(0);

    await pointer(page, 'pointerdown', { x: 280, y: 80 });
    await pointer(page, 'pointermove', { x: 480, y: 280 });
    await pointer(page, 'pointerup', { x: 480, y: 280 });

    const rects = shapes(page).locator('rect[data-cy]');

    await page.keyboard.press('Shift+A');
    await expect(rects.nth(1)).toHaveAttribute('x', '300');

    await align.getByRole('button', { name: 'Align bottom', exact: true }).click();
    await expect(rects.nth(0)).toHaveAttribute('y', '220');
    await expect(rects.nth(1)).toHaveAttribute('y', '200');

    const commands = page.getByRole('list', { name: 'Commands' });
    await expect(commands).toContainText('2 selected');
    await expect(commands.getByRole('button', { name: 'Align center', exact: true })).toBeEnabled();

    // Spacing takes three items.
    await expect(
        space.getByRole('button', { name: 'Space between horizontally', exact: true })
    ).toBeDisabled();
    await expect(commands.getByRole('button', { name: /^Space / })).toHaveCount(0);
});

test('alignment and spacing show distinct icons without loading sprites', async ({ page }) => {
    const spriteRequests: string[] = [];
    page.on('request', (request) => {
        if (request.url().includes('/icons/svg-sprite-')) {
            spriteRequests.push(request.url());
        }
    });
    await openEditor(page, ['Inspector']);
    await drawRect(page, { x: 300, y: 100 }, { x: 340, y: 140 });
    await drawRect(page, { x: 400, y: 200 }, { x: 460, y: 260 });
    await pointer(page, 'pointerdown', { x: 280, y: 80 });
    await pointer(page, 'pointermove', { x: 480, y: 280 });
    await pointer(page, 'pointerup', { x: 480, y: 280 });

    const align = page.getByRole('toolbar', { name: 'Align menu' });
    await expect(align.locator('button svg.lucide')).toHaveCount(6);
    const space = page.getByRole('toolbar', { name: 'Space menu' });
    for (const axis of ['horizontally', 'vertically']) {
        const between = space
            .getByRole('button', { name: `Space between ${axis}`, exact: true })
            .locator('svg');
        const centers = space
            .getByRole('button', { name: `Space equally ${axis}`, exact: true })
            .locator('svg');

        await expect(between).toBeVisible();
        await expect(centers).toBeVisible();
        expect(await between.innerHTML()).not.toBe(await centers.innerHTML());
        await expect(between).toHaveAttribute('aria-hidden', 'true');
    }
    expect(spriteRequests).toEqual([]);
});
