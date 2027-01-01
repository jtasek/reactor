import { expect, test, type Page } from '@playwright/test';
import { addDataEntity, openData } from './support/dataView';

const data = (page: Page) => page.getByRole('region', { name: 'Data', exact: true });

async function addField(page: Page, name: string) {
    await data(page).getByLabel('Field name', { exact: true }).fill(name);
    await data(page).getByRole('button', { name: 'Add field', exact: true }).click();
}

test('a floating Data panel follows the pointer and stays inside the window', async ({ page }) => {
    await openData(page);
    await addDataEntity(data(page), 'Customers');
    const inspector = page.locator('[data-panel="dataInspector"]');
    const header = data(page).getByRole('button', { name: /^Move Inspector/ });
    const from = (await header.boundingBox())!;

    await page.mouse.move(from.x + 40, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(640, 200, { steps: 5 });
    const held = (await inspector.boundingBox())!;
    expect(Math.round(held.x)).toBe(600);
    expect(Math.round(held.y)).toBe(190);
    await page.mouse.up();
    const dropped = (await inspector.boundingBox())!;
    expect(Math.round(dropped.x)).toBe(600);
    expect(dropped.y).toBeLessThanOrEqual(190);
    expect(dropped.y + dropped.height).toBeLessThanOrEqual(page.viewportSize()!.height);
});

test('closing a Data panel leaves the focus on its toggle, and problems stay in view', async ({
    page
}) => {
    await openData(page);
    const panel = data(page);
    await expect(panel.getByRole('button', { name: 'Close Explorer', exact: true })).toHaveCount(0);
    await addDataEntity(panel, 'Companies');
    await addDataEntity(panel, 'Customers');

    await panel.getByRole('button', { name: 'Close Inspector', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Inspector', exact: true })).toBeFocused();

    const card = panel.getByRole('button', { name: 'Show Customers', exact: true });
    await card.dblclick();
    const input = panel.getByLabel('Rename Customers', { exact: true });
    await input.fill('Companies');
    await input.press('Enter');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(panel.getByText('This name is already in use.')).toBeVisible();

    await input.fill('Big clients');
    await input.press('Enter');
    await expect(
        panel.getByRole('button', { name: 'Show Big clients', exact: true })
    ).toBeFocused();
    await expect(panel.getByText('This name is already in use.')).toHaveCount(0);
});

test('fields are dragged into another order in the Explorer and on the map', async ({ page }) => {
    await openData(page);
    const panel = data(page);
    await addDataEntity(panel, 'Customers');
    for (const name of ['One', 'Two', 'Three']) {
        await addField(page, name);
    }
    const map = panel.getByRole('group', { name: 'Data model map' });
    const names = map.getByRole('button', { name: /^Customers field / });
    const order = () =>
        names.evaluateAll((rows) =>
            rows.map((row) => row.getAttribute('aria-label')!.replace('Customers field ', ''))
        );
    const row = (name: string) =>
        panel.getByRole('treeitem', { name, exact: true }).getByRole('button');

    await row('Three').dragTo(row('One'), { targetPosition: { x: 40, y: 3 } });
    await expect.poll(order).toEqual(['Three', 'One', 'Two']);

    await names.nth(0).dragTo(names.nth(2), { targetPosition: { x: 40, y: 22 } });
    await expect.poll(order).toEqual(['One', 'Two', 'Three']);
});

test('the map fills the page under the docked panels, and Fit uses what they leave open', async ({
    page
}) => {
    await openData(page);
    const panel = data(page);
    const entities = panel.getByRole('navigation', { name: 'Entities', exact: true });
    await expect(entities.getByText('No entities yet', { exact: true })).toBeVisible();
    for (const name of ['Customers', 'Invoices', 'Orders', 'Products', 'Suppliers']) {
        await addDataEntity(panel, name);
        await addField(page, 'Name');
    }
    await expect(entities.getByText('No entities yet')).toHaveCount(0);

    const map = panel.getByRole('group', { name: 'Data model map' });
    expect(await map.boundingBox()).toEqual(await panel.boundingBox());

    const zoom = page.getByRole('group', { name: 'Map zoom' });
    await zoom.getByRole('button', { name: 'Zoom 100%', exact: true }).click();
    await zoom.getByRole('button', { name: /fit/i }).click();
    const records = (await page.locator('[data-panel="dataRecords"]').boundingBox())!;
    const last = map.getByRole('button', { name: 'Add field to Suppliers', exact: true });
    await expect
        .poll(async () => {
            const box = (await last.boundingBox())!;

            return box.y + box.height;
        })
        .toBeLessThanOrEqual(records.y);
});

test('the end of a tall entity scrolls clear of the Records panel and the zoom buttons', async ({
    page
}) => {
    await openData(page);
    const panel = data(page);
    await addDataEntity(panel, 'Customers');
    for (let index = 1; index <= 16; index++) {
        await addField(page, `Field ${index}`);
    }
    const map = panel.getByRole('group', { name: 'Data model map' });
    await map.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    const last = (await map
        .getByRole('button', { name: 'Customers field Field 16', exact: true })
        .boundingBox())!;
    const records = (await page.locator('[data-panel="dataRecords"]').boundingBox())!;

    expect(last.y + last.height).toBeLessThanOrEqual(records.y);

    await page
        .getByRole('group', { name: 'Panels', exact: true })
        .getByRole('button', { name: 'Records', exact: true })
        .click();
    await map.evaluate((element) => element.scrollTo(0, element.scrollHeight));
    const add = (await map
        .getByRole('button', { name: 'Add field to Customers', exact: true })
        .boundingBox())!;
    const zoom = (await page.getByRole('group', { name: 'Map zoom' }).boundingBox())!;

    expect(add.y + add.height).toBeLessThanOrEqual(zoom.y);
});

test('a narrow window lists the entities, records and fields one after another', async ({
    page
}) => {
    await page.setViewportSize({ width: 620, height: 800 });
    await openData(page);
    const panel = data(page);
    await addDataEntity(panel, 'Customers');
    await addField(page, 'Name');

    await expect(page.getByRole('group', { name: 'Panels', exact: true })).toBeHidden();
    await expect(panel.getByRole('group', { name: 'Data model map' })).toHaveCount(0);
    const tops = [];
    for (const part of [
        panel.getByRole('navigation', { name: 'Entities', exact: true }),
        panel.getByRole('button', { name: 'Add record', exact: true }),
        panel.getByRole('tablist')
    ]) {
        await expect(part).toBeVisible();
        const box = (await part.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(620);
        tops.push(box.y);
    }
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
});
