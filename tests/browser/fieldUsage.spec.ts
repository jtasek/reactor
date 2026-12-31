import { expect, test, type Page } from '@playwright/test';
import { createComponent } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { recordDetailFixture } from '../support/dataList';
import { openData } from './support/dataView';
import { openEditor } from './support/editor';

async function showFields(page: Page, document = recordDetailFixture().document) {
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await openData(page);
}

test('follows the same property after rename and undo, across two Page sizes', async ({
    page
}, info) => {
    const { document } = recordDetailFixture();
    for (const width of [320, 960]) {
        const id = `view-${width}`;
        document.frames[id] = {
            ...document.frames.home,
            id,
            kind: 'view',
            screenId: 'home',
            size: { width, height: 480 }
        };
    }
    await showFields(page, document);
    const show = page.getByRole('button', { name: 'Show uses for Name' });
    await expect(show).toContainText('2');
    await show.click();
    const uses = page.getByRole('group', { name: 'Uses of Name' });
    await expect(uses.getByRole('button')).toHaveCount(2);
    await expect(uses.getByRole('button', { name: /Name field · Label/ })).toContainText('Home');
    const name = page.getByRole('textbox', { name: 'Field Name', exact: true });
    await name.fill('Full name');
    await name.press('Enter');
    await expect(page.getByRole('group', { name: 'Uses of Full name' })).toContainText(
        'Customer details'
    );
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(uses).toBeVisible();
    await page.screenshot({ path: info.outputPath('field-uses.png') });
    await uses.getByRole('button', { name: /Customer details · Label/ }).click();
    const binding = page.getByRole('region', { name: 'Data binding' });
    await expect(binding.getByLabel('Show', { exact: true })).toHaveValue('record');
    const property = binding.getByLabel('Data field for Label');
    await expect(property).toHaveValue('name');
    await expect(property).toBeFocused();
    await expect(property).toBeInViewport();
    await page.screenshot({ path: info.outputPath('binding-focus.png') });
});

test('reveals a locked binding inside a component without enabling the picker', async ({
    page
}) => {
    const { document, instance } = recordDetailFixture();
    instance.locked = true;
    document.components.card = createComponent({
        id: 'card',
        name: 'Customer card',
        shapesIds: [instance.id]
    });
    await showFields(page, document);
    await page.getByRole('button', { name: 'Show uses for Name' }).click();
    await page.getByRole('button', { name: /Name field · Label/ }).click();
    const property = page.getByLabel('Data field for Label');
    await expect(property).toBeDisabled();
    await expect(property).toBeInViewport();
    await expect(page.getByRole('row').filter({ has: property })).toBeFocused();
});

test('distinguishes an incoming reference from the one company field bound through it', async ({
    page
}) => {
    const { document, instance } = recordDetailFixture();
    document.dataEntities.companies = { id: 'companies', name: 'Companies' };
    const fields = document.dataFields;
    fields.company = {
        ...fields.name,
        id: 'company',
        type: 'reference',
        required: false,
        name: 'Company',
        targetEntityId: 'companies'
    };
    fields.title = { ...fields.name, id: 'title', entityId: 'companies' };
    fields.address = { ...fields.title, id: 'address', name: 'Address', order: 1 };
    instance.dataList!.fields = { label: 'company.title' };
    await showFields(page, document);
    await page.getByText('Referenced by (1)').click();
    await expect(page.getByRole('button', { name: 'Customers → Company' })).toBeVisible();
    const unused = page.getByRole('button', { name: 'Show uses for Address' });
    await expect(unused).toContainText('0');
    await unused.click();
    await expect(page.getByRole('group', { name: 'Uses of Address' })).toHaveText('No bindings');
    const show = page.getByRole('button', { name: 'Show uses for Name' });
    await expect(show).toContainText('1');
    await show.click();
    await page.getByRole('button', { name: /Name field · Label/ }).click();
    await expect(page.getByLabel('Data field for Label')).toHaveValue('company.title');
});

test('removes a deleted instance from open results while another tab edits the canvas', async ({
    page,
    context
}) => {
    await showFields(page);
    await page.getByRole('button', { name: 'Show uses for Name' }).click();
    const uses = page.getByRole('group', { name: 'Uses of Name' });
    await expect(uses.getByRole('button')).toHaveCount(2);
    const peer = await context.newPage();
    await openEditor(peer, ['Explorer']);
    await peer
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Customer details', exact: true })
        .click();
    await peer.keyboard.press('Delete');
    await expect(uses.getByRole('button')).toHaveCount(1);
    await expect(uses).toContainText('Name field');
    await peer.close();
});
