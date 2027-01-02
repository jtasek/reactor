import { expect, test, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import type { Document, RecordFieldAction } from 'src/app/types';
import { activationFixture } from '../support/activation';
import { expandExplorer, openEditor } from './support/editor';
import { openPrototype } from './support/prototypeControls';

async function seed(page: Page, document: Document) {
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(
            serializePersistedState({
                currentDocumentId: document.id,
                documents: { [document.id]: document }
            })
        )
    );
}

async function openWorkflowPlayer(page: Page, document = activationFixture()) {
    await seed(page, document);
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
    const name = preview.getByRole('textbox', { name: 'Grace', exact: true });
    await name.fill('Grace H.');
    await preview.getByRole('button', { name: 'Activate customer', exact: true }).click();

    // Validation fails: stays on Grace's detail Page and displays the rule error.
    await expect(page.getByText('Company is required for active customers.')).toBeVisible();
    await expect(name).toHaveValue('Grace H.');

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

test('a successful action keeps text typed after the press but before confirmation', async ({
    page
}) => {
    const preview = await openWorkflowPlayer(page);
    const ada = preview.getByRole('button', { name: 'Ada', exact: true });
    await ada.click();
    const input = preview.getByRole('textbox', { name: 'Ada', exact: true });
    await input.fill('Old draft');
    // Both events run before the host can reply over the message port.
    await preview.getByRole('button', { name: 'Activate customer' }).evaluate((button) => {
        (button as HTMLButtonElement).click();
        const field = document.querySelector<HTMLInputElement>('input[aria-label="Ada"]')!;
        field.value = 'New draft';
        field.dispatchEvent(new Event('input'));
    });
    await ada.click();
    await expect(input).toHaveValue('New draft');
});

test('opens the record of the list row whose change succeeded, whichever record was open before', async ({
    page
}) => {
    const document = activationFixture();
    const { name, activate } = document.shapes;
    if (name.type !== 'instance' || activate.type !== 'instance') {
        throw new Error('Expected instance fixtures');
    }
    document.shapes.quick = {
        ...structuredClone(name),
        id: 'quick',
        name: 'Quick activate',
        position: { x: name.position.x, y: 300 },
        order: 'a7',
        dataList: { entityId: 'customers', fields: { label: 'company' }, gap: 8 },
        interactions: {
            activate: {
                ...activate.interactions!.activate!,
                then: { type: 'navigate', screenId: 'details' }
            } as RecordFieldAction
        }
    };
    document.shapesIds.push('quick');
    const preview = await openWorkflowPlayer(page, document);

    await preview.getByRole('button', { name: 'Grace', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Grace', exact: true })).toBeVisible();
    await page.getByLabel('Page', { exact: true }).selectOption('home');
    await preview.getByRole('button', { name: 'Analytical Engines', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Ada', exact: true })).toBeVisible();
});

test('re-aims the next page in Flow without losing the record change', async ({ page }) => {
    await seed(page, activationFixture());
    await page.goto('/flow');
    const row = page.locator('[data-flow-control="activate"]');
    await expect(row).toHaveAccessibleDescription(/sets Active to true, then opens “Home”/);
    await expect(page.locator('[data-flow-link="activate"]')).toHaveCount(1);

    const from = (await page.locator('[data-flow-dot="activate"]').boundingBox())!;
    const details = (await page.locator('[data-flow-screen="details"]').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(details.x + details.width / 2, details.y + details.height / 2, {
        steps: 4
    });
    await page.mouse.up();
    await expect(row).toHaveAccessibleDescription(/sets Active to true, then opens “Details”/);
});

test('keeps the next page when the Inspector picks another field', async ({ page }) => {
    await seed(page, activationFixture());
    await openEditor(page, ['Explorer', 'Inspector']);
    await expandExplorer(page);
    await page
        .getByRole('region', { name: 'Explorer', exact: true })
        .getByRole('button', { name: 'Activate customer', exact: true })
        .first()
        .click();
    const next = page.getByLabel('On success', { exact: true });
    await expect(next).toHaveValue('home');
    await page
        .getByLabel('On activation: action', { exact: true })
        .selectOption({ label: 'Set Company to…' });
    await expect(page.getByLabel('Value to set Company to', { exact: true })).toBeVisible();
    await expect(next).toHaveValue('home');
});

test('disables unsupported record-action sequences in the read-only standalone snapshot so navigation cannot run alone', async ({
    page,
    browser
}, info) => {
    const document = activationFixture();
    const { detail, activate } = document.shapes;
    if (detail.type !== 'instance' || activate.type !== 'instance') {
        throw new Error('Expected instance fixtures');
    }
    detail.interactions = structuredClone(activate.interactions);
    const preview = await openWorkflowPlayer(page, document);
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
        // An input with the same action still takes text; Enter leads nowhere.
        const input = played.getByRole('textbox', { name: 'Ada', exact: true });
        await input.fill('Ada L.');
        await input.press('Enter');
        await expect(input).toHaveValue('Ada L.');
        await expect(activateButton).toBeVisible();
    } finally {
        await offline.close();
    }
});
