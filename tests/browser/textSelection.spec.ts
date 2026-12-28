import { expect, test, type Page } from '@playwright/test';
import { openEditor, shapes } from './support/editor';

/** Longer than the time within which changes undo as one. */
const APART_MS = 600;

const text = (page: Page) => shapes(page).locator('text[data-cy]');
const selection = (page: Page) => page.locator('svg#surface #shapes [data-handle]');
const field = (page: Page) => page.locator('svg#surface foreignObject input[aria-label="Text"]');

/** Opens the editor and types `words` at (300, 300), committed with Enter. */
async function addText(page: Page, words: string) {
    await openEditor(page);
    const box = (await page.locator('svg#surface').boundingBox())!;
    const at = (x: number, y: number) => [box.x + x, box.y + y] as const;

    await page.keyboard.press('t');
    await page.mouse.click(...at(300, 300));
    await page.keyboard.type(words);
    const input = page.locator('#tools foreignObject input');
    await expect(input).toHaveJSProperty('scrollLeft', 0);
    const before = (await input.boundingBox())!;
    await expect(input).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('Enter');
    await expect(text(page)).toHaveText(words);
    const after = (await text(page).boundingBox())!;
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);

    return at;
}

test('new text is selected, and a click selects it again', async ({ page }) => {
    const at = await addText(page, 'Words ');
    await expect(selection(page)).not.toHaveCount(0);

    await page.mouse.click(...at(600, 500));
    await expect(selection(page)).toHaveCount(0);

    await page.mouse.click(...at(310, 295));
    await expect(selection(page)).not.toHaveCount(0);
    await expect(shapes(page)).toHaveCount(1);
});

test('Escape keeps new text and selects it, and one undo removes it', async ({ page }) => {
    await openEditor(page);
    const box = (await page.locator('svg#surface').boundingBox())!;
    await page.keyboard.press('t');
    await page.mouse.click(box.x + 300, box.y + 300);
    await page.keyboard.type('Kept');
    await page.keyboard.press('Escape');

    await expect(text(page)).toHaveText('Kept');
    await expect(selection(page)).not.toHaveCount(0);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(shapes(page)).toHaveCount(0);
});

test('a double click changes the words; Enter or clicking away keeps them', async ({ page }) => {
    const at = await addText(page, 'Words');

    await page.mouse.dblclick(...at(310, 295));
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('Words');
    await expect(selection(page)).toHaveCount(0);
    const before = (await field(page).boundingBox())!;

    await page.keyboard.type('Other');
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveCount(0);
    await expect(text(page)).toHaveText('Other');
    const after = (await text(page).boundingBox())!;
    expect(after.y).toBeCloseTo(before.y, 0);
    await expect(shapes(page)).toHaveCount(1);
    await expect(selection(page)).not.toHaveCount(0);

    // Apart enough to undo as a step of its own.
    await page.waitForTimeout(APART_MS);
    await page.mouse.dblclick(...at(310, 295));
    await page.keyboard.type('Third');
    await page.mouse.click(...at(600, 500));
    await expect(field(page)).toHaveCount(0);
    await expect(text(page)).toHaveText('Third');

    await page.keyboard.press('ControlOrMeta+z');
    await expect(text(page)).toHaveText('Other');
});

test('Escape leaves the words as they were', async ({ page }) => {
    const at = await addText(page, 'Words');

    await page.mouse.dblclick(...at(310, 295));
    await page.keyboard.type('Other');
    await page.keyboard.press('Escape');

    await expect(field(page)).toHaveCount(0);
    await expect(text(page)).toHaveText('Words');
});

test('a wide text corner shrinks horizontally and follows small diagonal steps', async ({
    page
}) => {
    await addText(page, 'Design system');
    const bounds = async () => (await text(page).boundingBox())!;
    const baseline = () => text(page).evaluate((element) => Number(element.getAttribute('y')));
    const fixedCorner = () => page.locator('#shapes [data-type="topLeft"]').boundingBox();
    const anchor = await fixedCorner();
    const start = await bounds();
    const corner = (await selection(page)
        .and(page.locator('[data-type="bottomRight"]'))
        .boundingBox())!;
    const x = corner.x + corner.width / 2;
    const y = corner.y + corner.height / 2;
    const inward = 20;
    const diagonal = 10;
    const step = 1;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - inward, y);
    const smaller = await bounds();
    expect(smaller.width).toBeLessThan(start.width);
    expect(await fixedCorner()).toEqual(anchor);

    await page.mouse.move(x + diagonal, y + diagonal);
    const larger = await bounds();
    const beforeStep = await baseline();
    await page.mouse.move(x + diagonal + step, y + diagonal + step);
    const baselineStep = (await baseline()) - beforeStep;
    expect(baselineStep).toBeGreaterThan(0);
    expect(baselineStep).toBeLessThan(step);
    await page.mouse.up();
    const final = await bounds();

    expect(larger.width).toBeGreaterThan(start.width);
    expect(final.width).toBeGreaterThan(larger.width);
    expect(final.width - larger.width).toBeLessThanOrEqual(Math.hypot(step, step));
    expect(final.x).toBeCloseTo(start.x, 0);
    expect(final.y).toBeCloseTo(start.y, 0);
});
