import { viewTask } from './support/screenViewInspector';
import { expect, test, type Page } from '@playwright/test';
import { screenLayoutsDocument } from '../support/screenLayouts';
import { createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { openEditor, pointer, selectTool } from './support/editor';

async function openLayouts(page: Page, document = screenLayoutsDocument()) {
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openEditor(page, ['Inspector', 'Explorer']);
    await page.getByRole('button', { name: 'More panels', exact: true }).click();

    return {
        mobile: page.locator('#screen-views > [data-screen-view="mobile"]'),
        desktop: page.locator('#screen-views > [data-screen-view="desktop"]'),
        inspector: page.locator('[data-panel="inspector"]')
    };
}

const selectView = (page: Page, id: string) =>
    page.locator(`#frames > [data-frame="${id}"]`).press('Enter');

test('chooses separate artwork, previews the same destination and retains choices after reload', async ({
    page
}) => {
    const { mobile, desktop, inspector } = await openLayouts(page);
    await expect(desktop.locator('[data-cy="Default body"]')).toHaveAttribute('width', '280');
    await expect(mobile.locator('[data-cy="Compact body"]')).toHaveAttribute('width', '200');
    await expect(mobile.locator('[data-cy="Default body"]')).toHaveCount(0);
    await selectView(page, 'mobile');
    await expect(
        page
            .getByRole('region', { name: 'Explorer' })
            .getByRole('button', { name: 'Compact body', exact: true })
    ).toBeVisible();
    const choice = inspector.getByLabel('Design at this size', { exact: true });
    await expect(choice).toHaveValue('compact');
    await expect(inspector.getByRole('button', { name: 'Used in 1 view' })).toBeVisible();
    await expect(inspector.getByText('Edits belong', { exact: false })).toHaveCount(0);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const runtime = page.frameLocator('iframe[title="Application preview"]');
    await expect(runtime.locator('rect[width="200"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await choice.selectOption('');
    await expect(mobile.locator('[data-cy="Default body"]')).toHaveAttribute('width', '220');
    await expect(mobile.locator('[data-cy="Compact body"]')).toHaveCount(0);
    const explorer = page.getByRole('region', { name: 'Explorer' });
    // Each screen is listed once, with the layout of its shown view.
    await expect(explorer.getByRole('button', { name: 'Default body', exact: true })).toHaveCount(
        1
    );
    await expect(explorer.getByRole('button', { name: 'Compact body', exact: true })).toHaveCount(
        0
    );
    await choice.selectOption('compact');
    await page.screenshot({ path: 'test-results/screen-layouts-inspector.png' });
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await selectView(page, 'mobile');
    await expect(choice).toHaveValue('compact');
    await page.setViewportSize({ width: 600, height: 850 });
    await expect(choice).toBeVisible();
    await page.screenshot({ path: 'test-results/screen-layouts-narrow.png' });
});

test('creates a separate design as a copy and draws into it without modifying the others', async ({
    page
}) => {
    const { mobile, desktop, inspector } = await openLayouts(page);
    await selectView(page, 'mobile');
    await inspector.getByRole('button', { name: 'Used in 1 view', exact: true }).click();
    await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Create an independent layout…' })
        .click();
    await expect(page.getByRole('dialog').getByLabel('Layout name')).toBeFocused();
    await page.getByRole('dialog').getByLabel('Layout name').fill('Tablet');
    await page.getByRole('dialog').getByRole('button', { name: 'Create', exact: true }).click();
    await expect(inspector.getByLabel('Design at this size')).not.toHaveValue('compact');
    await expect(inspector.getByLabel('Design at this size')).toContainText('Tablet');
    await expect(mobile.locator('[data-cy="Compact body"]')).toHaveCount(1);
    await expect(mobile.locator('g[data-shape-id]')).toHaveCount(1);
    await selectTool(page, 'Draws a rectangle or square');
    await pointer(page, 'pointerdown', {
        x: 540,
        y: 140,
        target: '#screen-views > [data-screen-view="mobile"] > rect'
    });
    await pointer(page, 'pointermove', { x: 600, y: 190 });
    await pointer(page, 'pointerup', { x: 600, y: 190 });
    await expect(mobile.locator('g[data-shape-id]')).toHaveCount(2);
    await expect(desktop.locator('[data-cy="Default body"]')).toHaveAttribute('width', '280');
    await selectView(page, 'mobile');
    await inspector.getByLabel('Design at this size').selectOption('compact');
    await expect(mobile.locator('[data-cy="Compact body"]')).toHaveCount(1);
    await expect(mobile.locator('g[data-shape-id]')).toHaveCount(1);
    const settings = await viewTask(page, 'Page & layout settings…');
    await settings
        .getByRole('button', { name: 'Edit selected layout settings', exact: true })
        .click();
    await expect(inspector).toContainText('Size and position follow each size of the page');
    await expect(inspector.getByLabel('Width', { exact: true })).toHaveCount(0);
    await expect(inspector.getByLabel('Frame parent', { exact: true })).toHaveCount(0);
});

test('previews an alternate while the unused default layout overflows', async ({ page }) => {
    const document = screenLayoutsDocument();
    const body = document.shapes.body;

    if (body.type !== 'rectangle') {
        throw new Error('Expected rectangle fixture');
    }

    body.size.height = 500;
    const { mobile } = await openLayouts(page, document);
    await selectView(page, 'mobile');
    await expect(mobile).not.toContainText('Contents overflow');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const runtime = page.frameLocator('iframe[title="Application preview"]');
    await expect(runtime.locator('rect[width="200"]')).toHaveCount(1);
});

test('renames a view without changing its page, and shows the scope of shared artwork', async ({
    page
}) => {
    const { inspector } = await openLayouts(page);
    await selectView(page, 'mobile');
    const name = inspector.getByLabel('Shown name', { exact: true });
    await name.fill('Discarded');
    await name.press('Escape');
    await expect(name).toHaveValue('Mobile');
    await name.fill('Phone');
    await name.press('Enter');
    const explorer = page.getByRole('region', { name: 'Explorer' });
    await expect(explorer.getByRole('button', { name: 'Home · Phone', exact: true })).toBeVisible();
    await expect(explorer.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
    await inspector.getByLabel('Design at this size').selectOption('');
    const usage = inspector.getByRole('button', { name: 'Used in 2 views', exact: true });
    await expect(usage.locator('.lucide-panels-top-left')).toHaveCount(1);
    await usage.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Home · Phone', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Home · Desktop', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await selectView(page, 'mobile');
    await expect(name).toHaveValue('Phone');
    await expect(usage).toBeVisible();
});

test('keeps missing-layout warnings visible and settings fields styled', async ({ page }) => {
    const document = screenLayoutsDocument();
    document.frames.mobile.layoutId = 'removed-layout';
    const { inspector } = await openLayouts(page, document);
    await selectView(page, 'mobile');
    await expect(inspector.getByRole('status')).toHaveCount(1);
    await expect(inspector.getByRole('status')).toContainText('selected layout is missing');
    const dialog = await viewTask(page, 'Page & layout settings…');
    const pageName = dialog.getByLabel('Page name', { exact: true });
    await expect(pageName).toHaveCSS('min-height', '40px');
    await page.screenshot({ path: 'test-results/screen-layout-settings.png' });
    await page.setViewportSize({ width: 600, height: 850 });
    await page.screenshot({ path: 'test-results/screen-layout-settings-narrow.png' });
    await pageName.fill('Discarded');
    await pageName.press('Escape');
    await expect(pageName).toHaveValue('Home');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await inspector.getByLabel('Design at this size').selectOption('');
    await expect(inspector.getByRole('status')).toHaveCount(0);
});

for (const mode of ['explicit', 'automatic', 'locked view', 'locked layout'] as const) {
    test(`drops onto Screen views: ${mode}`, async ({ page }) => {
        const source = screenLayoutsDocument();
        if (mode === 'automatic') {
            delete source.frames.mobile.layoutId;
            source.frames.mobile.layoutMode = 'auto';
            source.frames.home.responsiveLayouts = {
                compact: { minWidth: 0, layoutId: 'compact' }
            };
        }
        source.frames.mobile.locked = mode === 'locked view';
        source.frames.compact.locked = mode === 'locked layout';
        const loose = createShape({
            type: 'rectangle',
            name: 'Loose',
            order: 'a2',
            position: { x: 800, y: 400 },
            size: { width: 40, height: 30 }
        });
        const document = createDocument({
            ...source,
            shapes: { ...source.shapes, [loose.id]: loose }
        });
        await openLayouts(page, document);
        await selectView(page, 'desktop');
        const explorer = page.getByRole('region', { name: 'Explorer' });
        const name = explorer.getByRole('button', { name: 'Loose', exact: true });
        await name
            .locator('..')
            .dragTo(explorer.getByRole('button', { name: 'Home · Mobile', exact: true }));
        await selectView(page, 'mobile');
        await name.click();
        const parent = page.getByLabel('Selection parent', { exact: true });
        const locked = mode === 'locked view' || mode === 'locked layout';
        await expect(parent).toHaveValue(locked ? '' : 'compact');
        if (locked) {
            return;
        }
        await page.locator('body').click({ position: { x: 5, y: 5 } });
        await page.keyboard.press('ControlOrMeta+z');
        await name.click();
        await expect(parent).toHaveValue('');
    });
}
