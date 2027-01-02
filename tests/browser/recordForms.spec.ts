import { expect, test } from '@playwright/test';
import { recordDetailFixture } from '../support/dataList';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { expandExplorer, openEditor } from './support/editor';
import { openPrototype } from './support/prototypeControls';
import { openData } from './support/dataView';

async function openFormPlayer(
    page: import('@playwright/test').Page,
    change?: (document: ReturnType<typeof recordDetailFixture>['document']) => void
) {
    const { document } = recordDetailFixture();
    document.dataFields.age = {
        id: 'age',
        name: 'Age',
        entityId: 'customers',
        type: 'number',
        order: 0,
        required: true
    };
    document.dataFields.active = {
        id: 'active',
        name: 'Active',
        entityId: 'customers',
        type: 'boolean',
        order: 0,
        required: true
    };
    document.dataRecords.ada.values = { name: 'Ada', age: 36, active: true };
    document.dataRecords.grace.values = { name: 'Grace', age: 85, active: false };
    change?.(document);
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
    // The host's loading message moves the iframe when the runtime acknowledges its drawing.
    await expect(page.getByText('Loading prototype…', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Preparing images…', { exact: true })).toHaveCount(0);

    return preview;
}

test('validates a record form, saves into list and detail, cancels drafts and resets sample values', async ({
    page
}, info) => {
    const preview = await openFormPlayer(page);
    await expect(page.getByRole('button', { name: 'Edit record', exact: true })).toBeDisabled();
    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await preview.getByRole('textbox', { name: 'Ada', exact: true }).fill('Unrelated input draft');
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await form.getByLabel('Name', { exact: false }).fill('');
    await form.getByLabel('Age', { exact: false }).fill('invalid');
    await form.getByLabel('Active', { exact: false }).selectOption('');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form.getByText('Name is required.', { exact: true })).toBeVisible();
    await expect(form.getByText('Age must be number.', { exact: true })).toBeVisible();
    await expect(form.getByText('Active is required.', { exact: true })).toBeVisible();
    await form.getByLabel('Name', { exact: false }).fill('Countess');
    await form.getByLabel('Age', { exact: false }).fill('0');
    await form.getByLabel('Active', { exact: false }).selectOption('false');
    await page.screenshot({ path: info.outputPath('record-form.png') });
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(preview.getByRole('textbox', { name: 'Countess', exact: true })).toHaveValue(
        'Countess'
    );
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    await expect(form.getByLabel('Age', { exact: false })).toHaveValue('0');
    await expect(form.getByLabel('Active', { exact: false })).toHaveValue('false');
    await form.getByLabel('Name', { exact: false }).fill('Discard me');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(form).toHaveCount(0);
    // Let Chromium restore the cross-origin frame's hit-test surface after the modal closes.
    await page.evaluate(
        () =>
            new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
    );
    await expect(preview.getByRole('textbox', { name: 'Countess', exact: true })).toHaveValue(
        'Countess'
    );
    await page.getByLabel('Page', { exact: true }).selectOption('home');
    await expect(preview.getByRole('button', { name: 'Countess', exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'Grace', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Grace', exact: true })).toHaveValue('Grace');
    await page.getByRole('button', { name: 'Restart prototype' }).click();
    await expect(preview.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Countess', exact: true })).toHaveCount(0);
});

test('keeps saved form values out of a second player and the persisted document', async ({
    page,
    context
}) => {
    const preview = await openFormPlayer(page);
    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await form.getByLabel('Name', { exact: false }).fill('Private');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Private', exact: true })).toHaveValue(
        'Private'
    );
    const other = await context.newPage();
    await openEditor(other);
    const second = await openPrototype(other);
    await expect(second.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
    await expect(second.getByRole('button', { name: 'Private', exact: true })).toHaveCount(0);
    await page.reload();
    await openEditor(page);
    await openPrototype(page);
    await expect(preview.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
    await other.close();
});

test('supports the full Prototype header, narrow form layout, Escape and Restart', async ({
    page
}, info) => {
    const preview = await openFormPlayer(page);
    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await page.setViewportSize({ width: 600, height: 850 });
    const edit = page.getByRole('button', { name: 'Edit record', exact: true });
    await edit.click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await expect(form.getByLabel('Name', { exact: false })).toBeInViewport();
    await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeInViewport();
    await form.getByLabel('Name', { exact: false }).fill('Player edit');
    await page.screenshot({ path: info.outputPath('record-form-narrow.png') });
    await form.press('Escape');
    await expect(edit).toBeFocused();
    await edit.click();
    await expect(form.getByLabel('Name', { exact: false })).toHaveValue('Ada');
    await form.getByLabel('Name', { exact: false }).fill('Player edit');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Player edit', exact: true })).toHaveValue(
        'Player edit'
    );
    await page.getByRole('button', { name: 'Restart prototype', exact: true }).click();
    await expect(preview.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
});

test('refuses a stale form after the record changes in another editor', async ({
    page,
    context
}) => {
    const preview = await openFormPlayer(page);
    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await form.getByLabel('Name', { exact: false }).fill('Stale draft');
    const other = await context.newPage();
    await openData(other);
    const data = other.getByRole('region', { name: 'Data', exact: true });
    await data.getByRole('textbox', { name: 'Name, record 1', exact: true }).fill('Remote update');
    await data.getByRole('textbox', { name: 'Name, record 1', exact: true }).press('Enter');
    await expect(form.getByRole('alert')).toContainText('This record or its fields changed');
    await expect(form.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    await expect(form.getByLabel('Name', { exact: false })).toHaveValue('Remote update');
    await other.close();
});

test('hides Edit record in a preview with no selected-record binding', async ({ page }) => {
    const { document, detail } = recordDetailFixture();
    delete detail.dataList;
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
    await expect(preview.getByRole('button', { name: 'Ada', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Edit record', exact: true })).toHaveCount(0);
});

test('refuses a record that breaks a rule and shows each message where it belongs', async ({
    page
}, info) => {
    const preview = await openFormPlayer(page, (document) => {
        document.dataRules.adult = {
            id: 'adult',
            entityId: 'customers',
            check: {
                kind: 'greater',
                left: { kind: 'field', fieldId: 'age' },
                right: { kind: 'value', value: 17 }
            },
            message: 'Customers must be adults.',
            fieldId: 'age',
            order: 0
        };
        document.dataRules.active = {
            id: 'active',
            entityId: 'customers',
            when: {
                kind: 'equals',
                left: { kind: 'field', fieldId: 'active' },
                right: { kind: 'value', value: false }
            },
            check: {
                kind: 'contains',
                left: { kind: 'field', fieldId: 'name' },
                right: { kind: 'value', value: '(inactive)' }
            },
            message: 'Mark inactive customers in their name.',
            order: 1
        };
    });
    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await form.getByLabel('Age', { exact: false }).fill('12');
    await form.getByLabel('Active', { exact: false }).selectOption('false');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form.getByText('Customers must be adults.', { exact: true })).toBeVisible();
    await expect(form.getByLabel('Age', { exact: false })).toHaveAttribute('aria-invalid', 'true');
    await expect(
        form.getByText('Mark inactive customers in their name.', { exact: true })
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('record-form-rules.png') });
    // Fixing a value clears its shown message without waiting for Save.
    await form.getByLabel('Age', { exact: false }).fill('40');
    await expect(form.getByText('Customers must be adults.', { exact: true })).toHaveCount(0);
    await form.getByLabel('Name', { exact: false }).fill('Ada (inactive)');
    await expect(
        form.getByText('Mark inactive customers in their name.', { exact: true })
    ).toHaveCount(0);
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(preview.getByRole('textbox', { name: 'Ada (inactive)', exact: true })).toHaveValue(
        'Ada (inactive)'
    );
});

test('updates a record field from a control action on the detail screen and resets it', async ({
    page
}) => {
    const preview = await openFormPlayer(page, (document) => {
        const template = document.shapes.name;
        if (template.type !== 'instance') {
            throw new Error('Expected instance');
        }
        document.shapes.promote = {
            ...structuredClone(template),
            id: 'promote',
            name: 'Promote',
            order: 'a6',
            parentFrameId: 'details',
            position: { x: 424, y: 180 },
            dataList: undefined,
            overrides: { label: 'Promote' },
            interactions: {
                activate: {
                    type: 'recordField',
                    change: 'set',
                    entityId: 'customers',
                    fieldId: 'name',
                    value: 'VIP Ada'
                }
            }
        };
        document.shapes.resetName = {
            ...structuredClone(template),
            id: 'resetName',
            name: 'Reset name',
            order: 'a7',
            parentFrameId: 'details',
            position: { x: 424, y: 240 },
            dataList: undefined,
            overrides: { label: 'Reset name' },
            interactions: {
                activate: {
                    type: 'recordField',
                    change: 'reset',
                    entityId: 'customers',
                    fieldId: 'name'
                }
            }
        };
        document.shapesIds.push('promote', 'resetName');
    });

    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Ada', exact: true })).toHaveValue('Ada');
    await preview.getByRole('button', { name: 'Promote', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'VIP Ada', exact: true })).toHaveValue(
        'VIP Ada'
    );
    await preview.getByRole('button', { name: 'Reset name', exact: true }).click();
    await expect(preview.getByRole('textbox', { name: 'Ada', exact: true })).toHaveValue('Ada');
});

test('keeps a refused record action’s message, drops typed text and applies quick presses', async ({
    page
}) => {
    const preview = await openFormPlayer(page, (document) => {
        const template = document.shapes.name;
        if (template.type !== 'instance') {
            throw new Error('Expected instance');
        }
        const button = (
            id: string,
            y: number,
            action: { change: 'toggle' } | { change: 'set'; value: number } | { change: 'reset' },
            fieldId: string
        ) => {
            document.shapes[id] = {
                ...structuredClone(template),
                id,
                name: id,
                order: `a${id}`,
                parentFrameId: 'details',
                position: { x: 424, y },
                dataList: undefined,
                overrides: { label: id },
                interactions: {
                    activate: { type: 'recordField', entityId: 'customers', fieldId, ...action }
                }
            };
            document.shapesIds.push(id);
        };
        button('Younger', 180, { change: 'set', value: 12 }, 'age');
        button('Switch', 240, { change: 'toggle' }, 'active');
        button('Restore', 300, { change: 'reset' }, 'name');
        document.dataRules.adult = {
            id: 'adult',
            entityId: 'customers',
            check: {
                kind: 'greater',
                left: { kind: 'field', fieldId: 'age' },
                right: { kind: 'value', value: 17 }
            },
            message: 'Customers must be adults.',
            fieldId: 'age',
            order: 0
        };
    });
    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    const input = preview.getByRole('textbox', { name: 'Ada', exact: true });
    await preview.getByRole('button', { name: 'Younger', exact: true }).click();
    await expect(page.getByText('Customers must be adults.', { exact: true })).toBeVisible();

    await input.fill('Typed over');
    await preview.getByRole('button', { name: 'Restore', exact: true }).click();
    await expect(input).toHaveValue('Ada');
    await expect(page.getByText('Customers must be adults.', { exact: true })).toHaveCount(0);

    // A later refusal cannot undo the successful reset of the input.
    await input.fill('Another draft');
    await preview.getByRole('button', { name: 'Restore', exact: true }).evaluate((element) => {
        (element as HTMLElement).click();
        document.querySelector<HTMLButtonElement>('button[aria-label="Younger"]')!.click();
    });
    await expect(page.getByText('Customers must be adults.', { exact: true })).toBeVisible();
    await expect(input).toHaveValue('Ada');

    // Both presses land before the player renders again; the second undoes the first.
    await preview.getByRole('button', { name: 'Switch', exact: true }).evaluate((element) => {
        const key = (element as HTMLElement).dataset.key;
        (element as HTMLElement).click();
        document.querySelector<HTMLElement>(`button[data-key="${key}"]`)!.click();
    });
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    await expect(
        page.getByRole('dialog', { name: 'Edit Customers record' }).getByLabel('Active')
    ).toHaveValue('true');
});

test('starts a record change on a required text field from the Inspector', async ({ page }) => {
    const { document } = recordDetailFixture();
    document.dataFields.years = {
        id: 'years',
        name: 'Years',
        entityId: 'customers',
        type: 'number',
        order: 0,
        required: false
    };
    const template = document.shapes.name;
    if (template.type !== 'instance') {
        throw new Error('Expected instance');
    }
    document.shapes.rename = {
        ...structuredClone(template),
        id: 'rename',
        name: 'Rename button',
        order: 'a6',
        parentFrameId: 'details',
        position: { x: 424, y: 180 },
        dataList: undefined,
        interactions: {}
    };
    document.shapesIds.push('rename');
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(
            serializePersistedState({
                currentDocumentId: document.id,
                documents: { [document.id]: document }
            })
        )
    );
    await openEditor(page, ['Inspector', 'Explorer']);
    await expandExplorer(page);
    await page
        .getByRole('region', { name: 'Explorer', exact: true })
        .getByRole('button', { name: 'Rename button', exact: true })
        .first()
        .click();
    await page.getByRole('button', { name: 'Change record', exact: true }).click();
    const value = page.getByLabel('Value to set Name to', { exact: true });
    await expect(value).toHaveValue('Name');
    await value.fill('Countess');
    await value.press('Tab');
    await expect(value).toHaveValue('Countess');
    const action = page.getByLabel('On activation: action', { exact: true });
    await action.selectOption({ label: 'Add to Years…' });
    const amount = page.getByLabel('Amount to add to Years', { exact: true });
    await expect(amount).toHaveValue('1');
    await amount.fill('-2');
    await amount.press('Tab');
    await expect(amount).toHaveValue('-2');
    await expect(action.locator('option:checked')).toHaveText('Add to Years…');
});

test('increments and decrements numeric state and record fields with rule checks', async ({
    page
}) => {
    const preview = await openFormPlayer(page, (document) => {
        document.prototypeBooleans.clicks = {
            id: 'clicks',
            name: 'Clicks',
            type: 'number',
            initial: 0.1
        };
        document.dataRules.adult = {
            id: 'adult',
            entityId: 'customers',
            check: {
                kind: 'greater',
                left: { kind: 'field', fieldId: 'age' },
                right: { kind: 'value', value: 17 }
            },
            message: 'Customer must be at least 18.',
            fieldId: 'age',
            order: 0
        };
        const template = document.shapes.name;
        if (template.type !== 'instance') {
            throw new Error('Expected instance');
        }
        document.shapes.addYear = {
            ...structuredClone(template),
            id: 'addYear',
            name: 'Add year',
            order: 'a6',
            parentFrameId: 'details',
            position: { x: 424, y: 180 },
            dataList: undefined,
            overrides: { label: '+1 year' },
            interactions: {
                activate: {
                    type: 'recordField',
                    change: 'add',
                    entityId: 'customers',
                    fieldId: 'age',
                    amount: 1
                }
            }
        };
        document.shapes.subYears = {
            ...structuredClone(template),
            id: 'subYears',
            name: 'Subtract 25 years',
            order: 'a7',
            parentFrameId: 'details',
            position: { x: 424, y: 240 },
            dataList: undefined,
            overrides: { label: '-25 years' },
            interactions: {
                activate: {
                    type: 'recordField',
                    change: 'add',
                    entityId: 'customers',
                    fieldId: 'age',
                    amount: -25
                }
            }
        };
        document.shapes.bumpState = {
            ...structuredClone(template),
            id: 'bumpState',
            name: 'Bump clicks',
            order: 'a8',
            parentFrameId: 'details',
            position: { x: 424, y: 300 },
            dataList: undefined,
            stateBindings: { label: 'clicks' },
            interactions: {
                activate: {
                    type: 'state',
                    change: 'add',
                    stateId: 'clicks',
                    amount: 0.2
                }
            }
        };
        document.shapesIds.push('addYear', 'subYears', 'bumpState');
    });

    await preview.getByRole('button', { name: 'Ada', exact: true }).click();
    await preview.getByRole('button', { name: '+1 year', exact: true }).click();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Customers record' });
    await expect(form.getByLabel('Age', { exact: false })).toHaveValue('37');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(form).toHaveCount(0);

    await preview.getByRole('button', { name: '-25 years', exact: true }).click();
    await expect(page.getByText('Customer must be at least 18.', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    await expect(form.getByLabel('Age', { exact: false })).toHaveValue('37');
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();

    await preview.getByRole('button', { name: '0.1', exact: true }).click();
    await expect(preview.getByRole('button', { name: '0.3', exact: true })).toBeVisible();
});
