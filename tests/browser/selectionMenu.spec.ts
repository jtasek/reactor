import { expect, test } from '@playwright/test';
import { createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { drawRect, handles, openEditor, shapes } from './support/editor';

test('the selection’s menu fades in over the selection, runs commands and hides during a drag', async ({
    page
}) => {
    await openEditor(page);
    await drawRect(page, { x: 300, y: 200 }, { x: 500, y: 300 });

    const surface = (await page.locator('svg#surface').boundingBox())!;
    const moveTo = (x: number, y: number, steps = 1) =>
        page.mouse.move(surface.x + x, surface.y + y, { steps });
    const toolbar = page.getByRole('button', { name: 'More selection actions' });
    const menu = toolbar.locator('..');

    await moveTo(700, 500);
    await expect(menu).toHaveCSS('opacity', '0');

    await moveTo(400, 250);
    await expect(menu).toHaveCSS('opacity', '1');

    // It sits beside the box's top right corner, and stays while the pointer goes to it.
    const bar = (await toolbar.boundingBox())!;

    expect(Math.round(bar.x - surface.x)).toBe(506);
    expect(Math.round(bar.y + bar.height - surface.y)).toBe(194);

    await moveTo(480, 205);
    await moveTo(520, 180, 25);
    await expect(menu).toHaveCSS('opacity', '1');

    // Coming from elsewhere, the pointer does not bring it up where it would be.
    await moveTo(700, 500);
    await moveTo(520, 180);
    await expect(menu).toHaveCSS('opacity', '0');

    // During a drag it is gone.
    await moveTo(400, 250);
    await page.mouse.down();
    await moveTo(420, 270, 5);
    await expect(toolbar).toHaveCount(0);
    await page.mouse.up();
    await expect(toolbar).toHaveCount(1);

    await toolbar.click();
    const actions = page.locator('[data-cy="context-menu"]');
    await expect(actions.getByRole('menuitem', { name: /^Hide/ })).toBeVisible();
    await actions.getByRole('menuitem', { name: /^Clone/ }).click();
    await expect(shapes(page)).toHaveCount(2);

    await toolbar.press('Enter');
    await actions.getByRole('menuitem', { name: /^Delete/ }).click();
    await expect(shapes(page)).toHaveCount(1);
    await expect(toolbar).toHaveCount(0);
});

test('Create component in the selection menu replaces the selected shape with an instance', async ({
    page
}) => {
    const shape = createShape({
        type: 'rectangle',
        name: 'Artwork',
        order: 'a0',
        // Keep the selection menu clear of the floating Explorer panel.
        position: { x: 600, y: 200 },
        size: { width: 40, height: 40 }
    });
    const document = createDocument({ shapes: { [shape.id]: shape } });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });

    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await openEditor(page, ['Explorer']);
    const explorer = page.getByRole('region', { name: 'Explorer' });
    await explorer.getByRole('button', { name: 'Artwork' }).click();
    const surface = (await page.locator('svg#surface').boundingBox())!;
    await page.mouse.move(surface.x + 620, surface.y + 220);

    const menu = page.getByRole('button', { name: 'More selection actions' });
    await menu.click();
    await page.getByRole('menuitem', { name: /^Create component/ }).click();

    const layers = explorer.getByRole('region', { name: 'Canvas' });
    const components = explorer.getByRole('region', { name: 'Components' });

    await expect(layers.getByRole('button', { name: 'component-1' })).toBeVisible();
    await expect(components.getByRole('button', { name: 'Artwork' })).toBeVisible();
    await expect(shapes(page)).toHaveCount(1);
});

test('the menu stays inside the window at its right edge', async ({ page }) => {
    await openEditor(page);

    const { width } = page.viewportSize()!;

    await drawRect(page, { x: width - 90, y: 300 }, { x: width - 30, y: 350 });

    const toolbar = page.getByRole('button', { name: 'More selection actions' });

    await expect(toolbar).toBeAttached();

    const bar = (await toolbar.boundingBox())!;

    expect(bar.x + bar.width).toBeLessThan(width - 90);
});

test('the edge menu preserves a mixed selection and restores keyboard focus', async ({ page }) => {
    await openEditor(page);
    await drawRect(page, { x: 300, y: 200 }, { x: 340, y: 240 });
    await drawRect(page, { x: 400, y: 200 }, { x: 440, y: 240 });
    await drawRect(page, { x: 500, y: 200 }, { x: 540, y: 240 });

    const surface = (await page.locator('svg#surface').boundingBox())!;
    const moveTo = (x: number, y: number) => page.mouse.move(surface.x + x, surface.y + y);
    const boxSelect = async (from: [number, number], to: [number, number]) => {
        await moveTo(...from);
        await page.mouse.down();
        await moveTo(...to);
        await page.mouse.up();
    };

    // A group and a shape: Group and Ungroup both apply.
    await boxSelect([280, 180], [460, 260]);
    await page.keyboard.press('ControlOrMeta+g');
    await boxSelect([280, 180], [560, 260]);

    const toolbar = page.getByRole('button', { name: 'More selection actions' });

    await toolbar.press('Enter');
    const actions = page.locator('[data-cy="context-menu"]');
    await expect(actions.getByRole('menuitem', { name: /^Ungroup/ })).toBeEnabled();
    await expect(actions.getByRole('menuitem', { name: /^Group/ })).toBeEnabled();
    await expect(actions.locator('button:focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(toolbar).toBeFocused();
    await expect(actions).toHaveCount(0);
});

test('a click selects a locked shape for its menu, and a drag from it does not move it', async ({
    page
}) => {
    await openEditor(page);
    await drawRect(page, { x: 300, y: 200 }, { x: 500, y: 300 });

    const surface = (await page.locator('svg#surface').boundingBox())!;
    const moveTo = (x: number, y: number) => page.mouse.move(surface.x + x, surface.y + y);
    const drag = async (from: [number, number], to: [number, number]) => {
        await moveTo(...from);
        await page.mouse.down();
        await moveTo(...to);
        await page.mouse.up();
    };
    const click = (x: number, y: number) => drag([x, y], [x, y]);
    const selectionMenu = page.getByRole('button', { name: 'More selection actions' });
    const actions = page.locator('[data-cy="context-menu"]');
    const rect = shapes(page).locator('rect').first();

    await moveTo(400, 250);
    await selectionMenu.click();
    await actions.getByRole('menuitem', { name: /^Lock/ }).click();
    await click(700, 500);
    await expect(selectionMenu).toHaveCount(0);

    // Hovering it shows no menu; a click selects it, without handles.
    await moveTo(400, 250);
    await expect(selectionMenu).toHaveCount(0);
    await click(400, 250);
    await expect(
        page.getByRole('list', { name: 'Commands' }).getByRole('button', { name: 'Unlock' })
    ).toBeEnabled();
    await expect(handles(page)).toHaveCount(0);

    await drag([400, 250], [450, 280]);
    await expect(rect).toHaveAttribute('x', '300');

    await click(400, 250);
    await selectionMenu.click();
    await actions.getByRole('menuitem', { name: /^Unlock/ }).click();
    await drag([400, 250], [450, 280]);
    await expect(rect).toHaveAttribute('x', '350');
});

test('a click on a locked group, between its shapes too, selects it for its menu', async ({
    page
}) => {
    await openEditor(page);
    await drawRect(page, { x: 300, y: 200 }, { x: 340, y: 240 });
    await drawRect(page, { x: 440, y: 200 }, { x: 480, y: 240 });

    const surface = (await page.locator('svg#surface').boundingBox())!;
    const moveTo = (x: number, y: number) => page.mouse.move(surface.x + x, surface.y + y);
    const click = async (x: number, y: number) => {
        await moveTo(x, y);
        await page.mouse.down();
        await page.mouse.up();
    };
    const selectionMenu = page.getByRole('button', { name: 'More selection actions' });
    const actions = page.locator('[data-cy="context-menu"]');

    await moveTo(280, 180);
    await page.mouse.down();
    await moveTo(500, 260);
    await page.mouse.up();
    await page.keyboard.press('ControlOrMeta+g');
    await moveTo(320, 220);
    await selectionMenu.click();
    await actions.getByRole('menuitem', { name: /^Lock/ }).click();
    await click(700, 500);
    await expect(selectionMenu).toHaveCount(0);

    await click(390, 220);
    await expect(
        page.getByRole('list', { name: 'Commands' }).getByRole('button', { name: 'Unlock' })
    ).toBeEnabled();

    // Its menu is over the whole group's box, at the last shape's right edge.
    const bar = (await selectionMenu.boundingBox())!;

    expect(Math.round(bar.x - surface.x)).toBe(486);
});
