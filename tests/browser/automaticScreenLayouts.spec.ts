import { expect, test, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { automaticLayoutsPrototype } from '../support/automaticScreenLayouts';
import { openEditor } from './support/editor';
import { backToCanvas, openPrototype, setPrototypeSetting } from './support/prototypeControls';
import { viewTask } from './support/screenViewInspector';

async function openLayouts(page: Page, compatible = true) {
    const document = automaticLayoutsPrototype(compatible);
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openEditor(page, ['Inspector', 'Explorer']);
    await page.getByRole('button', { name: 'More panels', exact: true }).click();
    await page.locator('#frames > [data-frame="view"]').press('Enter');
}

async function openPlayer(page: Page, compatible = true) {
    await openLayouts(page, compatible);

    return openPrototype(page);
}

const width = (page: Page, value: string) => setPrototypeSetting(page, 'Prototype width', value);

test('authors width rules and preserves Auto and manual choices through resize and reload', async ({
    page
}) => {
    await openLayouts(page);
    const inspector = page.locator('[data-panel="inspector"]');
    const artwork = page.locator('#screen-views > [data-screen-view="view"]');
    await expect(inspector.getByLabel('Design at this size')).toHaveValue('__auto');
    await expect(artwork.locator('[data-shape-id="name"]')).toHaveCount(1);
    await inspector.getByLabel('Shown width', { exact: true }).fill('640');
    await inspector.getByLabel('Shown width', { exact: true }).press('Tab');
    await expect(artwork.locator('[data-shape-id="wide-name"]')).toHaveCount(1);
    await inspector.getByLabel('Shown width', { exact: true }).fill('320');
    await inspector.getByLabel('Shown width', { exact: true }).press('Tab');
    await expect(artwork.locator('[data-shape-id="name"]')).toHaveCount(1);

    // Typing a width saves once, on leaving the field: one undo restores 640.
    const settings = await viewTask(page, 'Page & design settings…');
    const ruleWidth = settings.getByLabel('Design rule 1 minimum width');
    await ruleWidth.fill('');
    await ruleWidth.pressSequentially('300');
    await expect(artwork.locator('[data-shape-id="name"]')).toHaveCount(1);
    await ruleWidth.press('Tab');
    await expect(artwork.locator('[data-shape-id="wide-name"]')).toHaveCount(1);
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+z');
    await viewTask(page, 'Page & design settings…');
    await expect(ruleWidth).toHaveValue('640');
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await viewTask(page, 'Page & design settings…');
    await expect(ruleWidth).toHaveValue('300');
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(artwork.locator('[data-shape-id="wide-name"]')).toHaveCount(1);
    await expect(inspector.getByLabel('Design at this size')).toHaveValue('__auto');
    await inspector.getByLabel('Design at this size').selectOption('');
    await expect(artwork.locator('[data-shape-id="name"]')).toHaveCount(1);
    await viewTask(page, 'Page & design settings…');
    await ruleWidth.fill('0');
    await ruleWidth.press('Enter');
    await expect(artwork.locator('[data-shape-id="name"]')).toHaveCount(1);
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await inspector.getByLabel('Design at this size').selectOption('__auto');
    await expect(artwork.locator('[data-shape-id="wide-name"]')).toHaveCount(1);
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await page.locator('#frames > [data-frame="view"]').press('Enter');
    await expect(inspector.getByLabel('Design at this size')).toHaveValue('__auto');
    await viewTask(page, 'Page & design settings…');
    await expect(ruleWidth).toHaveValue('0');
    await settings.getByRole('button', { name: 'Done', exact: true }).click();
    await page.screenshot({ path: 'test-results/automatic-layout-inspector.png' });
    await page.setViewportSize({ width: 600, height: 850 });
    await expect(inspector.getByLabel('Design at this size')).toBeVisible();
    await page.screenshot({ path: 'test-results/automatic-layout-inspector-narrow.png' });
});

test('keeps compatible input and navigation through thresholds and local inspection choices', async ({
    page
}) => {
    const runtime = await openPlayer(page);
    const input = runtime.getByRole('textbox', { name: 'Your name', exact: true });
    await input.fill('Ada');
    await width(page, '639');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '0 0 639 480'
    );
    await expect(input).toHaveValue('Ada');
    await width(page, '640');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '1000 0 640 480'
    );
    await expect(input).toHaveValue('Ada');
    await page.getByLabel('Design', { exact: true }).selectOption('"home"');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '0 0 640 480'
    );
    await width(page, '900');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '0 0 900 480'
    );
    await expect(input).toHaveValue('Ada');
    await runtime.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByLabel('Page', { exact: true })).toHaveValue('details');
    await width(page, '800');
    await expect(page.getByLabel('Page', { exact: true })).toHaveValue('details');
    await page.getByLabel('Page', { exact: true }).selectOption('home');
    await expect(page.getByLabel('Design', { exact: true })).toHaveValue('"home"');
    await expect(input).toHaveValue('Ada');
    await page.getByLabel('Design', { exact: true }).selectOption('null');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '1000 0 800 480'
    );
    await expect(input).toHaveValue('Ada');
    await page.screenshot({ path: 'test-results/automatic-layout-preview.png' });
    await page.getByRole('button', { name: 'Restart prototype' }).click();
    await expect(input).toHaveValue('Your name');
    await backToCanvas(page);
    await expect(
        page.locator('[data-panel="inspector"]').getByLabel('Design at this size')
    ).toHaveValue('__auto');
    await expect(
        page.locator('#screen-views > [data-screen-view="view"] [data-shape-id="name"]')
    ).toHaveCount(1);
});

test('resets incompatible inputs instead of transferring values between different properties', async ({
    page
}) => {
    const runtime = await openPlayer(page, false);
    const input = runtime.getByRole('textbox', { name: 'Your name', exact: true });
    await input.fill('Ada');
    await width(page, '800');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '1000 0 800 480'
    );
    await expect(input).toHaveValue('Your name');
    await input.fill('Grace');
    await width(page, '320');
    await expect(runtime.locator('svg[aria-label="Home"]')).toHaveAttribute(
        'viewBox',
        '0 0 320 480'
    );
    await expect(input).toHaveValue('Your name');
});

test('edits an instance input identity through the Inspector and persists it', async ({ page }) => {
    await openLayouts(page);
    const explorer = page.getByRole('region', { name: 'Explorer' });
    await explorer.getByRole('button', { name: 'Name field', exact: true }).click();
    const identity = page.getByLabel('Input identity', { exact: true });
    await expect(identity).toHaveValue('person-name');
    // Typed key by key, so a space survives until the field saves on leaving it.
    await identity.fill('');
    await identity.pressSequentially('billing name ');
    await expect(identity).toHaveValue('billing name ');
    await identity.press('Tab');
    await expect(identity).toHaveValue('billing name');
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await explorer.getByRole('button', { name: 'Name field', exact: true }).click();
    await expect(identity).toHaveValue('billing name');
});

test('replaces a just-committed view width without appending the previous value', async ({
    page
}) => {
    await openLayouts(page);
    const inspector = page.locator('[data-panel="inspector"]');
    const width = inspector.getByLabel('Shown width', { exact: true });
    const artwork = page.locator('#screen-views > [data-screen-view="view"]');

    // Each replacement follows the canvas update immediately, while the field's previous
    // commit may still have pending React effects. Exercise both responsive layouts.
    const replacements = 12;
    for (let iteration = 0; iteration < replacements; iteration += 1) {
        for (const [value, shape] of [
            ['640', 'wide-name'],
            ['320', 'name']
        ]) {
            await width.fill(value);
            await width.press('Tab');
            await expect(artwork.locator(`[data-shape-id="${shape}"]`)).toHaveCount(1);
        }
    }
});
