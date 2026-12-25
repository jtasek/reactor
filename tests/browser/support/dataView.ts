import type { Locator } from '@playwright/test';

/** Creates an entity from the sidebar + button and renames it inline. */
export async function addDataEntity(panel: Locator, name: string) {
    await panel.getByRole('button', { name: 'Add entity', exact: true }).click();
    const input = panel.getByRole('textbox', { name: 'Entity name', exact: true });
    await input.fill(name);
    await input.press('Enter');
}

/** Shows one of the Data View's Records, Fields and Rules sections. */
export const showDataTab = (panel: Locator, name: 'Records' | 'Fields' | 'Rules') =>
    panel.getByRole('tab', { name: new RegExp(`^${name}`) }).click();
