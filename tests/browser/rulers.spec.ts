import { expect, test, type Page } from '@playwright/test';
import { drawRect, openEditor, pointer, shapes } from './support/editor';

const guideLines = (page: Page) => page.locator('svg#surface #guides > line');

/** Opens the editor and turns the rulers on, after checking their code is not loaded before. */
async function openWithRulers(page: Page) {
    const loaded: string[] = [];

    page.on('request', (request) => loaded.push(request.url()));
    await page.goto('/');
    await expect(page.locator('svg#surface')).toBeVisible();
    expect(loaded.filter((url) => url.includes('/guides.'))).toEqual([]);

    await page.getByRole('button', { name: 'More panels' }).click();
    await page.getByRole('checkbox', { name: 'Explorer', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: 'Rulers', exact: true }).check();
    await expect(page.locator('svg#surface [data-ruler="top"]')).toBeVisible();
}

/**
 * Whether nothing floats over the canvas at a label's centre. The label takes no
 * pointer events, so the canvas under it is what is found there when it shows.
 */
const onTop = (page: Page, box: { x: number; y: number; width: number; height: number }) =>
    page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('svg#surface') != null,
        [box.x + box.width / 2, box.y + box.height / 2]
    );

async function drag(page: Page, from: [number, number], to: [number, number]) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    await page.mouse.up();
}

test('loads the rulers when they are turned on, and drags guides out of them', async ({ page }) => {
    await openWithRulers(page);
    const guides = page.getByRole('checkbox', { name: 'Guides', exact: true });

    await expect(guides).not.toBeChecked();

    await drag(page, [100, 10], [100, 200]);
    await drag(page, [10, 300], [400, 300]);

    await expect(guides).toBeChecked();
    await expect(guideLines(page)).toHaveCount(2);
    await expect(guideLines(page).first()).toHaveAttribute('y1', '200');
    await expect(guideLines(page).last()).toHaveAttribute('x1', '400');
});

test('clicking a guide selects it without moving it; Delete removes only the guide', async ({
    page
}) => {
    await openWithShapeOnGuide(page);
    await drag(page, [402, 550], [403, 550]);
    await expect(guideLines(page)).toHaveAttribute('x1', '400');
    await expect(guideLines(page)).toHaveAttribute('data-selected', 'true');
    await expect(guideLines(page)).toHaveCSS('stroke-width', '3px');
    await page.keyboard.press('Delete');
    await expect(guideLines(page)).toHaveCount(0);
    await expect(shapes(page)).toHaveCount(1);
});

test('drawing starts and ends snapped to guides instead of dragging them', async ({ page }) => {
    await openWithRulers(page);
    await drag(page, [10, 300], [400, 300]);
    await drag(page, [100, 10], [100, 400]);
    await page.keyboard.press('r');
    await drag(page, [403, 300], [600, 397]);
    const rectangle = shapes(page).locator('rect').first();
    await expect(rectangle).toHaveAttribute('x', '400');
    await expect(rectangle).toHaveAttribute('y', '300');
    await expect(rectangle).toHaveAttribute('width', '200');
    await expect(rectangle).toHaveAttribute('height', '100');
    await expect(guideLines(page).first()).toHaveAttribute('x1', '400');
    await expect(guideLines(page).last()).toHaveAttribute('y1', '400');
});

test('the application and command bars leave the rulers available for guide creation', async ({
    page
}) => {
    await openWithRulers(page);
    const bar = (await page.getByRole('list', { name: 'Commands' }).boundingBox())!;
    const ruler = (await page.locator('svg#surface [data-ruler="top"]').boundingBox())!;

    expect(bar.y).toBeGreaterThanOrEqual(ruler.y + ruler.height);
    const application = (await page
        .getByRole('navigation', { name: 'Application' })
        .boundingBox())!;
    const leftRuler = (await page.locator('svg#surface [data-ruler="left"] > rect').boundingBox())!;
    expect(application.x).toBeGreaterThanOrEqual(leftRuler.x + leftRuler.width);
    expect(application.y).toBeGreaterThanOrEqual(ruler.y + ruler.height);

    // Where the command bar is across, on the ruler above it.
    const across = bar.x + bar.width / 2;

    await drag(page, [across, ruler.y + ruler.height / 2], [across, 300]);
    await expect(guideLines(page)).toHaveCount(1);
});

test('a guide stands out from the grid and shows its position while dragged', async ({ page }) => {
    await openWithRulers(page);
    const label = page.locator('svg#surface [data-guide-position]');

    await page.mouse.move(100, 10);
    await page.mouse.down();
    await page.mouse.move(100, 200, { steps: 6 });
    await expect(label).toHaveText('200');
    await page.mouse.up();

    await expect(label).toHaveCount(0);

    // Beside the pointer, where the bars over the canvas's edges do not cover it.
    await page.mouse.move(10, 300);
    await page.mouse.down();
    await page.mouse.move(600, 300, { steps: 6 });
    await expect(label).toHaveText('600');
    const vertical = (await label.boundingBox())!;
    expect(vertical.x).toBeGreaterThan(600);
    expect(Math.abs(vertical.y + vertical.height / 2 - 300)).toBeLessThan(4);
    expect(await onTop(page, vertical)).toBe(true);
    await page.mouse.up();

    await page.mouse.move(300, 10);
    await page.mouse.down();
    await page.mouse.move(300, 250, { steps: 6 });
    await expect(label).toHaveText('250');
    const horizontal = (await label.boundingBox())!;
    expect(horizontal.x).toBeGreaterThan(300);
    expect(horizontal.y + horizontal.height).toBeLessThan(252);
    expect(await onTop(page, horizontal)).toBe(true);
    await page.mouse.up();
    await expect(label).toHaveCount(0);
    await expect
        .poll(() =>
            guideLines(page)
                .first()
                .evaluate((line) => getComputedStyle(line).stroke)
        )
        .toBe('rgb(209, 0, 110)');
});

test('moves a guide, removes it dropped on its ruler, and Escape cancels a drag', async ({
    page
}) => {
    await openWithRulers(page);
    await drag(page, [100, 10], [100, 200]);
    await expect(guideLines(page)).toHaveAttribute('y1', '200');

    await drag(page, [300, 200], [300, 260]);
    await expect(guideLines(page)).toHaveAttribute('y1', '260');

    await page.mouse.move(300, 260);
    await page.mouse.down();
    await page.mouse.move(300, 400, { steps: 6 });
    await expect(guideLines(page)).toHaveAttribute('y1', '400');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(guideLines(page)).toHaveAttribute('y1', '260');

    await drag(page, [300, 260], [300, 8]);
    await expect(guideLines(page)).toHaveCount(0);
});

test('a guide dragged out of a ruler and dropped back on it is not added', async ({ page }) => {
    await openWithRulers(page);
    await drag(page, [100, 10], [100, 15]);
    await drag(page, [10, 300], [15, 300]);

    await expect(guideLines(page)).toHaveCount(0);
    await expect(page.getByRole('checkbox', { name: 'Guides', exact: true })).not.toBeChecked();
});

test('a guide dragged beyond the canvas is removed', async ({ page }) => {
    await openWithRulers(page);
    const { height } = page.viewportSize()!;

    await drag(page, [100, 10], [100, 200]);
    await expect(guideLines(page)).toHaveAttribute('y1', '200');
    await drag(page, [300, 200], [300, height + 40]);

    await expect(guideLines(page)).toHaveCount(0);
});

/** Opens the editor with a rectangle from (400, 300) to (500, 400), selected, and a vertical guide on its left edge. */
async function openWithShapeOnGuide(page: Page) {
    await openEditor(page, ['Rulers']);
    await expect(page.locator('svg#surface [data-ruler="left"]')).toBeVisible();
    await drawRect(page, { x: 400, y: 300 }, { x: 500, y: 400 });
    await page.getByRole('checkbox', { name: 'Toolbar', exact: true }).uncheck();
    await drag(page, [10, 600], [400, 600]);
    await expect(guideLines(page)).toHaveAttribute('x1', '400');
}

test('a shape on a guide takes the press, not the guide', async ({ page }) => {
    await openWithShapeOnGuide(page);

    await drag(page, [400, 350], [450, 350]);

    await expect(shapes(page).locator('rect').first()).toHaveAttribute('x', '450');
    await expect(guideLines(page)).toHaveAttribute('x1', '400');
});

test('shortcuts wait while a guide is dragged', async ({ page }) => {
    await openWithShapeOnGuide(page);

    await page.mouse.move(400, 600);
    await page.mouse.down();
    await page.mouse.move(300, 600, { steps: 4 });
    await page.keyboard.press('Delete');
    await page.mouse.up();

    await expect(shapes(page)).toHaveCount(1);
    await expect(guideLines(page)).toHaveAttribute('x1', '300');
});

test('no guide drag starts while a canvas gesture is in progress', async ({ page }) => {
    await openWithShapeOnGuide(page);

    await pointer(page, 'pointerdown', { pointerId: 1, x: 450, y: 350 });
    await pointer(page, 'pointerdown', {
        pointerId: 2,
        x: 300,
        y: 10,
        target: '[data-ruler="top"]'
    });
    await pointer(page, 'pointermove', { pointerId: 2, x: 300, y: 200 });
    await pointer(page, 'pointerup', { pointerId: 2, x: 300, y: 200 });
    await pointer(page, 'pointerup', { pointerId: 1, x: 450, y: 350 });

    await expect(guideLines(page)).toHaveCount(1);
});

test('Canvas bars stay aligned and Explorer keeps its gap when rulers toggle', async ({ page }) => {
    await openEditor(page, ['Explorer', 'Inspector']);
    const rail = page.getByRole('navigation', { name: 'Application' });
    const commandBar = page.getByRole('list', { name: 'Commands', exact: true }).locator('..');
    const explorer = page.locator('[data-panel="explorer"]');
    const inspector = page.locator('[data-panel="inspector"]');
    const rulers = page.getByRole('checkbox', { name: 'Rulers', exact: true });
    const gap = async () => {
        const bar = (await rail.boundingBox())!;
        const panel = (await explorer.boundingBox())!;

        return panel.x - (bar.x + bar.width);
    };
    const expectAlignedBars = async () => {
        const [commands, application] = await Promise.all([
            commandBar.boundingBox(),
            rail.boundingBox()
        ]);

        expect(commands!.y).toBe(application!.y);
    };

    const originalGap = await gap();
    expect(originalGap).toBeGreaterThan(0);
    await expectAlignedBars();

    await rulers.check();
    await expectAlignedBars();
    await expect.poll(gap).toBe(originalGap);
    const top = (await page.locator('[data-ruler="top"] > rect').boundingBox())!;
    expect((await explorer.boundingBox())!.y).toBeGreaterThanOrEqual(top.y + top.height);
    expect((await inspector.boundingBox())!.y).toBeGreaterThanOrEqual(top.y + top.height);

    await page.setViewportSize({ width: 800, height: 720 });
    await expectAlignedBars();
    await expect.poll(gap).toBe(originalGap);

    await rulers.uncheck();
    await expectAlignedBars();
    await expect.poll(gap).toBe(originalGap);
});

test('Explorer clears the top ruler after dragging to the edge of the corner dock', async ({
    page
}) => {
    await openEditor(page, ['Explorer', 'Rulers']);
    await page.keyboard.press('Escape');
    const header = page.getByRole('button', { name: /^Move Explorer\./ });
    const handle = (await header.boundingBox())!;
    const ruler = (await page.locator('[data-ruler="top"] > rect').boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width, handle.y + handle.height, { steps: 5 });

    const corner = (await page.locator('[data-zone="top-left"]').boundingBox())!;
    await page.mouse.move(corner.x + corner.width - 1, corner.y + corner.height / 2);
    await page.mouse.up();

    const explorer = page.locator('[data-dock="top-left"] [data-panel="explorer"]');
    await expect(explorer).toBeVisible();
    expect((await explorer.boundingBox())!.y).toBeGreaterThanOrEqual(ruler.y + ruler.height);
});
