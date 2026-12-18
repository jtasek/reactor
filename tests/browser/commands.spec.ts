import { expect, test } from '@playwright/test';
import {
    clickCommand,
    commandMenuItem,
    drawRect,
    openEditor,
    pointer,
    shapes
} from './support/editor';

test('command bar buttons act on the current selection', async ({ page }) => {
    await openEditor(page);

    const bar = page.getByRole('list', { name: 'Commands' });
    const clone = bar.locator('button[title="Clone"]');
    const remove = bar.locator('button[title="Delete"]');

    // Nothing is selected yet, so neither command can run.
    await expect(bar).toContainText('Canvas');
    await expect(clone).toHaveCount(0);

    await drawRect(page, { x: 100, y: 100 }, { x: 150, y: 150 });
    await clone.click();

    await expect(shapes(page)).toHaveCount(2);
    await expect(shapes(page).locator('rect[data-cy][x="110"]')).toHaveCount(1);

    // The clone replaces the selection, so Delete removes only the clone.
    await remove.click();

    await expect(shapes(page)).toHaveCount(1);
    await expect(shapes(page).locator('rect[data-cy]')).toHaveAttribute('x', '100');
    await expect(remove).toHaveCount(0);

    await page.mouse.click(125, 125);
    await expect(remove).toBeEnabled();
    await expect(page.locator('[data-cy="command-info"]')).toBeHidden();
});

test('the command bar offers no commands that do nothing', async ({ page }) => {
    await openEditor(page);

    await page.getByRole('button', { name: 'More commands', exact: true }).click();
    await expect(commandMenuItem(page, 'Reset document')).toBeVisible();
    await expect(page.getByText('Move', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Pan', { exact: true })).toHaveCount(0);
});

test('icon commands show their name in a tooltip and their description below the bar', async ({
    page
}) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openEditor(page);
    await drawRect(page, { x: 300, y: 200 }, { x: 360, y: 260 });
    const bar = page.getByRole('list', { name: 'Commands' });
    const clone = bar.getByRole('button', { name: 'Clone', exact: true });
    const info = page.locator('[data-cy="command-info"]');
    await expect(clone).toHaveAttribute('title', 'Clone');
    await expect(clone).toHaveAttribute('aria-keyshortcuts', /^(Control|Meta)\+D$/);
    await expect(clone).toHaveText('');
    await expect(clone.locator('svg')).toBeVisible();
    await clone.locator('..').hover();
    await expect(info).toHaveText(/^Clone current selection(Ctrl\+D|⌘D)$/);
    // The shortcut is a key cap after the description.
    await expect(info.locator('kbd')).toHaveText(/^(Ctrl\+D|⌘D)$/);
    const bounds = (await bar.boundingBox())!;
    expect((await info.boundingBox())!.y).toBeGreaterThanOrEqual(bounds.y + bounds.height);
    const infoHeight = (await info.boundingBox())!.height;
    await expect(clone.locator('svg')).toHaveCSS('width', '18px');
    await bar
        .locator('li')
        .filter({ hasNot: page.locator('button') })
        .first()
        .hover();
    await expect(info).toHaveText(/^Clone current selection(Ctrl\+D|⌘D)$/);
    expect((await info.boundingBox())!.height).toBe(infoHeight);
    await page.mouse.move(600, 500);
    await expect(info).toHaveText('');
    await expect(info).toBeHidden();
    expect((await bar.boundingBox())!.height).toBe(bounds.height);
    await bar.getByRole('button', { name: 'Delete', exact: true }).focus();
    await expect(info).toHaveText('Delete selected shapes or guidesDelete');
});

test('each command button carries its own description, and a disabled one looks it', async ({
    page
}) => {
    await openEditor(page);

    const bar = page.getByRole('list', { name: 'Commands' });
    const redo = bar.getByRole('button', { name: 'Redo', exact: true });
    const undo = bar.getByRole('button', { name: 'Undo', exact: true });

    // With the pointer on Redo, the focused Undo is still described as itself.
    await redo.locator('..').hover();
    await undo.focus();
    await expect(undo).toHaveAccessibleDescription('Undo your last change, leaving other people’s');
    await expect(page.locator('[data-cy="command-info"]')).toHaveAttribute('aria-hidden', 'true');

    // Nothing has been undone, so Redo cannot run and does not look clickable.
    await expect(redo).toBeDisabled();
    await expect(redo).toHaveCSS('cursor', 'default');
    await expect(redo).not.toHaveCSS('opacity', '1');
});

test('the command bar fits its buttons and the description is a separate panel', async ({
    page
}) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openEditor(page);
    await drawRect(page, { x: 300, y: 200 }, { x: 360, y: 260 });
    const bar = page.getByRole('list', { name: 'Commands' });
    const bounds = (await bar.boundingBox())!;
    const last = (await bar.locator('li').last().boundingBox())!;
    expect(bounds.x + bounds.width - last.x - last.width).toBeLessThanOrEqual(8);
    const container = bar.locator('../..');
    await expect(container).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    // A blur on the container would keep the description panel's own from reaching the canvas.
    await expect(container).toHaveCSS('backdrop-filter', 'none');
    await expect(page.getByRole('button', { name: 'More commands' })).toBeVisible();
    await bar.getByRole('button', { name: 'Clone', exact: true }).locator('..').hover();
    const info = page.locator('[data-cy="command-info"]');
    expect((await info.boundingBox())!.y).toBeGreaterThan(bounds.y + bounds.height);
});

for (const width of [360, 700, 1280]) {
    test(`the command bar fits one row at ${width}px and offers the rest under More`, async ({
        page
    }) => {
        await page.setViewportSize({ width, height: 720 });
        await openEditor(page);
        await drawRect(page, { x: 150, y: 300 }, { x: 190, y: 340 });

        const commandBar = page.getByRole('list', { name: 'Commands' });
        const more = page.getByRole('button', { name: 'More commands', exact: true });
        const bounds = (await commandBar.boundingBox())!;
        const moreBounds = (await more.boundingBox())!;

        const row = (await commandBar.locator('..').boundingBox())!;
        expect(Math.abs(row.x + row.width / 2 - width / 2)).toBeLessThan(1);
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(moreBounds.x + moreBounds.width).toBeLessThanOrEqual(width);
        // The panels docked at the right are not covered.
        if (width >= 1280) {
            expect(moreBounds.x + moreBounds.width).toBeLessThanOrEqual(
                (await page.locator('[data-panel="controlPanel"]').boundingBox())!.x
            );
        }

        // More follows the last command shown, with no gap for the hidden ones.
        const shown = (await commandBar.getByRole('button').last().locator('..').boundingBox())!;
        const moreSlot = (await more.locator('..').boundingBox())!;
        expect(moreSlot.x - (shown.x + shown.width)).toBeLessThanOrEqual(4);

        for (const button of await commandBar.getByRole('button').all()) {
            const box = (await button.boundingBox())!;

            expect(box.y).toBeCloseTo(bounds.y + (bounds.height - box.height) / 2, 0);
            expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        }

        // Secondary actions stay in More even on wide screens.
        await page.setViewportSize({ width: 1920, height: 720 });
        await expect(more).toBeVisible();
        await expect(commandBar.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
        await page.setViewportSize({ width, height: 720 });
        await expect(more).toBeVisible();

        const zoom = page.getByRole('group', { name: 'Canvas zoom' });
        await zoom.getByRole('button', { name: 'Zoom out' }).click();
        await expect(page.locator('svg#surface #camera')).toHaveAttribute(
            'transform',
            'translate(0,0) scale(0.9)'
        );
        await more.click();
        await page.keyboard.press('Escape');
        await expect(more).toBeFocused();
        await more.click();
        await commandMenuItem(page, 'Reset document').click();
        await expect(page.getByRole('dialog', { name: 'Reset document?' })).toBeVisible();
    });
}

test('the command line runs a command on Enter and reports what it cannot run', async ({
    page
}) => {
    await openEditor(page, ['Command Line']);

    const input = page.getByRole('combobox', { name: 'Command' });
    const camera = page.locator('svg#surface #camera');
    const message = page.locator('form', { has: input }).getByRole('status');

    await input.fill('zoom in');
    await expect(camera).toHaveAttribute('transform', 'translate(0,0) scale(1)');

    await input.press('Enter');

    await expect(camera).toHaveAttribute('transform', 'translate(0,0) scale(1.1)');
    await expect(input).toHaveValue('');

    await input.fill('fly');
    await input.press('Enter');

    await expect(message).toHaveText('Unknown command: fly');

    await input.fill('delete');
    await input.press('Enter');

    await expect(message).toHaveText('Delete is not available right now');
    await expect(input).toHaveValue('delete');
});

test('a group is pressed, moved and ungrouped as one', async ({ page }) => {
    await openEditor(page);
    await drawRect(page, { x: 100, y: 100 }, { x: 140, y: 140 });
    await drawRect(page, { x: 200, y: 100 }, { x: 240, y: 140 });

    // Box both, group them, then press one to select and move the whole group.
    await pointer(page, 'pointerdown', { x: 80, y: 80 });
    await pointer(page, 'pointermove', { x: 260, y: 160 });
    await pointer(page, 'pointerup', { x: 260, y: 160 });
    await page.keyboard.press('ControlOrMeta+g');
    await pointer(page, 'pointerdown', { x: 400, y: 400 });
    await pointer(page, 'pointerup', { x: 400, y: 400 });

    await pointer(page, 'pointerdown', { x: 120, y: 120 });
    await pointer(page, 'pointermove', { x: 120, y: 170 });
    await pointer(page, 'pointerup', { x: 120, y: 170 });

    const rects = shapes(page).locator('rect[data-cy]');

    await expect(rects.nth(0)).toHaveAttribute('y', '150');
    await expect(rects.nth(1)).toHaveAttribute('y', '150');

    await page.keyboard.press('ControlOrMeta+Shift+g');
    await pointer(page, 'pointerdown', { x: 400, y: 400 });
    await pointer(page, 'pointerup', { x: 400, y: 400 });
    await pointer(page, 'pointerdown', { x: 120, y: 170 });
    await pointer(page, 'pointermove', { x: 120, y: 200 });
    await pointer(page, 'pointerup', { x: 120, y: 200 });

    await expect(rects.nth(0)).toHaveAttribute('y', '180');
    await expect(rects.nth(1)).toHaveAttribute('y', '150');
});

test('a selected group shows one box with handles, and turns as one', async ({ page }) => {
    await openEditor(page);
    await drawRect(page, { x: 100, y: 100 }, { x: 140, y: 140 });
    await drawRect(page, { x: 200, y: 100 }, { x: 240, y: 140 });
    await pointer(page, 'pointerdown', { x: 80, y: 80 });
    await pointer(page, 'pointermove', { x: 260, y: 160 });
    await pointer(page, 'pointerup', { x: 260, y: 160 });
    await page.keyboard.press('ControlOrMeta+g');

    const groupHandles = page.locator('svg#surface [data-handle][data-group-id]');

    // Eight resize handles and a rotate handle, for the group and none for its shapes.
    await expect(groupHandles).toHaveCount(9);
    await expect(page.locator('svg#surface [data-handle][data-shape-id]')).toHaveCount(0);

    // Drag the rotate handle, above the box's middle at (170, 76), to the right of its center.
    await pointer(page, 'pointerdown', {
        x: 170,
        y: 76,
        target: '[data-group-id][data-type="rotate"]'
    });
    await pointer(page, 'pointermove', { x: 260, y: 120 });
    await pointer(page, 'pointerup', { x: 260, y: 120 });

    const rects = shapes(page).locator('rect[data-cy]');

    // The left square's center (120, 120) turns 90° about (170, 120) to (170, 70).
    await expect(rects.nth(0)).toHaveAttribute('x', '150');
    await expect(rects.nth(0)).toHaveAttribute('y', '50');
});

test('the command bar keeps copy, cut and paste in a group of their own', async ({ page }) => {
    await openEditor(page);

    await drawRect(page, { x: 300, y: 200 }, { x: 360, y: 260 });
    await page.getByRole('button', { name: 'More commands', exact: true }).click();
    const items = await page
        .getByRole('menu', { name: 'More commands' })
        .locator('button, [role="separator"]')
        .evaluateAll((elements) =>
            elements.map((element) => element.querySelector('span')?.textContent ?? '|')
        );
    const copy = items.indexOf('Copy');

    expect(items.slice(copy - 1, copy + 4)).toEqual(['|', 'Copy', 'Cut', 'Paste', '|']);
});

test('the pointer highlights a grouped shape only inside its group', async ({ page }) => {
    await openEditor(page);
    await drawRect(page, { x: 300, y: 100 }, { x: 340, y: 140 });
    await drawRect(page, { x: 400, y: 100 }, { x: 440, y: 140 });
    // Box both, as a drawn shape is selected alone.
    await pointer(page, 'pointerdown', { x: 280, y: 80 });
    await pointer(page, 'pointermove', { x: 460, y: 160 });
    await pointer(page, 'pointerup', { x: 460, y: 160 });
    await page.keyboard.press('ControlOrMeta+g');
    await drawRect(page, { x: 500, y: 100 }, { x: 540, y: 140 });
    await page.mouse.click(700, 500);

    const surface = (await page.locator('svg#surface').boundingBox())!;
    const hover = (x: number, y: number) => page.mouse.move(surface.x + x, surface.y + y);
    // A highlighted shape draws a second rectangle, around itself.
    const rectangles = (index: number) => shapes(page).nth(index).locator('rect');

    await hover(520, 120);
    await expect(rectangles(2)).toHaveCount(2);

    // Over a grouped shape, the group's box is highlighted, not the shape.
    const groupHighlight = page.locator('svg#surface #group-selections rect');

    await expect(groupHighlight).toHaveCount(0);
    await hover(320, 120);
    await expect(rectangles(0)).toHaveCount(1);
    await expect(groupHighlight).toHaveAttribute('width', '140');

    // A click selects the group, and a second one enters it.
    await page.mouse.click(surface.x + 320, surface.y + 120);
    await page.mouse.click(surface.x + 320, surface.y + 120);
    await hover(420, 120);
    await expect(rectangles(1)).toHaveCount(2);
});

test('a group is selected and dragged by its box, between its shapes', async ({ page }) => {
    await openEditor(page);
    await drawRect(page, { x: 300, y: 100 }, { x: 340, y: 140 });
    await drawRect(page, { x: 400, y: 100 }, { x: 440, y: 140 });
    // Box both, as a drawn shape is selected alone.
    await pointer(page, 'pointerdown', { x: 280, y: 80 });
    await pointer(page, 'pointermove', { x: 460, y: 160 });
    await pointer(page, 'pointerup', { x: 460, y: 160 });
    await page.keyboard.press('ControlOrMeta+g');

    const surface = (await page.locator('svg#surface').boundingBox())!;
    const toPageCoordinates = (x: number, y: number) => [surface.x + x, surface.y + y] as const;

    await page.mouse.click(...toPageCoordinates(700, 500));
    await expect(page.locator('[data-handle][data-group-id]')).toHaveCount(0);

    // Hovering the gap highlights the group; pressing there selects it and drags it.
    await page.mouse.move(...toPageCoordinates(370, 120));
    await expect(page.locator('#group-selections > rect')).toHaveCount(1);

    await page.mouse.down();
    await page.mouse.move(...toPageCoordinates(370, 220), { steps: 5 });
    await page.mouse.up();

    const rects = shapes(page).locator('rect[data-cy]');

    await expect(rects.nth(0)).toHaveAttribute('y', '200');
    await expect(rects.nth(1)).toHaveAttribute('y', '200');
    await expect(page.locator('[data-handle][data-group-id]')).toHaveCount(9);
});

test('command line creates with guided parameters, preserves errors and supports undo', async ({
    page
}, testInfo) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    const form = page.locator('form', { has: input });
    await input.fill('create rectangle');
    await input.press('ArrowDown');
    await input.press('Enter');
    await form.getByRole('textbox', { name: 'Width', exact: true }).fill('200');
    await form.getByRole('button', { name: 'Create rectangle', exact: false }).click();
    await expect(shapes(page)).toHaveCount(1);
    await expect(shapes(page).first().locator('rect')).toHaveAttribute('width', '200');
    await page.locator('svg#surface').click({ position: { x: 600, y: 600 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(shapes(page)).toHaveCount(0);
    await input.fill('circle radius=-2');
    await input.press('Enter');
    await expect(form.getByRole('status')).toContainText('radius must be');
    await expect(input).toHaveValue('circle radius=-2');
    await expect(shapes(page)).toHaveCount(0);
    await expect(form.getByRole('button', { name: 'Ask AI' })).toHaveCount(0);
    await input.fill('create text');
    await input.press('ArrowDown');
    await input.press('Enter');
    await page.screenshot({ path: testInfo.outputPath('command-line.png') });
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(form.getByRole('button', { name: 'Create text', exact: false })).toBeVisible();
    const bounds = (await form.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath('command-line-narrow.png') });
});

test('command line accepts property aliases and rejects conflicting spellings', async ({
    page
}) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    const form = page.locator('form', { has: input });
    await input.fill('rectangle w=120 h=32');
    await input.press('Enter');
    await expect(shapes(page).locator('rect')).toHaveAttribute('width', '120');
    await expect(shapes(page).locator('rect')).toHaveAttribute('height', '32');
    await input.fill('circle r=18');
    await input.press('Enter');
    await expect(shapes(page).locator('ellipse')).toHaveAttribute('rx', '18');
    await input.fill('text text="Welcome home" fs=20');
    await input.press('Enter');
    await expect(shapes(page).locator('text')).toContainText('Welcome home');
    await input.fill('rectangle w=120 width=240');
    await input.press('Enter');
    await expect(form.getByRole('status')).toContainText('Parameter width is repeated');
    await expect(input).toHaveValue('rectangle w=120 width=240');
    await expect(shapes(page)).toHaveCount(3);
});

test('Escape returns from a typed edit to search, then closes the palette', async ({ page }) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('rectangle w=80');
    await expect(page.getByRole('listbox', { name: 'Commands' })).toHaveCount(0);
    await input.press('Escape');
    await expect(input).toHaveValue('');
    await input.press('Escape');
    await expect(input).toHaveCount(0);
});

test('Escape in a guided parameter returns to the command field', async ({ page }) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    const form = page.locator('form', { has: input });
    await input.fill('undo');
    await expect(form.getByText(/^Aliases:/)).toHaveCount(0);
    await input.fill('create circle');
    await input.press('ArrowDown');
    await input.press('Enter');
    await expect(form.getByText(/^Aliases:/)).toBeVisible();
    const radius = form.getByRole('textbox', { name: 'Radius', exact: true });
    await radius.fill('');
    await radius.press('Enter');
    await expect(form.getByRole('status')).toHaveText('radius needs a value.');
    await radius.press('Escape');
    await expect(input).toBeFocused();
    await expect(page.getByRole('listbox', { name: 'Commands' })).toBeVisible();
    await input.press('Escape');
    await expect(input).toHaveCount(0);
});

test('command line shows selection edit help only when it applies', async ({ page }) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    const form = page.locator('form', { has: input });
    const help = form.getByText(/^Edit selection:/);
    await input.fill('und');
    await expect(help).toHaveCount(0);
    await input.fill('w=120');
    await expect(help).toBeVisible();
    await expect(form.getByText(/shared Screen artwork/)).toHaveCount(0);
});

test('guided selection edits keep blank values unchanged and undo together', async ({ page }) => {
    await openEditor(page, ['Command Line', 'Explorer']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('rectangle w=80 h=40 name="Box"');
    await input.press('Enter');
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Box', exact: true })
        .click();
    await input.fill('resize');
    await input.press('Enter');
    const form = page.locator('form', { has: input });
    await form.getByRole('textbox', { name: 'Width', exact: true }).fill('240');
    await expect(form.getByRole('textbox', { name: 'Height', exact: true })).toHaveValue('');
    await form.getByRole('button', { name: 'Apply changes', exact: false }).click();
    await expect(shapes(page).locator('rect[data-cy="Box"]')).toHaveAttribute('width', '240');
    await expect(shapes(page).locator('rect[data-cy="Box"]')).toHaveAttribute('height', '40');
    await input.fill('undo');
    await input.press('Enter');
    await expect(shapes(page).locator('rect[data-cy="Box"]')).toHaveAttribute('width', '80');
    await input.fill('rectangle tool');
    await input.press('Enter');
    await expect(input).toHaveCount(0);
});

test('a selection change holds a typed edit until it is applied again', async ({ page }) => {
    await openEditor(page, ['Command Line', 'Explorer']);
    const input = page.getByRole('combobox', { name: 'Command' });
    const form = page.locator('form', { has: input });
    await input.fill('rectangle w=80 h=40 name="First"');
    await input.press('Enter');
    await input.fill('rectangle w=80 h=40 name="Second"');
    await input.press('Enter');
    const explorer = page.getByRole('region', { name: 'Explorer' });
    await explorer.getByRole('button', { name: 'First', exact: true }).click();
    await input.fill('w=200');
    await explorer.getByRole('button', { name: 'Second', exact: true }).click();
    await expect(form.getByRole('status')).toHaveText(
        'Selection changed. Check the target above, then apply again.'
    );
    await input.press('Enter');
    await expect(shapes(page).locator('rect[data-cy="First"]')).toHaveAttribute('width', '80');
    await expect(shapes(page).locator('rect[data-cy="Second"]')).toHaveAttribute('width', '80');
    await input.press('Enter');
    await expect(shapes(page).locator('rect[data-cy="Second"]')).toHaveAttribute('width', '200');
    await expect(shapes(page).locator('rect[data-cy="First"]')).toHaveAttribute('width', '80');
});

test('composition Enter does not execute a command', async ({ page }) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('rectangle w=80');
    const accepted = await input.evaluate((element) =>
        element.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'Enter',
                code: 'Enter',
                isComposing: true,
                bubbles: true,
                cancelable: true
            })
        )
    );
    expect(accepted).toBe(false);
    await expect(shapes(page)).toHaveCount(0);
    await expect(input).toHaveValue('rectangle w=80');
});

test('cached palette results use current selection permissions and latest input', async ({
    page
}) => {
    await openEditor(page, ['Command Line', 'Explorer']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('rectangle w=80 h=40 name="Cached target"');
    await input.press('Enter');
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Cached target', exact: true })
        .click();
    await input.fill('delete');
    const option = page
        .getByRole('option')
        .filter({ has: page.locator('strong', { hasText: /^Delete$/ }) });
    await expect(option).toHaveAttribute('aria-disabled', 'false');
    await page.locator('svg#surface').click({ position: { x: 600, y: 600 } });
    await expect(option).toHaveAttribute('aria-disabled', 'true');
    await input.press('Enter');
    await expect(shapes(page)).toHaveCount(1);
    await input.fill('create circle');
    await input.fill('undo');
    await input.press('Enter');
    await expect(shapes(page)).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Radius', exact: true })).toHaveCount(0);
});

test('palette arrow navigation follows the highlighted result and focuses guided fields', async ({
    page
}) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('create');
    const selected = page.getByRole('option', { selected: true });
    await expect(selected).toContainText('Create rectangle');
    await page.keyboard.press('ArrowDown');
    await expect(selected).toContainText('Create circle');
    await page.keyboard.press('ArrowUp');
    await expect(selected).toContainText('Create rectangle');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Radius', exact: true })).toBeFocused();
    await page.keyboard.type('36');
    await page.keyboard.press('Enter');
    await expect(shapes(page).locator('ellipse[data-cy]')).toHaveAttribute('rx', '36');
    await expect(input).toBeFocused();
    await input.fill('create rectangle');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Width', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('textbox', { name: 'Height', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
});

test('palette results show action icons and distinguish tool shortcuts from creation', async ({
    page
}, testInfo) => {
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('create rectangle');
    const result = page.getByRole('option').first();
    await expect(result.locator('svg').first()).toHaveClass(/lucide-rectangle-horizontal/);
    await expect(result.locator('kbd')).toHaveCount(0);
    await input.fill('rectangle tool');
    await expect(result.locator('svg').first()).toHaveClass(/lucide-rectangle-horizontal/);
    await expect(result.locator('kbd')).toHaveText('R');
    await expect(result.locator('kbd')).toHaveAttribute('title', 'Canvas shortcut');
    await expect(result).toHaveAttribute('aria-keyshortcuts', 'R');
    // Tool metadata colors icons for the toolbar; palette rows draw them in their own ink.
    await input.fill('tool');
    await expect(result).toBeVisible();
    const strokes = await page
        .getByRole('option')
        .evaluateAll((items) =>
            items.map((item) => item.querySelector('svg')?.getAttribute('stroke'))
        );
    expect(strokes.length).toBeGreaterThan(1);
    expect(strokes.every((stroke) => stroke === 'currentColor')).toBe(true);
    await input.fill('undo');
    await expect(result.locator('kbd')).toHaveText(/⌘Z|Ctrl\+Z/);
    await expect(result).toHaveAttribute('aria-keyshortcuts', /^(Meta|Control)\+Z$/);
    await expect(result.locator('svg').first()).toHaveAttribute('aria-hidden', 'true');
    await page.screenshot({ path: testInfo.outputPath('palette-shortcuts.png') });
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(result.locator('kbd')).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath('palette-shortcuts-narrow.png') });
});

test('a command that is on shows as pressed, on the bar and in More commands', async ({ page }) => {
    await page.setViewportSize({ width: 2000, height: 900 });
    await openEditor(page);
    await drawRect(page, { x: 400, y: 300 }, { x: 450, y: 350 });
    await clickCommand(page, 'Layer');

    const button = page
        .getByRole('list', { name: 'Commands', exact: true })
        .getByRole('button', { name: 'Highlight layer', exact: true });

    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');

    await page.setViewportSize({ width: 320, height: 900 });
    await expect(button).toBeHidden();
    await page.getByRole('button', { name: 'More commands', exact: true }).click();
    await expect(commandMenuItem(page, 'Highlight layer')).toHaveAttribute('aria-checked', 'true');
});
