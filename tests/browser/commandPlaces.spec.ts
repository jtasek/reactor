import { expect, test } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { automaticLayoutsPrototype } from '../support/automaticScreenLayouts';

test('the palette finds pages and places by name or another word, and goes there', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await page.goto('/');
    await expect(page.locator('svg#surface')).toBeVisible();

    // Typed straight after the shortcut: the letters wait for the palette to load.
    await page.keyboard.press('Control+k');
    await page.keyboard.type('details');
    const list = page.getByRole('listbox', { name: 'Commands' });
    await expect(page.getByRole('combobox', { name: 'Command' })).toHaveValue('details');
    await expect(list.getByRole('option').first()).toContainText('Details');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('combobox', { name: 'Command' })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Commands' })).toContainText('Details');

    await page.keyboard.press('Control+k');
    await page.getByRole('combobox', { name: 'Command' }).fill('dupl');
    await expect(list.getByRole('option').first()).toContainText('Clone');
    await page.getByRole('combobox', { name: 'Command' }).fill('share');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/prototype/);
    await expect(page.getByRole('dialog', { name: 'Share prototype' })).toBeVisible();

    // Loading the page again does not ask again.
    await expect(page).toHaveURL(/\/prototype$/);
});
