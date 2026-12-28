import { expect, test } from '@playwright/test';

test('? lists the shortcuts, with a search', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('svg#surface')).toBeVisible();
    await page.keyboard.press('Shift+?');

    const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(list.getByLabel('Search shortcuts')).toBeFocused();
    await expect(list.getByText('Zoom to fit')).toBeAttached();
    await page.keyboard.type('rect');
    await expect(list.getByRole('term')).toHaveText(['Rectangle']);
    await expect(list.getByRole('definition')).toHaveText(['R']);

    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
});
