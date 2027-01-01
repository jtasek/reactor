import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { recordDetailFixture } from '../support/dataList';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { addDataEntity, showDataTab, openData, expectSaved } from './support/dataView';

test('authors typed data, preserves values when fields change, reloads and undoes', async ({
    page
}, testInfo) => {
    await openData(page);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Name');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    await showDataTab(panel, 'Records');
    await panel.getByRole('button', { name: 'Add record', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Name, record 1', exact: true }).fill('Ada');
    await panel.getByRole('textbox', { name: 'Name, record 1', exact: true }).press('Enter');
    await showDataTab(panel, 'Fields');
    await panel.getByRole('textbox', { name: 'Field Name', exact: true }).fill('Full name');
    await panel.getByRole('textbox', { name: 'Field Name', exact: true }).press('Enter');
    await showDataTab(panel, 'Records');
    await expect(
        panel.getByRole('textbox', { name: 'Full name, record 1', exact: true })
    ).toHaveValue('Ada');
    await showDataTab(panel, 'Fields');
    await panel
        .getByRole('combobox', { name: 'Type for Full name', exact: true })
        .selectOption('number');
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toContainText(
        'must be number'
    );
    await showDataTab(panel, 'Records');
    await expect(
        panel.getByRole('textbox', { name: 'Full name, record 1', exact: true })
    ).toHaveValue('Ada');
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).fill('invalid');
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).press('Enter');
    await expect(panel.getByRole('alert')).toContainText('must be number');
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).fill('42');
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).press('Enter');
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(
        panel.getByRole('textbox', { name: 'Full name, record 1', exact: true })
    ).toHaveValue('Ada');
    await expectSaved(page);
    await page.reload();
    await openData(page);
    await expect(
        panel.getByRole('textbox', { name: 'Full name, record 1', exact: true })
    ).toHaveValue('Ada');
    await showDataTab(panel, 'Fields');
    await panel
        .getByRole('combobox', { name: 'Type for Full name', exact: true })
        .selectOption('text');
    await showDataTab(panel, 'Records');
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).fill('42');
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).press('Enter');
    await showDataTab(panel, 'Fields');
    await panel
        .getByRole('combobox', { name: 'Type for Full name', exact: true })
        .selectOption('number');
    await showDataTab(panel, 'Records');
    // Enter saves an unchanged value again, converted to the field's new type.
    await panel.getByRole('textbox', { name: 'Full name, record 1', exact: true }).press('Enter');
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toHaveCount(0);
    await addDataEntity(panel, 'Zed');
    await expectSaved(page);
    await page.reload();
    await openData(page);
    await panel.getByRole('textbox', { name: 'Entity name', exact: true }).fill('ZZZ Customers');
    await panel.getByRole('textbox', { name: 'Entity name', exact: true }).press('Enter');
    await expect(panel.getByRole('navigation', { name: 'Entities' })).toContainText(
        'ZZZ Customers'
    );
    await expect(
        panel.getByRole('textbox', { name: 'Full name, record 1', exact: true })
    ).toHaveValue('42');
    await panel.getByRole('button', { name: 'Add entity', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('data-desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    // The stacked layout replaces the docked panels, and their buttons with them.
    await expect(panel.getByRole('group', { name: 'Data model map' })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Add entity', exact: true }).scrollIntoViewIfNeeded();
    await expect(panel.getByRole('button', { name: 'Add entity', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('data-narrow.png') });
});

test('authors choice and reference fields and names referenced records', async ({ page }) => {
    await openData(page);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Name');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    await showDataTab(panel, 'Records');
    await panel.getByRole('button', { name: 'Add record', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Name, record 1', exact: true }).fill('Ada');
    await panel.getByRole('textbox', { name: 'Name, record 1', exact: true }).press('Enter');

    await addDataEntity(panel, 'Orders');
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Status');
    await panel.getByRole('combobox', { name: 'Field type', exact: true }).selectOption('choice');
    await panel
        .getByRole('textbox', { name: 'Options, one per line', exact: true })
        .fill('Open\nShipped\n');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Customer');
    await panel
        .getByRole('combobox', { name: 'Field type', exact: true })
        .selectOption('reference');
    await panel
        .getByRole('combobox', { name: 'Refers to', exact: true })
        .selectOption({ label: 'Customers' });
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    await showDataTab(panel, 'Records');
    await panel.getByRole('button', { name: 'Add record', exact: true }).click();

    const status = panel.getByRole('combobox', { name: 'Status, record 1', exact: true });
    await status.selectOption('Shipped');
    const customer = panel.getByRole('combobox', { name: 'Customer, record 1', exact: true });
    await expect(customer.getByRole('option')).toHaveText(['Not set', 'Ada']);
    await customer.selectOption({ label: 'Ada' });
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toHaveCount(0);

    // Removing the chosen option keeps the value and reports it.
    await showDataTab(panel, 'Fields');
    await panel
        .getByRole('textbox', { name: 'Options for Status', exact: true })
        .fill('Open\nSent');
    await panel.getByRole('textbox', { name: 'Options for Status', exact: true }).blur();
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toContainText(
        'Status must be one of its options.'
    );
    await showDataTab(panel, 'Records');
    await expect(status).toHaveValue('Shipped');
    await expect(status.getByRole('option', { name: 'Shipped (unavailable)' })).toHaveCount(1);

    await expectSaved(page);
    await page.reload();
    await openData(page);
    await panel
        .getByRole('navigation', { name: 'Entities' })
        .getByRole('button', { name: /^Orders/ })
        .click();
    await expect(customer.locator('option:checked')).toHaveText('Ada');
    await showDataTab(panel, 'Fields');
    await expect(
        panel.getByRole('combobox', { name: 'Customer refers to', exact: true })
    ).toHaveValue(/.+/);
});

test('authors rules with conditions, lists records that break them, edits and deletes them', async ({
    page
}, info) => {
    await openData(page);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    for (const [name, type] of [
        ['Name', 'text'],
        ['Age', 'number']
    ]) {
        await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill(name);
        await panel.getByRole('combobox', { name: 'Field type', exact: true }).selectOption(type);
        await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    }
    await showDataTab(panel, 'Records');
    await panel.getByRole('button', { name: 'Add record', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Age, record 1', exact: true }).fill('12');
    await panel.getByRole('textbox', { name: 'Age, record 1', exact: true }).press('Enter');

    const rules = panel.getByRole('region', { name: 'Rules', exact: true });
    await showDataTab(panel, 'Rules');
    await rules.getByRole('button', { name: 'Add rule', exact: true }).click();
    const form = rules.getByRole('form', { name: 'New rule' });
    const check = 'Records must have, condition 1';
    await form.getByRole('combobox', { name: `${check}: field` }).selectOption({ label: 'Age' });
    await form
        .getByRole('combobox', { name: `${check}: comparison` })
        .selectOption({ label: 'is greater than' });
    await form.getByRole('textbox', { name: `${check}: value` }).fill('17');
    await form.getByRole('checkbox', { name: 'Only when…' }).check();
    await form
        .getByRole('combobox', { name: 'Only when, condition 1: field' })
        .selectOption({ label: 'Age' });
    await form
        .getByRole('textbox', { name: 'Message', exact: true })
        .fill('Customers must be adults.');
    await form
        .getByRole('combobox', { name: 'Show message at', exact: true })
        .selectOption({ label: 'Age' });
    await page.screenshot({ path: info.outputPath('rule-form.png') });
    await form.getByRole('button', { name: 'Add rule', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(rules).toContainText('When Age is set: Age is greater than “17” · Shown at Age');
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toContainText(
        'Customers record 1: Customers must be adults.'
    );
    await showDataTab(panel, 'Records');
    await expect(panel.getByRole('cell', { name: /Customers must be adults\./ })).toBeVisible();
    await page.screenshot({ path: info.outputPath('rules.png'), fullPage: true });
    await showDataTab(panel, 'Rules');

    await rules
        .getByRole('button', { name: 'Edit rule “Customers must be adults.”', exact: true })
        .click();
    const edit = rules.getByRole('form', { name: 'Edit rule Customers must be adults.' });
    await expect(edit.getByRole('textbox', { name: `${check}: value` })).toHaveValue('17');
    await edit.getByRole('textbox', { name: `${check}: value` }).fill('10');
    await edit.getByRole('button', { name: 'Save rule', exact: true }).click();
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toHaveCount(0);

    await rules
        .getByRole('button', { name: 'Delete rule “Customers must be adults.”', exact: true })
        .click();
    await expect(rules).toContainText('No rules yet.');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(rules).toContainText('Age is greater than “10”');
    await showDataTab(panel, 'Fields');
    await panel.getByRole('button', { name: 'Delete Age…', exact: true }).click();
    await expect(panel.getByRole('alert').filter({ hasText: 'Delete this field' })).toContainText(
        'A rule uses this field. It stops checking records until edited.'
    );
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expectSaved(page);
    await page.reload();
    await openData(page);
    await showDataTab(panel, 'Rules');
    await expect(rules).toContainText('Age is greater than “10”');
});

test('the issue count jumps to a rule message on the whole record', async ({ page }) => {
    await openData(page);
    const data = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(data, 'Customers');
    await data.getByLabel('Field name', { exact: true }).fill('Name');
    await data.getByRole('button', { name: 'Add field', exact: true }).click();
    await data.getByRole('button', { name: 'Add record', exact: true }).click();
    await showDataTab(data, 'Rules');
    await data.getByRole('button', { name: 'Add rule', exact: true }).click();
    const form = data.getByRole('form', { name: 'New rule' });
    await form.getByLabel('Message', { exact: true }).fill('Enter a customer name.');
    await form.getByRole('button', { name: 'Add rule', exact: true }).click();
    await data.getByRole('button', { name: '1 issue', exact: true }).click();
    const rowHeader = data.getByRole('rowheader', { name: /Enter a customer name/ });
    await expect(rowHeader).toBeFocused();
    await expect(rowHeader).toHaveCSS('outline-style', 'solid');
});

test('Data chat can open and close on a phone and gives focus back', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/data?ai=local');
    const data = page.getByRole('region', { name: 'Data', exact: true });
    const prompt = data.getByRole('textbox', { name: 'Change to make' });
    const generate = data.getByRole('button', { name: 'Generate with AI' });
    await generate.click();
    await expect(prompt).toBeFocused();
    await prompt.press('Escape');
    await expect(generate).toBeFocused();
    await addDataEntity(data, 'Customers');
    const toggle = data.getByRole('button', { name: 'Edit with words' });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(prompt).toBeFocused();
    await toggle.click();
    await expect(prompt).toHaveCount(0);
    await toggle.click();
    await prompt.press('Escape');
    await expect(toggle).toBeFocused();
});

test('the downloaded package plays list and details offline, as the preview does', async ({
    page,
    browser
}, info) => {
    const { document } = recordDetailFixture();
    document.name = 'Customers </script> app';
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await page.goto('/prototype');
    const player = page.frameLocator('iframe[title="Prototype"]');
    await expect(player.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download prototype' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('Customers --script- app.html');
    const file = info.outputPath('package.html');
    await download.saveAs(file);
    expect(await readFile(file, 'utf8')).not.toContain('Customers </script>');

    const offline = await browser.newContext({ offline: true });
    const requests: string[] = [];
    offline.on('request', (request) => requests.push(request.url()));
    const played = await offline.newPage();
    const errors: string[] = [];
    played.on('console', (message) => {
        if (message.type() === 'error') {
            errors.push(message.text());
        }
    });
    await played.goto(`file://${file}`);
    await expect(played).toHaveTitle('Customers </script> app');
    await played.getByRole('button', { name: 'Ada', exact: true }).click();
    await expect(played.getByLabel('Page', { exact: true })).toHaveValue('details');
    await played.getByRole('textbox', { name: 'Ada', exact: true }).fill('Edited Ada');
    await played.getByLabel('Page', { exact: true }).selectOption('home');
    await played.getByRole('button', { name: 'Grace', exact: true }).click();
    await expect(played.getByRole('textbox', { name: 'Grace', exact: true })).toHaveValue('Grace');
    await played.getByLabel('Page', { exact: true }).selectOption('home');
    await played.getByRole('button', { name: 'Ada', exact: true }).click();
    await expect(played.getByRole('textbox', { name: 'Ada', exact: true })).toHaveValue(
        'Edited Ada'
    );
    await played.getByRole('button', { name: 'Restart prototype' }).click();
    await expect(played.getByLabel('Page', { exact: true })).toHaveValue('home');
    await played.getByLabel('Page', { exact: true }).selectOption('details');
    await expect(played.getByRole('textbox', { name: 'Your name', exact: true })).toHaveValue(
        'Your name'
    );
    // The drawing font comes from the page itself.
    expect(
        await played.evaluate(async () => {
            await window.document.fonts.ready;

            return [...window.document.fonts].some(
                (font) => font.family.includes('Roboto') && font.status === 'loaded'
            );
        })
    ).toBe(true);
    await played.screenshot({ path: info.outputPath('package-offline.png') });
    expect(requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:'))).toEqual(
        []
    );
    expect(errors).toEqual([]);
    await offline.close();
});

test('the Data page renames an entity from its pencil button', async ({ page }) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    await panel.getByRole('button', { name: 'Rename entity', exact: true }).click();
    const name = panel.getByRole('textbox', { name: 'Entity name', exact: true });
    await expect(name).toBeFocused();
    await page.keyboard.type('Clients');
    await page.keyboard.press('Enter');
    await expect(panel.getByRole('navigation', { name: 'Entities' })).toContainText('Clients');
    await expect(name).toHaveValue('Clients');
});

test('the Data page shows counts in its header and the zoom in the corner of the map', async ({
    page
}) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    await expect(page.locator('header').first()).toContainText('Data · 1 entity · 0 references');
    const zoom = page.getByRole('group', { name: 'Map zoom' });
    await zoom.getByRole('button', { name: 'Zoom out' }).click();
    await expect(zoom.getByRole('button', { name: 'Zoom 90%' })).toBeVisible();
    const viewport = page.viewportSize()!;
    const box = (await zoom.boundingBox())!;
    expect(Math.round(box.x + box.width)).toBe(viewport.width - 8);
    expect(Math.round(box.y + box.height)).toBe(viewport.height - 8);
});

test('the Data page closes the Inspector panel and reopens it from the Explorer or map', async ({
    page
}) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    const tabs = panel.getByRole('tablist');
    const close = panel.getByRole('button', { name: 'Close Inspector', exact: true });
    const row = panel.getByRole('navigation').getByRole('button', { name: /^Customers/ });
    const card = panel.getByRole('button', { name: 'Show Customers', exact: true });

    await close.click();
    await expect(tabs).toHaveCount(0);
    await row.click();
    await page.getByRole('button', { name: 'Inspector', exact: true }).click();
    await expect(tabs).toBeVisible();

    await close.click();
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 60, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await card.boundingBox())!.x).toBeGreaterThan(box.x + 80);
    await card.click();
    await expect(tabs).toHaveCount(0);
    await card.press('Enter');
    await expect(tabs).toBeVisible();

    const zoom = page.getByRole('group', { name: 'Map zoom' });
    const autoLayout = page.getByRole('button', { name: 'Auto layout', exact: true });
    await expect(autoLayout).toBeVisible();
    await expect(autoLayout).toBeEnabled();
    const autoBox = (await autoLayout.boundingBox())!;
    const zoomBox = (await zoom.boundingBox())!;
    expect(Math.round(autoBox.width)).toBe(Math.round(autoBox.height));
    expect(autoBox.x + autoBox.width).toBeLessThanOrEqual(zoomBox.x);

    await autoLayout.click();
    await expect
        .poll(async () => Math.round((await card.boundingBox())!.x))
        .toBe(Math.round(box.x));
    await expect(autoLayout).toBeDisabled();
});

test('the Data explorer uses an Entities header with + button and arrow-key navigation', async ({
    page
}) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    const nav = panel.getByRole('navigation', { name: 'Entities', exact: true });
    const heading = nav.getByText('No entities yet', { exact: true });
    const addButton = nav.getByRole('button', { name: 'Add entity', exact: true });

    await expect(heading).toHaveCSS('text-transform', 'none');
    const headingBox = (await heading.boundingBox())!;
    const addBox = (await addButton.boundingBox())!;
    expect(addBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
    expect(
        Math.abs(addBox.y + addBox.height / 2 - (headingBox.y + headingBox.height / 2))
    ).toBeLessThanOrEqual(4);

    await addButton.click();
    const entityName = panel.getByRole('textbox', { name: 'Entity name', exact: true });
    await expect(entityName).toBeFocused();
    await page.keyboard.type('Companies');
    await page.keyboard.press('Enter');
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Title');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();

    await addDataEntity(panel, 'Customers');
    await panel.getByRole('textbox', { name: 'Field name', exact: true }).fill('Name');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();

    const companiesRow = nav.getByRole('button', { name: /^Companies/ });
    const customersRow = nav.getByRole('button', { name: /^Customers/ });
    const titleField = nav.getByRole('button', { name: /^Title/ });
    const addFieldToCompanies = nav.getByRole('button', {
        name: 'Add field to Companies',
        exact: true
    });
    const nameField = nav.getByRole('button', { name: /^Name/ });
    const addFieldToCustomers = nav.getByRole('button', {
        name: 'Add field to Customers',
        exact: true
    });

    await companiesRow.focus();
    await page.keyboard.press('ArrowRight');
    await expect(titleField).toBeVisible();
    await expect(companiesRow).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(titleField).toBeFocused();
    await expect(titleField).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('ArrowDown');
    await expect(addFieldToCompanies).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    await expect(companiesRow).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    await expect(titleField).toHaveCount(0);

    await page.keyboard.press('ArrowDown');
    await expect(customersRow).toBeFocused();
    await expect(customersRow).toHaveAttribute('aria-current', 'true');

    await page.keyboard.press('ArrowDown');
    await expect(nameField).toBeFocused();

    await page.keyboard.press('End');
    await expect(addFieldToCustomers).toBeFocused();

    await page.keyboard.press('Home');
    await expect(companiesRow).toBeFocused();

    await page.keyboard.press('ArrowRight');
    await expect(titleField).toBeVisible();
    await expect(companiesRow).toBeFocused();
    await expect(nav.getByRole('treeitem', { name: 'Companies', exact: true })).toHaveAttribute(
        'aria-expanded',
        'true'
    );

    // A search holds matching entities open; the arrows leave their own state alone.
    const search = nav.getByRole('searchbox');
    await search.fill('Title');
    await companiesRow.focus();
    await page.keyboard.press('ArrowLeft');
    await search.fill('');
    await expect(titleField).toBeVisible();
});

test('the Data page toggles dockable Explorer, Records and Inspector panels and applies field defaults', async ({
    page
}) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Companies');
    await addDataEntity(panel, 'Customers');

    const toggles = page.getByRole('group', { name: 'Panels', exact: true });
    const explorerButton = toggles.getByRole('button', { name: 'Explorer', exact: true });
    const recordsButton = toggles.getByRole('button', { name: 'Records', exact: true });
    const inspectorButton = toggles.getByRole('button', { name: 'Inspector', exact: true });

    await expect(explorerButton).toHaveAttribute('aria-pressed', 'true');
    await expect(recordsButton).toHaveAttribute('aria-pressed', 'true');
    await expect(inspectorButton).toHaveAttribute('aria-pressed', 'true');

    // Add a field with a default value and verify Add record pre-fills it.
    await panel.getByLabel('Field name', { exact: true }).fill('Status');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    const defaultInput = panel.getByLabel('Default value for Status', { exact: true });
    await defaultInput.fill('Active');
    await defaultInput.press('Enter');

    await panel.getByRole('button', { name: 'Add record', exact: true }).click();
    await expect(panel.getByLabel('Status, record 1', { exact: true })).toHaveValue('Active');

    // Toggle panels off and back on.
    await explorerButton.click();
    await expect(explorerButton).toHaveAttribute('aria-pressed', 'false');
    await expect(panel.getByRole('navigation', { name: 'Entities', exact: true })).toHaveCount(0);

    // Records entity switcher still works while Explorer is hidden.
    await panel.getByLabel('Records entity', { exact: true }).selectOption({ label: 'Companies' });
    await expect(panel.getByLabel('Entity name', { exact: true })).toHaveValue('Companies');

    await explorerButton.click();
    await expect(explorerButton).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByRole('navigation', { name: 'Entities', exact: true })).toBeVisible();
});

test('the Data page focuses a single field from Records headers, jumps to issues and persists panel visibility', async ({
    page
}) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');

    await panel.getByLabel('Field name', { exact: true }).fill('Name');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();
    await panel.getByLabel('Field name', { exact: true }).fill('Age');
    await panel.getByRole('button', { name: 'Add field', exact: true }).click();

    // Clicking a Records column header focuses only that field in Inspector.
    await panel.getByRole('columnheader', { name: 'Age' }).getByRole('button').click();
    await expect(panel.getByLabel('Field Age', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Field Name', { exact: true })).toHaveCount(0);

    // Returning to All fields restores the full list and New field form.
    await panel.getByRole('button', { name: 'All fields', exact: true }).click();
    await expect(panel.getByLabel('Field Name', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Field Age', { exact: true })).toBeVisible();

    // Clicking + Add column in the Records header focuses Field name.
    await panel.getByRole('button', { name: 'Add column', exact: true }).click();
    await expect(panel.getByLabel('Field name', { exact: true })).toBeFocused();

    // The issue count pill jumps to and focuses the first failing cell.
    await panel.getByRole('button', { name: 'Add record', exact: true }).click();
    const ageCell = panel.getByLabel('Age, record 1', { exact: true });
    await ageCell.fill('not-a-number');
    await ageCell.press('Enter');
    await panel.getByRole('combobox', { name: 'Type for Age', exact: true }).selectOption('number');
    const issuesPill = panel.getByRole('button', { name: '1 issue', exact: true });
    await expect(issuesPill).toBeVisible();
    await issuesPill.click();
    await expect(ageCell).toBeFocused();

    // Panel visibility persists across reloads.
    const toggles = page.getByRole('group', { name: 'Panels', exact: true });
    const inspectorButton = toggles.getByRole('button', { name: 'Inspector', exact: true });
    await inspectorButton.click();
    await expect(inspectorButton).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(page);
    await page.reload();
    await expect(inspectorButton).toHaveAttribute('aria-pressed', 'false');

    // The stacked Inspector is always visible. Using it must preserve the desktop preference.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel.getByRole('group', { name: 'Data model map' })).toHaveCount(0);
    await panel.getByRole('columnheader', { name: 'Age' }).getByRole('button').click();
    await expect(panel.getByRole('button', { name: 'All fields' })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
    await expect(inspectorButton).toHaveAttribute('aria-pressed', 'false');
});
