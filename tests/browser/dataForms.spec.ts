import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { recordDetailFixture } from '../support/dataList';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { openEditor } from './support/editor';
import { addDataEntity, showDataTab } from './support/dataView';

test('authors typed data, preserves values when fields change, reloads and undoes', async ({
    page
}, testInfo) => {
    await openEditor(page, ['Data']);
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
    await page
        .getByRole('list', { name: 'Commands' })
        .getByRole('button', { name: 'Undo', exact: true })
        .click();
    await expect(
        panel.getByRole('textbox', { name: 'Full name, record 1', exact: true })
    ).toHaveValue('Ada');
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await openEditor(page, ['Data']);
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
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await openEditor(page, ['Data']);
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
    await panel.getByRole('button', { name: 'Add entity', exact: true }).scrollIntoViewIfNeeded();
    await expect(panel.getByRole('button', { name: 'Add entity', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('data-narrow.png') });
});

test('authors choice and reference fields and names referenced records', async ({ page }) => {
    await openEditor(page, ['Data']);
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

    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await openEditor(page, ['Data']);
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
    await openEditor(page, ['Data']);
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
    await page
        .getByRole('list', { name: 'Commands' })
        .getByRole('button', { name: 'Undo', exact: true })
        .click();
    await expect(rules).toContainText('Age is greater than “10”');
    await showDataTab(panel, 'Fields');
    await panel.getByRole('button', { name: 'Delete Age…', exact: true }).click();
    await expect(panel.getByRole('alert').filter({ hasText: 'Delete this field' })).toContainText(
        'A rule uses this field. It stops checking records until edited.'
    );
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await openEditor(page, ['Data']);
    await showDataTab(panel, 'Rules');
    await expect(rules).toContainText('Age is greater than “10”');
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
    const bottomRight = async () => {
        const box = (await zoom.boundingBox())!;

        return { x: Math.round(box.x + box.width), y: Math.round(box.y + box.height) };
    };

    const entities = panel.getByRole('navigation', { name: 'Entities' });
    const map = panel.getByRole('group', { name: 'Data model map' });
    const mapBox = (await map.boundingBox())!;
    expect(mapBox.y).toBeLessThan((await entities.boundingBox())!.y + 24);
    const corner = { x: viewport.width - 8, y: Math.round(mapBox.y + mapBox.height) - 8 };
    await expect.poll(bottomRight).toEqual(corner);
    await panel.getByRole('button', { name: 'Close Customers', exact: true }).click();
    await expect.poll(bottomRight).toEqual({ x: corner.x, y: viewport.height - 8 });

    await page.setViewportSize({ width: 620, height: 800 });
    await expect(zoom).toBeHidden();
    const headerBox = (await page.locator('header').first().boundingBox())!;
    const narrowList = (await entities.boundingBox())!;
    expect(Math.round(narrowList.x)).toBe(Math.round(headerBox.x));

    await page.setViewportSize({ width: 500, height: 800 });
    await expect(zoom).toBeHidden();
    const list = (await entities.boundingBox())!;
    const tabs = (await panel.getByRole('tablist').boundingBox())!;
    expect(tabs.y).toBeGreaterThan(list.y + list.height);
});

test('the Data page closes the entity panel and opens it again from the list or map', async ({
    page
}) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Customers');
    const tabs = panel.getByRole('tablist');
    const close = panel.getByRole('button', { name: 'Close Customers', exact: true });
    const row = panel.getByRole('navigation').getByRole('button', { name: /^Customers/ });
    const card = panel.getByRole('button', { name: 'Show Customers', exact: true });

    await close.click();
    await expect(tabs).toBeHidden();
    await expect(row).toBeFocused();
    await row.click();
    await expect(tabs).toBeVisible();

    await close.click();
    const box = (await card.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 120, box.y + 60, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await card.boundingBox())!.x).toBeGreaterThan(box.x + 80);
    await card.click();
    await expect(tabs).toBeHidden();
    await card.dblclick();
    await expect(tabs).toBeVisible();

    await close.click();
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
    const heading = nav.getByText('Entities', { exact: true });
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

test('the Data page switches between Map, Split and Table view modes', async ({ page }) => {
    await page.goto('/data');
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await addDataEntity(panel, 'Companies');
    await addDataEntity(panel, 'Customers');

    const modes = page.getByRole('group', { name: 'View mode', exact: true });
    const mapButton = modes.getByRole('button', { name: 'Map', exact: true });
    const splitButton = modes.getByRole('button', { name: 'Split', exact: true });
    const tableButton = modes.getByRole('button', { name: 'Table', exact: true });
    const map = panel.getByRole('group', { name: 'Data model map' });
    const zoom = page.getByRole('group', { name: 'Map zoom' });
    const tabs = panel.getByRole('tablist');

    await expect(splitButton).toHaveAttribute('aria-pressed', 'true');
    await expect(map).toBeVisible();
    await expect(tabs).toBeVisible();

    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await page.setViewportSize({ width: 700, height: 500 });
    await map.evaluate((element) => (element.scrollTop = 30));

    await tableButton.click();
    await expect(tableButton).toHaveAttribute('aria-pressed', 'true');
    await expect(map).toBeHidden();
    await expect(zoom).toHaveCount(0);
    await expect(tabs).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Close Customers', exact: true })).toHaveCount(
        0
    );

    // Switching entities in Table mode stays in Table mode.
    await panel
        .getByRole('navigation', { name: 'Entities', exact: true })
        .getByRole('button', { name: /^Companies/ })
        .click();
    await expect(tableButton).toHaveAttribute('aria-pressed', 'true');
    await expect(map).toBeHidden();

    // The map comes back where it was scrolled.
    await splitButton.click();
    await expect(map).toBeVisible();
    expect(await map.evaluate((element) => element.scrollTop)).toBe(30);

    await mapButton.click();
    await expect(mapButton).toHaveAttribute('aria-pressed', 'true');
    await expect(map).toBeVisible();
    await expect(zoom).toBeVisible();
    await expect(tabs).toBeHidden();

    await splitButton.click();
    await expect(splitButton).toHaveAttribute('aria-pressed', 'true');
    await expect(map).toBeVisible();
    await expect(tabs).toBeVisible();
});
