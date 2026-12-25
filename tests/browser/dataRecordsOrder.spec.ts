import { expect, test } from '@playwright/test';
import { openEditor } from './support/editor';
import { showDataTab } from './support/dataView';

test('keeps records in added order and confirms deletes beside the button', async ({ page }) => {
    await openEditor(page, ['Data']);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await panel.getByRole('textbox', { name: 'New entity', exact: true }).fill('Customers');
    await panel.getByRole('button', { name: 'Add entity', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Name');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    await showDataTab(panel, 'Records');
    const names = ['Ada', 'Bob', 'Cy', 'Dee', 'Eve', 'Fay'];
    for (const [index, name] of names.entries()) {
        await panel.getByRole('button', { name: 'Add record', exact: true }).click();
        const label = `Name, record ${index + 1}`;
        await expect(panel.getByRole('textbox', { name: label, exact: true })).toHaveValue('');
        await panel.getByRole('textbox', { name: label, exact: true }).fill(name);
        await panel.getByRole('textbox', { name: label, exact: true }).press('Enter');
        await expect(panel.getByRole('textbox', { name: label, exact: true })).toBeFocused();
    }
    for (const [index, name] of names.entries()) {
        await expect(
            panel.getByRole('textbox', { name: `Name, record ${index + 1}`, exact: true })
        ).toHaveValue(name);
    }

    await showDataTab(panel, 'Fields');
    await panel.getByRole('button', { name: 'Delete Name…', exact: true }).click();
    const cancel = panel.getByRole('button', { name: 'Cancel', exact: true });
    await expect(cancel).toBeFocused();
    await expect(panel.getByRole('button', { name: 'Delete', exact: true })).toBeInViewport();
    await cancel.click();

    await panel.getByRole('button', { name: 'Delete entity…', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Delete', exact: true })).toBeInViewport();
    await panel.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(panel.getByText('No entities yet.')).toBeVisible();

    await panel.getByRole('button', { name: 'Add entity', exact: true }).click();
    await panel.getByRole('button', { name: 'Add entity', exact: true }).click();
    const entities = panel.getByRole('navigation', { name: 'Entities', exact: true });
    await expect(entities.getByText('Entity', { exact: true })).toBeVisible();
    await expect(entities.getByText('Entity 2', { exact: true })).toBeVisible();
    await expect(panel.getByRole('textbox', { name: 'Entity name', exact: true })).toHaveValue(
        'Entity 2'
    );
});
