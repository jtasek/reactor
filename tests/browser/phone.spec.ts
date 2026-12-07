import { expect, test, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { automaticLayoutsPrototype } from '../support/automaticScreenLayouts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function seed(page: Page) {
    const document = automaticLayoutsPrototype();
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => {
        if (!sessionStorage.getItem('seeded')) {
            sessionStorage.setItem('seeded', 'yes');
            localStorage.setItem('reactor', raw);
        }
    }, JSON.stringify(saved));
}

test('the editor offers the prototype and Documents on a phone', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await expect(
        page.getByRole('heading', { name: 'Editing works best on a computer' })
    ).toBeVisible();
    await expect(page.locator('svg#surface')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/phone-editor.png' });

    await page.getByRole('button', { name: 'Play prototype', exact: true }).click();
    await expect(page).toHaveURL(/\/prototype$/);
    const controls = page.getByRole('group', { name: 'Prototype controls' });
    await expect(controls.getByRole('combobox', { name: 'Page', exact: true })).toBeEnabled();
    const tops = await controls
        .locator(':scope > *')
        .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
    expect(tops.length).toBeGreaterThan(2);
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
    );
    await page.screenshot({ path: 'test-results/phone-prototype.png' });
    await controls.getByRole('button', { name: 'Device', exact: true }).click();
    const menu = (await page.getByRole('dialog', { name: 'Device' }).boundingBox())!;
    expect(menu.x).toBeGreaterThanOrEqual(0);
    expect(menu.x + menu.width).toBeLessThanOrEqual(390);

    await page.goto('/');
    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    await expect(page).toHaveURL(/\/documents$/);
});

test('Edit anyway opens the editor for the rest of the visit', async ({ page }) => {
    await seed(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Edit anyway', exact: true }).click();
    await expect(page.locator('svg#surface')).toBeVisible();
    await page.reload();
    await expect(page.locator('svg#surface')).toBeVisible();
});
