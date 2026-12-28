import { expect, test } from '@playwright/test';
import { addDataEntity, openData, expectSaved } from './support/dataView';

test('drags an entity on the data map, keeps its place after reload, zooms and lays out again', async ({
    page
}) => {
    await openData(page);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    for (const name of ['Companies', 'Customers']) {
        await addDataEntity(panel, name);
    }
    const map = panel.getByRole('group', { name: 'Data model map' });
    const header = map.getByRole('button', { name: 'Show Customers', exact: true });
    const card = header.locator('..');
    const before = await card.evaluate((element) => (element as HTMLElement).style.left);

    const box = (await header.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 60, box.y + box.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    await expect
        .poll(() => card.evaluate((element) => (element as HTMLElement).style.left))
        .not.toBe(before);
    const moved = await card.evaluate((element) => (element as HTMLElement).style.left);
    const autoLayout = page.getByRole('button', { name: 'Auto layout', exact: true });
    await expect(autoLayout).toBeEnabled();

    await header.focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect
        .poll(() => card.evaluate((element) => parseFloat((element as HTMLElement).style.left)))
        .toBe(parseFloat(moved) + 16);

    await expectSaved(page);
    await page.reload();
    await openData(page);
    await expect
        .poll(() => card.evaluate((element) => parseFloat((element as HTMLElement).style.left)))
        .toBe(parseFloat(moved) + 16);

    const zoom = page.getByRole('group', { name: 'Map zoom' });
    await zoom.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await zoom.getByRole('button', { name: 'Zoom 90%', exact: true }).click();
    await zoom.getByRole('button', { name: '100%', exact: true }).click();
    await expect(zoom.getByRole('button', { name: 'Zoom 100%', exact: true })).toBeVisible();

    await autoLayout.click();
    await expect
        .poll(() => card.evaluate((element) => (element as HTMLElement).style.left))
        .toBe(before);
    await expect(autoLayout).toBeDisabled();
});
