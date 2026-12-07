import { expect, test } from '@playwright/test';
import { commandMenuItem, drawRect, openEditor, shapes } from './support/editor';

test('reset document asks for confirmation before clearing the current document', async ({
    page
}) => {
    // Wide enough for the whole command bar.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openEditor(page);
    await drawRect(page, { x: 300, y: 100 }, { x: 360, y: 160 });
    await expect(shapes(page)).toHaveCount(1);

    const reset = page
        .getByRole('list', { name: 'Commands', exact: true })
        .getByRole('button', { name: 'Reset document', exact: true });
    await expect(reset.locator('svg.lucide-trash-2')).toBeVisible();
    await reset.click();
    const dialog = page.getByRole('dialog', { name: 'Reset document?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await expect(dialog).toContainText('All shapes, layers, and other content will be removed.');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Reset document', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    expect(await dialog.evaluate((element) => element.matches(':modal'))).toBe(true);

    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(shapes(page)).toHaveCount(1);
    await expect(reset).toBeFocused();

    await reset.click();
    await page
        .getByRole('dialog', { name: 'Reset document?' })
        .getByRole('button', { name: 'Reset document', exact: true })
        .click();
    await expect(shapes(page)).toHaveCount(0);
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await expect(page.locator('svg#surface')).toBeVisible();
    await expect(shapes(page)).toHaveCount(0);
});

test('the command line requests the same confirmation', async ({ page }) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('reset document');
    await input.press('Enter');
    await expect(page.getByRole('dialog', { name: 'Reset document?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Reset document?' })).toHaveCount(0);
});

test('the More commands menu also asks for confirmation and Escape cancels', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'More commands', exact: true }).click();
    const reset = commandMenuItem(page, 'Reset document');
    await expect(reset.locator('svg.lucide-trash-2')).toBeVisible();
    await reset.click();
    await expect(page.getByRole('dialog', { name: 'Reset document?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Reset document?' })).toHaveCount(0);
});
