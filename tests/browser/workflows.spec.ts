import { expect, test, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { recordDetailFixture } from '../support/dataList';
import { openEditor } from './support/editor';
import { openPrototype } from './support/prototypeControls';

function activationDocument() {
    const { document } = recordDetailFixture();
    document.dataFields.company = {
        id: 'company',
        entityId: 'customers',
        name: 'Company',
        type: 'text',
        order: 1,
        required: false
    };
    document.dataFields.active = {
        id: 'active',
        entityId: 'customers',
        name: 'Active',
        type: 'boolean',
        order: 2,
        required: true
    };
    document.dataRules.activeNeedsCompany = {
        id: 'activeNeedsCompany',
        entityId: 'customers',
        fieldId: 'company',
        order: 0,
        message: 'Company is required for active customers.',
        when: {
            kind: 'equals',
            left: { kind: 'field', fieldId: 'active' },
            right: { kind: 'value', value: true }
        },
        check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'company' } }
    };
    document.dataRecords.ada.values = { name: 'Ada', company: 'Analytical Engines', active: false };
    document.dataRecords.grace.values = { name: 'Grace', company: '', active: false };

    const next = document.shapes.next;
    if (next.type !== 'instance') {
        throw new Error('Expected instance fixture');
    }
    document.shapes.activate = {
        ...structuredClone(next),
        id: 'activate',
        name: 'Activate customer',
        parentFrameId: 'details',
        position: { x: 424, y: 180 },
        order: 'a6',
        overrides: { label: 'Activate customer' },
        interactions: {
            activate: {
                type: 'recordField',
                change: 'set',
                entityId: 'customers',
                fieldId: 'active',
                value: true,
                then: { type: 'navigate', screenId: 'home' }
            }
        }
    };
    document.shapesIds.push('activate');

    return document;
}

async function openWorkflowPlayer(page: Page, document = activationDocument()) {
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(
            serializePersistedState({
                currentDocumentId: document.id,
                documents: { [document.id]: document }
            })
        )
    );
    await openEditor(page);
    const preview = await openPrototype(page);
    await expect(page.locator('iframe[title="Prototype"]')).toBeVisible();
    await expect(page.getByText('Loading prototype…', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Preparing images…', { exact: true })).toHaveCount(0);

    return preview;
}

test('stays on Grace with the rule error when Company is missing, navigates back to list on success, and resets on Restart', async ({
    page
}) => {
    const preview = await openWorkflowPlayer(page);

    // 1. Open Grace's detail Page (missing Company) and click Activate customer.
    await preview.getByRole('button', { name: 'Grace', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Grace', exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'Activate customer', exact: true }).click();

    // Validation fails: stays on Grace's detail Page and displays the rule error.
    await expect(page.getByText('Company is required for active customers.')).toBeVisible();
    await expect(preview.getByRole('textbox', { name: 'Grace', exact: true })).toBeVisible();

    // 2. Fill Grace's Company in the session form, then click Activate customer again.
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await form.getByLabel('Company', { exact: false }).fill('COBOL Works');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);

    // Wait a frame for hit-testing after modal closes.
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
    );

    await preview.getByRole('button', { name: 'Activate customer', exact: true }).click();

    // Validation succeeds: navigates back to the Customers list on Home.
    await expect(preview.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Grace', exact: true })).toBeVisible();

    // Re-opening Grace shows Active = true in session memory, while Ada stays false.
    await preview.getByRole('button', { name: 'Grace', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    await expect(
        page.getByRole('dialog', { name: 'Edit Customers record' }).getByLabel('Active', {
            exact: false
        })
    ).toHaveValue('true');
    await page
        .getByRole('dialog', { name: 'Edit Customers record' })
        .getByRole('button', { name: 'Cancel', exact: true })
        .click();

    // 3. Restart resets session edits back to authored samples (Grace's Company missing again).
    await page.getByRole('button', { name: 'Restart prototype', exact: true }).click();
    await preview.getByRole('button', { name: 'Grace', exact: true }).click();
    await preview.getByRole('button', { name: 'Activate customer', exact: true }).click();
    await expect(page.getByText('Company is required for active customers.')).toBeVisible();
});

test('disables unsupported record-action sequences in the read-only standalone snapshot so navigation cannot run alone', async ({
    page,
    browser
}, info) => {
    const preview = await openWorkflowPlayer(page);
    await expect(preview.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();

    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download prototype' }).click();
    const download = await downloading;
    const file = info.outputPath('workflow-package.html');
    await download.saveAs(file);

    const offline = await browser.newContext({ offline: true });
    try {
        const played = await offline.newPage();
        await played.goto(`file://${file}`);
        await played.getByRole('button', { name: 'Ada', exact: true }).click();
        const activateButton = played.getByRole('button', {
            name: 'Activate customer',
            exact: true
        });
        await expect(activateButton).toBeVisible();
        await expect(activateButton).toBeDisabled();
    } finally {
        await offline.close();
    }
});
