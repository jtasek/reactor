import { expect, test, type Page } from '@playwright/test';
import {
    clickCommand,
    commandMenuItem,
    drawRect,
    openEditor,
    pointer,
    shapes
} from './support/editor';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

/** Presses the platform's copy, cut or paste keys, as a person would. */
const press = (page: Page, key: 'c' | 'x' | 'v') => page.keyboard.press(`ControlOrMeta+${key}`);

const clipboardText = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

test('copies, cuts and pastes shapes with the keyboard', async ({ page }) => {
    await openEditor(page);
    await drawRect(page, { x: 100, y: 100 }, { x: 160, y: 140 });

    await press(page, 'c');
    expect(JSON.parse(await clipboardText(page))).toMatchObject({ format: 'reactor/shapes' });

    // The paste is centered where the canvas was last pressed: a 60 by 40 box about (400, 300).
    await pointer(page, 'pointerdown', { x: 400, y: 300 });
    await pointer(page, 'pointerup', { x: 400, y: 300 });
    await press(page, 'v');
    await expect(shapes(page)).toHaveCount(2);
    await expect(shapes(page).nth(1).locator('rect[data-cy]')).toHaveAttribute('x', '370');
    await expect(shapes(page).nth(1).locator('rect[data-cy]')).toHaveAttribute('y', '280');

    await press(page, 'x');
    await expect(shapes(page)).toHaveCount(1);

    await press(page, 'v');
    await expect(shapes(page)).toHaveCount(2);
});

test('leaves copying and pasting in a text field to the field', async ({ page }) => {
    await openEditor(page, ['Command Line']);
    await drawRect(page, { x: 100, y: 100 }, { x: 160, y: 140 });
    await press(page, 'c');

    const input = page.getByRole('combobox', { name: 'Command' });

    await input.focus();
    await press(page, 'v');

    await expect(shapes(page)).toHaveCount(1);
    await expect(input).toHaveValue(await clipboardText(page));
});

test('copies the selected shapes after their text was double-clicked or dragged across', async ({
    page
}) => {
    await openEditor(page);
    await page.keyboard.press('t');
    await page.mouse.click(300, 300);
    await page.keyboard.type('Words');
    await page.keyboard.press('Enter');
    await page.keyboard.press('v');
    await page.mouse.click(600, 600);
    await page.mouse.dblclick(310, 295);
    await page.mouse.move(250, 250);
    await page.mouse.down();
    await page.mouse.move(400, 330, { steps: 5 });
    await page.mouse.up();
    await press(page, 'c');

    expect(JSON.parse(await clipboardText(page))).toMatchObject({
        format: 'reactor/shapes',
        shapes: [{ type: 'text', value: 'Words' }]
    });
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
});

test('leaves the clipboard as it was when nothing is selected', async ({ page }) => {
    await openEditor(page);
    await page.evaluate(() => navigator.clipboard.writeText('kept'));

    const focused = await page.evaluateHandle(() => document.activeElement);

    await press(page, 'c');
    await press(page, 'x');

    expect(await clipboardText(page)).toBe('kept');
    expect(await page.evaluate((element) => document.activeElement === element, focused)).toBe(
        true
    );
});

test('the clipboard keys select the hidden field in an editor opened from the documents', async ({
    page
}) => {
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Open Untitled', exact: true }).click();
    await expect(page.locator('svg#surface')).toBeVisible();

    // Safari sends no clipboard event without selected text, so the keys select this field's.
    const field = page.locator('textarea[aria-label="Clipboard"]');

    await field.evaluate((element) =>
        element.addEventListener('focus', () => element.setAttribute('data-focused', ''))
    );
    await press(page, 'c');

    await expect(field).toHaveAttribute('data-focused');
});

test('the command bar and the command line copy, cut and paste', async ({ page }) => {
    await openEditor(page, ['Command Line']);

    const input = page.getByRole('combobox', { name: 'Command' });

    await page.getByRole('button', { name: 'More commands', exact: true }).click();
    // What can't run now is left out.
    await expect(commandMenuItem(page, 'Copy')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await drawRect(page, { x: 100, y: 100 }, { x: 160, y: 140 });

    await clickCommand(page, 'Copy');
    await expect.poll(() => clipboardText(page)).toContain('reactor/shapes');
    await clickCommand(page, 'Paste');
    await expect(shapes(page)).toHaveCount(2);

    await clickCommand(page, 'Cut');
    await expect(shapes(page)).toHaveCount(1);

    await input.fill('paste');
    await input.press('Enter');
    await expect(shapes(page)).toHaveCount(2);
});

test('a first notice stays usable when its icons cannot load', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await openEditor(page);
    await page.route(/\.js$/, (route) => route.abort());
    const failedScript = page.waitForEvent(
        'requestfailed',
        (request) => request.resourceType() === 'script'
    );
    await page.evaluate(() => navigator.clipboard.writeText('not shapes'));
    await page
        .getByRole('list', { name: 'Commands', exact: true })
        .getByRole('button', { name: 'Paste', exact: true })
        .click();
    await failedScript;

    const notice = page.getByRole('alert').filter({
        hasText: 'The clipboard holds no shapes to paste.'
    });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('button', { name: 'Dismiss' })).toHaveText('Dismiss');
    await expect(page.locator('svg#surface')).toBeVisible();
    await drawRect(page, { x: 100, y: 100 }, { x: 160, y: 140 });
    await expect(shapes(page)).toHaveCount(1);
    await expect(notice).toBeVisible();
    await notice.getByRole('button', { name: 'Dismiss' }).click();
    await expect(notice).toHaveCount(0);
    expect(errors).toEqual([]);
});
