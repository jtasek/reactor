import { expect, test } from '@playwright/test';
import { createComponent, createDocument, createGroup, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { expandExplorer, shapes } from './support/editor';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test.beforeEach(async ({ page }) => {
    const shapes = ['Rectangle 1', 'Rectangle 2', 'Background', 'Border', 'Left', 'Right'].map(
        (name, index) =>
            createShape({
                type: 'rectangle',
                name,
                order: `a${index}`,
                position: { x: 300 + index * 40, y: 200 },
                size: { width: 30, height: 30 },
                selected: false
            })
    );
    const component = createComponent({
        name: 'Card',
        shapesIds: [shapes[2].id, shapes[3].id]
    });
    const instance = createShape({
        type: 'instance',
        name: 'Card copy',
        order: 'a6',
        componentId: component.id,
        position: { x: 300, y: 300 },
        overrides: {},
        selected: false
    });
    const group = createGroup({ name: 'Pair', shapesIds: [shapes[4].id, shapes[5].id] });
    const document = createDocument({
        shapes: Object.fromEntries([...shapes, instance].map((shape) => [shape.id, shape])),
        groups: { [group.id]: group },
        components: { [component.id]: component }
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await page.goto('/');
    await page.getByRole('button', { name: 'More panels' }).click();
    await page.getByRole('checkbox', { name: 'Explorer', exact: true }).check();
    await expandExplorer(page);
});

test('a normal Explorer click replaces selection and Shift-click toggles shapes and instances', async ({
    page
}) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const first = explorer.getByRole('button', { name: 'Rectangle 1', exact: true });
    const second = explorer.getByRole('button', { name: 'Rectangle 2', exact: true });
    const instance = explorer.getByRole('button', { name: 'Card copy', exact: true });

    await first.click();
    await second.click();
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await second.click();
    await expect(second).toHaveAttribute('aria-pressed', 'true');

    await first.click({ modifiers: ['Shift'] });
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(second).toHaveAttribute('aria-pressed', 'true');
    await second.click({ modifiers: ['Shift'] });
    await expect(second).toHaveAttribute('aria-pressed', 'false');

    await instance.click();
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    await expect(instance).toHaveAttribute('aria-pressed', 'true');
    await second.click({ modifiers: ['Shift'] });
    await expect(instance).toHaveAttribute('aria-pressed', 'true');
    await expect(second).toHaveAttribute('aria-pressed', 'true');
});

test('object symbols identify selections, with canvas name labels only for components', async ({
    page
}) => {
    await page.getByRole('checkbox', { name: 'Inspector', exact: true }).check();
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const inspector = page.locator('[data-panel="inspector"]');
    const badge = page.locator('[data-selection-badge]');
    const selections = [
        { name: 'Rectangle 1', type: 'rectangle' },
        { name: 'Pair', type: 'group' },
        { name: 'Card', type: 'component' },
        { name: 'Card copy', type: 'instance' }
    ];

    for (const { name, type } of selections) {
        const item = explorer.getByRole('button', { name, exact: true });

        await expect(item.locator(`svg[data-object-type="${type}"]`)).toHaveCount(1);
        await item.click();
        await expect(inspector.locator(`header svg[data-object-type="${type}"]`)).toHaveCount(1);

        if (type !== 'component' && type !== 'instance') {
            await expect(badge).toHaveCount(0);
            continue;
        }

        await expect(badge).toHaveAttribute('data-object-type', type);
        await expect(badge).toContainText(name);
    }

    // The space under the outline selects the canvas.
    const outline = explorer.locator('[data-explorer-outline] > div').last();

    await outline.click();
    await expect(inspector.locator('header svg[data-object-type="surface"]')).toHaveCount(1);
});

test('component children support the same selection and Shift-click behavior', async ({ page }) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const components = explorer.getByRole('region', { name: 'Components' });
    const layers = explorer.getByRole('region', { name: 'Canvas' });
    const source = components.getByRole('button', { name: 'Card', exact: true });
    const first = components.getByRole('button', { name: 'Background', exact: true });
    const outside = layers.getByRole('button', { name: 'Rectangle 1', exact: true });

    await source.click();
    await expect(source).toHaveAttribute('aria-pressed', 'true');
    // Picking a child edits the component, and the Explorer narrows to its layers.
    await first.click();
    const edited = explorer.getByRole('region', { name: 'Layers in Card' });
    const editedFirst = edited.getByRole('button', { name: 'Background', exact: true });
    const editedSecond = edited.getByRole('button', { name: 'Border', exact: true });
    await expect(source).toHaveCount(0);
    await expect(editedFirst).toHaveAttribute('aria-pressed', 'true');
    await expect(editedSecond).toHaveAttribute('aria-pressed', 'false');

    await editedSecond.click({ modifiers: ['Shift'] });
    await expect(editedFirst).toHaveAttribute('aria-pressed', 'true');
    await expect(editedSecond).toHaveAttribute('aria-pressed', 'true');
    await editedFirst.click();
    await expect(editedSecond).toHaveAttribute('aria-pressed', 'false');
    await explorer.getByRole('button', { name: 'Done', exact: true }).click();
    await outside.click();
    await expect(first).toHaveAttribute('aria-pressed', 'false');

    await first.click({ modifiers: ['Shift'] });
    await expect(outside).toHaveAttribute('aria-pressed', 'true');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await first.click({ modifiers: ['Shift'] });
    await expect(first).toHaveAttribute('aria-pressed', 'false');
    await expect(outside).toHaveAttribute('aria-pressed', 'true');
});

test('copying a component source pastes one instance', async ({ page }) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    await explorer.getByRole('button', { name: 'Card', exact: true }).click();
    await page.keyboard.press('ControlOrMeta+c');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(copied)).toMatchObject({
        shapes: [{ type: 'instance' }]
    });

    await page.keyboard.press('ControlOrMeta+v');
    await expect(shapes(page)).toHaveCount(8);
    await expect(explorer.getByRole('button', { name: 'Card', exact: true })).toHaveCount(2);
});

test('a group replaces selection unless Shift is held', async ({ page }) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const shape = explorer.getByRole('button', { name: 'Rectangle 1', exact: true });
    const group = explorer.getByRole('button', { name: 'Pair', exact: true });
    const left = explorer.getByRole('button', { name: 'Left', exact: true });
    const right = explorer.getByRole('button', { name: 'Right', exact: true });

    await shape.click();
    await group.click();
    await expect(shape).toHaveAttribute('aria-pressed', 'false');
    await expect(left).toHaveAttribute('aria-pressed', 'true');
    await expect(right).toHaveAttribute('aria-pressed', 'true');
    await group.click();
    await expect(group).toHaveAttribute('aria-pressed', 'true');

    await shape.click({ modifiers: ['Shift'] });
    await group.click({ modifiers: ['Shift'] });
    await expect(shape).toHaveAttribute('aria-pressed', 'true');
    await expect(left).toHaveAttribute('aria-pressed', 'false');
    await expect(right).toHaveAttribute('aria-pressed', 'false');
});

test('a source has one bounding box with shared resize and rotate handles', async ({ page }) => {
    await page.getByRole('checkbox', { name: 'Inspector', exact: true }).uncheck();
    // Press the gap between Background and Border, not either shape.
    await page.mouse.click(415, 215);
    const selection = page.locator('[data-component-selection]');
    const handles = selection.locator('[data-handle]');
    await expect(selection).toHaveCount(1);
    await expect(handles).toHaveCount(9);
    await expect(page.locator('[data-handle][data-shape-id]')).toHaveCount(0);

    await page.mouse.move(415, 215);
    await page.mouse.down();
    await page.mouse.move(415, 245);
    await page.mouse.up();
    await expect(selection.locator('rect').first()).toHaveAttribute('y', '230');

    const corner = selection.locator('[data-type="bottomRight"]');
    await corner.hover();
    await page.mouse.down();
    await page.keyboard.down('Control');
    await page.mouse.move(520, 290);
    await page.mouse.up();
    await page.keyboard.up('Control');
    await expect(selection.locator('rect').first()).toHaveAttribute('width', '140');
    await expect(selection.locator('rect').first()).toHaveAttribute('height', '60');

    await selection.locator('[data-type="rotate"]').hover();
    await page.mouse.down();
    await page.mouse.move(550, 260);
    await page.mouse.up();
    const transform = await selection.getAttribute('transform');
    expect(transform?.match(/-?\d+(?:\.\d+)?/g)?.map(Number)).toEqual([
        expect.closeTo(90),
        expect.closeTo(450),
        expect.closeTo(260)
    ]);
});

test("a hovered source's name keeps its screen size and distance when zoomed", async ({ page }) => {
    await page.getByRole('checkbox', { name: 'Inspector', exact: true }).uncheck();
    const outline = page.locator('[data-component-selection]');
    const nameBox = async () => {
        // The gap between Background and Border, wherever the zoom puts it.
        const gap = await page
            .locator('#camera')
            .evaluate((camera) =>
                new DOMPoint(415, 215).matrixTransform((camera as SVGGElement).getScreenCTM()!)
            );
        await page.mouse.move(gap.x, gap.y);
        await expect(outline).toHaveCount(1);
        const name = (await outline.locator('text').boundingBox())!;
        const box = (await outline.locator('rect').boundingBox())!;

        return { height: name.height, above: box.y - name.y };
    };
    const before = await nameBox();

    await page.getByRole('button', { name: 'Zoom 100%' }).click();
    await page.getByRole('button', { name: '200%', exact: true }).click();
    await page.keyboard.press('Escape');
    const after = await nameBox();

    expect(Math.abs(after.height - before.height)).toBeLessThan(2);
    expect(Math.abs(after.above - before.above)).toBeLessThan(3);
});

test('entering a source replaces its shared handles with child handles', async ({ page }) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const components = explorer.getByRole('region', { name: 'Components' });
    await components.getByRole('button', { name: 'Card', exact: true }).click();
    await expect(page.locator('[data-handle][data-component-id]')).toHaveCount(9);
    await components.getByRole('button', { name: 'Background', exact: true }).click();
    await expect(page.locator('[data-handle][data-component-id]')).toHaveCount(0);
    await expect(page.locator('[data-handle][data-shape-id]')).toHaveCount(9);
});

test('the tree separates scene layers from component sources and focuses source editing', async ({
    page
}) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const layers = explorer.getByRole('region', { name: 'Canvas' });
    const components = explorer.getByRole('region', { name: 'Components' });

    await expect(layers.getByRole('button', { name: 'Card copy', exact: true })).toBeVisible();
    await expect(layers.getByRole('button', { name: 'Card', exact: true })).toHaveCount(0);
    await expect(components.getByRole('button', { name: 'Card', exact: true })).toBeVisible();
    await expect(components.getByRole('button', { name: 'Background', exact: true })).toBeVisible();

    await components.getByRole('button', { name: 'Card', exact: true }).dblclick();
    await expect(page.getByRole('navigation', { name: 'Component editing' })).toContainText('Card');
    await expect(page.locator('svg#surface #shapes > g')).toHaveCount(2);
    await page.getByRole('button', { name: 'Back to canvas' }).click();
    await expect(page.locator('svg#surface #shapes > g')).toHaveCount(7);
});

test('touching selected Explorer rows merge their inner corners and Search shows an icon', async ({
    page
}) => {
    const explorer = page.getByRole('region', { name: 'Explorer' });
    const search = explorer.getByRole('searchbox', { name: 'Search', exact: true });
    await expect(search.locator('xpath=preceding-sibling::*[local-name()="svg"]')).toHaveCount(1);

    await explorer.getByRole('button', { name: 'Filter', exact: true }).click();
    const filterMenu = page.getByRole('menu', { name: 'Filter', exact: true });
    await expect(filterMenu.locator('button svg')).toHaveCount(
        await filterMenu.locator('button').count()
    );
    await page.keyboard.press('Escape');

    const canvas = explorer.getByRole('tree', { name: 'Canvas' });
    /** Which ends of an item's own row are square: where another selected row touches it. */
    const squareEnds = (name: string) =>
        canvas
            .getByRole('treeitem', { name, exact: true })
            .locator('> div')
            .evaluate((row) => {
                const style = getComputedStyle(row);
                const square = (...radii: string[]) => radii.every((radius) => radius === '0px');

                return {
                    top: square(style.borderTopLeftRadius, style.borderTopRightRadius),
                    bottom: square(style.borderBottomLeftRadius, style.borderBottomRightRadius)
                };
            });
    const row = (name: string) => canvas.getByRole('button', { name, exact: true });

    await row('Rectangle 2').click();
    await row('Rectangle 1').click({ modifiers: ['Shift'] });
    expect(await squareEnds('Rectangle 2')).toEqual({ top: false, bottom: true });
    expect(await squareEnds('Rectangle 1')).toEqual({ top: true, bottom: false });

    // An open group and the shapes inside it are one block, which the row after it joins.
    await row('Pair').click();
    expect(await squareEnds('Pair')).toEqual({ top: false, bottom: true });
    expect(await squareEnds('Right')).toEqual({ top: true, bottom: true });
    expect(await squareEnds('Left')).toEqual({ top: true, bottom: false });

    await row('Border').click({ modifiers: ['Shift'] });
    expect(await squareEnds('Left')).toEqual({ top: true, bottom: true });
    expect(await squareEnds('Border')).toEqual({ top: true, bottom: false });

    // Closed, the group touches the next row itself.
    await explorer.getByRole('button', { name: 'Collapse Pair' }).click();
    expect(await squareEnds('Pair')).toEqual({ top: false, bottom: true });
    expect(await squareEnds('Border')).toEqual({ top: true, bottom: false });
});
