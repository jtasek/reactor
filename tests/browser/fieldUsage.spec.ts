import { expect, test, type Page } from '@playwright/test';
import { createComponent } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { dataListFixture, recordDetailFixture } from '../support/dataList';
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
    await expect(page.getByRole('group', { name: 'Uses of Address' })).toHaveText('No uses');
    const show = page.getByRole('button', { name: 'Show uses for Name' });
    await expect(show).toContainText('1');
    await show.click();
    await page.getByRole('button', { name: /Name field · Label/ }).click();
    await expect(page.getByLabel('Data field for Label')).toHaveValue('company.title');
    await page.getByRole('button', { name: 'Go to Name in Data' }).click();
    await expect(page).toHaveURL(/\/data$/);
    const fieldName = page.getByRole('textbox', { name: 'Field Name', exact: true });
    await expect(fieldName).toBeFocused();
    await expect(fieldName).toBeInViewport();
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

test('distinguishes rules, inherited writes, overrides, and ignores suppressed actions with round-trip navigation', async ({
    page
}) => {
    const { document, instance } = dataListFixture();
    const source = document.components[instance.componentId];
    source.interactions = {
        activate: {
            type: 'recordField',
            change: 'reset',
            entityId: 'customers',
            fieldId: 'name'
        }
    };
    delete instance.interactions;
    document.shapes.override = {
        ...instance,
        id: 'override',
        name: 'Override button',
        dataList: undefined,
        interactions: {
            activate: {
                type: 'recordField',
                change: 'set',
                entityId: 'customers',
                fieldId: 'name',
                value: 'VIP'
            }
        }
    };
    document.shapes.suppressed = {
        ...instance,
        id: 'suppressed',
        name: 'Suppressed button',
        dataList: undefined,
        interactions: { activate: null }
    };
    document.shapesIds.push('override', 'suppressed');
    document.dataRules.requiredName = {
        id: 'requiredName',
        entityId: 'customers',
        order: 0,
        message: 'Name must be set',
        check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'name' } },
        fieldId: 'name'
    };

    // Add an alphabetically earlier entity so reverse jump must switch entities on mount.
    document.dataEntities.accounts = { id: 'accounts', name: 'Accounts' };
    await showFields(page, document);
    await page
        .getByRole('treeitem', { name: 'Customers' })
        .getByRole('button', { name: /^Customers/ })
        .click();
    const show = page.getByRole('button', { name: 'Show uses for Name' });
    // 1 read (Name field) + 2 writes (Name field inherited, Override button override) + 1 rule; Suppressed button excluded.
    await expect(show).toContainText('4');
    await show.click();
    const uses = page.getByRole('group', { name: 'Uses of Name' });
    await expect(uses.getByRole('button')).toHaveCount(4);
    await expect(uses).toContainText('Reads');
    await expect(uses).toContainText('Writes · Inherited');
    await expect(uses).toContainText('Writes · Override');
    await expect(uses).toContainText('Validation rule');
    await expect(uses).not.toContainText('Suppressed button');

    await uses.getByRole('button', { name: /Name must be set/ }).click();
    await expect(page.getByRole('tab', { name: /Rules/ })).toHaveAttribute('aria-selected', 'true');
    const ruleRow = page.locator('[data-rule-id="requiredName"]');
    await expect(ruleRow).toBeFocused();
    await expect(ruleRow).toHaveCSS('outline-style', 'solid');

    await ruleRow.getByRole('button', { name: /^Edit rule/ }).click();
    const treeRule = page.getByRole('treeitem', { name: 'Name must be set' }).getByRole('button');
    await treeRule.click();
    await expect(treeRule).toBeFocused();

    await page.getByRole('tab', { name: /Fields/ }).click();
    await page.getByRole('button', { name: 'Show uses for Name' }).click();
    await page
        .getByRole('group', { name: 'Uses of Name' })
        .getByRole('button', { name: /Name field · Reset/ })
        .click();
    const actionSelect = page.getByLabel('On Enter: action');
    await expect(actionSelect).toBeFocused();
    await expect(actionSelect).toBeInViewport();

    await page
        .getByRole('region', { name: 'Interactions' })
        .getByRole('button', { name: 'Go to Name in Data' })
        .click();
    await expect(page).toHaveURL(/\/data$/);
    await expect(page.getByRole('textbox', { name: 'Field Name', exact: true })).toBeFocused();
});

test('reports surviving broken field references at their source in Inspector', async ({ page }) => {
    const { document, instance } = dataListFixture();
    instance.dataList!.fields = { label: 'deleted-field' };
    instance.interactions = {
        activate: {
            type: 'recordField',
            change: 'reset',
            entityId: 'customers',
            fieldId: 'deleted-field'
        }
    };
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await openEditor(page, ['Explorer', 'Inspector']);
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Name field', exact: true })
        .click();

    const interactions = page.getByRole('region', { name: 'Interactions' });
    await expect(interactions.getByRole('status')).toContainText(
        'This action does nothing. The field it changes was deleted.'
    );
    await expect(interactions.getByRole('button', { name: /Go to .* in Data/ })).toHaveCount(0);

    const binding = page.getByRole('region', { name: 'Data binding' });
    await expect(binding.getByRole('status')).toContainText(
        'Data mapping label refers to a missing or incompatible field or property.'
    );
    await expect(binding.getByRole('button', { name: /Go to .* in Data/ })).toHaveCount(0);
});

test('keeps the action of an instance inside a component editable from a field it changes', async ({
    page
}) => {
    const { document, instance } = dataListFixture();
    delete instance.dataList;
    document.dataFields.age = {
        id: 'age',
        entityId: 'customers',
        name: 'Age',
        type: 'number',
        order: 1,
        required: false
    };
    instance.interactions = {
        activate: {
            type: 'recordField',
            change: 'set',
            entityId: 'customers',
            fieldId: 'age',
            value: 'VIP'
        }
    };
    delete instance.parentFrameId;
    document.components.card = createComponent({
        id: 'card',
        name: 'Customer card',
        shapesIds: [instance.id]
    });
    await showFields(page, document);
    await page.getByRole('button', { name: 'Show uses for Age' }).click();
    await page.getByRole('button', { name: /Name field · Set/ }).click();

    const interactions = page.getByRole('region', { name: 'Interactions' });
    const action = interactions.getByLabel('On Enter: action');
    await expect(action).toBeFocused();
    await expect(interactions.getByRole('status')).toHaveText(
        'This action does nothing. Age must be number.'
    );
    await action.selectOption({ label: 'Reset Name' });
    await expect(interactions.getByRole('status')).toHaveText('Not changed. It is not on a page.');

    await interactions.getByRole('button', { name: 'No action', exact: true }).click();
    await expect(interactions.getByRole('status')).toHaveCount(0);
    await expect(action).toBeVisible();
});
