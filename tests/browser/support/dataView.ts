import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the Data page and waits for its editor. */
export async function openData(page: Page) {
    await page.goto('/data');
    await expect(page.getByRole('region', { name: 'Data', exact: true })).toBeVisible();
}

/** Waits until the Data page says the document is saved. */
export const expectSaved = (page: Page) =>
    expect(page.getByRole('status').filter({ hasText: /^Saved$/ })).toBeVisible();

/** Creates an entity from the sidebar + button and renames it inline. */
export async function addDataEntity(panel: Locator, name: string) {
    await panel.getByRole('button', { name: 'Add entity', exact: true }).click();
    const input = panel.getByRole('textbox', { name: 'Entity name', exact: true });
    await input.fill(name);
    await input.press('Enter');
}

/** Shows one of the Data View's Records, Fields and Rules sections. */
export async function showDataTab(panel: Locator, name: 'Records' | 'Fields' | 'Rules') {
    if (name === 'Records') {
        await expect(panel.getByRole('button', { name: 'Add record', exact: true })).toBeVisible();

        return;
    }
    await panel.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
}
