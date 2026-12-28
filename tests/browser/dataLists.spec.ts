import { expect, test } from '@playwright/test';
import { dataListFixture } from '../support/dataList';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { showDataTab, openData } from './support/dataView';
import { openEditor } from './support/editor';
import { backToCanvas, openPrototype } from './support/prototypeControls';

test('binds an item template in Inspector, previews records independently and preserves binding after reload', async ({
    page
}, testInfo) => {
    const { document, instance } = dataListFixture();
    delete instance.dataList;
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await openEditor(page, ['Inspector', 'Explorer']);
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Name field', exact: true })
        .click();
    const list = page.getByRole('region', { name: 'Data binding', exact: true });
    await list.getByLabel('Entity', { exact: true }).selectOption('customers');
    await list.getByLabel('Data field for Label', { exact: true }).selectOption('name');
    await list.getByLabel('Item gap', { exact: true }).fill('12');
    await list.getByLabel('Item gap', { exact: true }).press('Enter');
    await expect(list).toContainText('2 items in Prototype');
    await page.screenshot({ path: testInfo.outputPath('list-inspector.png') });
    const preview = await openPrototype(page);
    await expect(
        preview.getByRole('list', { name: 'Customers' }).getByRole('listitem')
    ).toHaveCount(2);
    await expect(preview.getByRole('textbox', { name: 'Ada', exact: true })).toHaveValue('Ada');
    await preview.getByRole('textbox', { name: 'Ada', exact: true }).fill('Edited locally');
    await expect(preview.getByRole('textbox', { name: 'Grace', exact: true })).toHaveValue('Grace');
    await page.reload();
    await openEditor(page, ['Inspector', 'Explorer']);
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Name field', exact: true })
        .click();
    await expect(list.getByLabel('Entity', { exact: true })).toHaveValue('customers');
    await expect(list.getByLabel('Item gap', { exact: true })).toHaveValue('12');
    await openPrototype(page);
    await expect(preview.getByRole('textbox', { name: 'Ada', exact: true })).toHaveValue('Ada');
    await page.screenshot({ path: testInfo.outputPath('list-preview.png') });
    await backToCanvas(page);
    await page.setViewportSize({ width: 600, height: 850 });
    await list.getByLabel('Entity', { exact: true }).scrollIntoViewIfNeeded();
    await expect(list.getByLabel('Entity', { exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('list-narrow.png') });
});

test('keeps Prototype running while a new record is blank and warns before deleting a field a list uses', async ({
    page
}) => {
    const { document } = dataListFixture();
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await openData(page);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await panel.getByRole('button', { name: 'Add record', exact: true }).click();
    const preview = await openPrototype(page);
    await expect(
        preview.getByRole('list', { name: 'Customers' }).getByRole('listitem')
    ).toHaveCount(3);
    await expect(preview.getByRole('textbox', { name: 'Grace', exact: true })).toHaveValue('Grace');
    await openData(page);
    await showDataTab(panel, 'Fields');
    await panel.getByRole('button', { name: 'Delete Name…', exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText(
        'A data binding uses this field. Bound properties will show component values instead.'
    );
});

test('shows a field of the referenced record, chosen in Inspector', async ({ page }) => {
    const { document, instance } = dataListFixture();
    delete instance.dataList;
    document.dataFields.email = {
        id: 'email',
        entityId: 'customers',
        name: 'Email',
        type: 'text',
        order: 1,
        required: false
    };
    document.dataRecords.ada.values.email = 'ada@example.com';
    document.dataEntities.orders = { id: 'orders', name: 'Orders' };
    document.dataFields.customer = {
        id: 'customer',
        entityId: 'orders',
        name: 'Customer',
        type: 'reference',
        order: 0,
        required: false,
        targetEntityId: 'customers'
    };
    document.dataRecords.order = {
        id: 'order',
        entityId: 'orders',
        order: 0,
        values: { customer: 'ada' }
    };
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await openEditor(page, ['Inspector', 'Explorer']);
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Name field', exact: true })
        .click();
    const list = page.getByRole('region', { name: 'Data binding', exact: true });
    await list.getByLabel('Entity', { exact: true }).selectOption('orders');
    await list
        .getByLabel('Data field for Label', { exact: true })
        .selectOption({ label: 'Customer → Email' });
    const preview = await openPrototype(page);

    await expect(preview.getByRole('list', { name: 'Orders' }).getByRole('textbox')).toHaveValue(
        'ada@example.com'
    );
});
