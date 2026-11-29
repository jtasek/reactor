import type { Page } from '@playwright/test';

export async function viewTask(page: Page, name: string) {
    await page.getByRole('button', { name: 'Screen view actions', exact: true }).click();
    await page
        .getByRole('menu', { name: 'Screen view actions' })
        .getByRole('menuitem', { name, exact: true })
        .click();

    return page.getByRole('dialog');
}

export async function removeView(page: Page) {
    const dialog = await viewTask(page, 'Remove view…');
    await dialog.getByRole('button', { name: 'Remove view', exact: true }).click();
}

export async function addViewAtSize(page: Page, label: string) {
    const dialog = await viewTask(page, 'Add view…');
    await dialog.getByLabel('View name', { exact: true }).fill(label.split(' · ')[0]);
    await dialog.getByLabel('Size', { exact: true }).selectOption({ label });
    await dialog.getByRole('button', { name: 'Add view', exact: true }).click();
}
