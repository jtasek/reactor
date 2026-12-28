import { expect, test } from '@playwright/test';
import { recordDetailFixture } from '../support/dataList';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { expandExplorer, openEditor } from './support/editor';
import { showDataTab } from './support/dataView';

test.use({ locale: 'en-US' });

function savedDates() {
    const { document } = recordDetailFixture();
    const template = document.shapes.name;
    if (template.type !== 'instance') {
        throw new Error('Expected instance');
    }
    document.shapes.schedule = {
        ...structuredClone(template),
        id: 'schedule',
        name: 'Schedule button',
        order: 'a6',
        parentFrameId: 'details',
        position: { x: 424, y: 180 },
        dataList: undefined,
        interactions: {}
    };
    document.shapesIds.push('schedule');
    document.dataFields.due = {
        id: 'due',
        name: 'Due',
        entityId: 'customers',
        type: 'date',
        order: 0,
        required: false
    };
    document.dataRecords.ada.values.due = 'next week';
    document.dataRecords.grace.values.due = '2026-06-10';

    return JSON.stringify(
        serializePersistedState({
            documents: { [document.id]: document },
            currentDocumentId: document.id
        })
    );
}

test('shows a value that is not a date, and drops an unfinished one', async ({ page }) => {
    await page.addInitScript((saved) => localStorage.setItem('reactor', saved), savedDates());
    await openEditor(page, ['Data']);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await showDataTab(panel, 'Records');
    const ada = panel.getByLabel('Due, record 1', { exact: true });
    await expect(ada).toHaveValue('next week');
    await expect(ada).toHaveAttribute('type', 'text');
    await ada.fill('');
    await ada.press('Enter');
    await expect(ada).toHaveAttribute('type', 'date');
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toHaveCount(0);

    const grace = panel.getByLabel('Due, record 2', { exact: true });
    await grace.focus();
    await page.keyboard.press('Delete');
    await page.keyboard.press('Shift+Tab');
    await expect(grace).toHaveValue('2026-06-10');
    await grace.focus();
    await page.keyboard.type('07042027');
    await page.keyboard.press('Enter');
    await expect(grace).toHaveValue('2027-07-04');
    await expect(panel.getByRole('alert')).toHaveCount(0);
});

test('types the date a control sets, as one undo step', async ({ page }) => {
    await page.addInitScript((saved) => localStorage.setItem('reactor', saved), savedDates());
    await openEditor(page, ['Explorer', 'Inspector']);
    await expandExplorer(page);
    await page
        .getByRole('region', { name: 'Explorer', exact: true })
        .getByRole('button', { name: 'Schedule button', exact: true })
        .first()
        .click();
    await page.getByRole('button', { name: 'Change record', exact: true }).click();
    await page
        .getByLabel('On activation: action', { exact: true })
        .selectOption({ label: 'Set Due to…' });
    const value = page.getByLabel('Value to set Due to', { exact: true });
    const today = await value.inputValue();
    await value.focus();
    await page.keyboard.type('07042027');
    await page.keyboard.press('Enter');
    await expect(value).toHaveValue('2027-07-04');
    await page
        .getByRole('list', { name: 'Commands' })
        .getByRole('button', { name: 'Undo', exact: true })
        .click();
    await expect(value).toHaveValue(today);
});
