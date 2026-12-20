import { expect, test, type Page } from '@playwright/test';
import { createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { openEditor } from './support/editor';
import type { Frame, TextAlign } from 'src/app/types';

const PAGE_WIDTH = 320;
const PAGE_LEFT = 100;
const TEST_LETTER_SPACING = 4;

const frame = (id: string, x: number, changes: Partial<Frame>): Frame => ({
    id,
    name: id,
    kind: 'frame',
    position: { x, y: 100 },
    size: { width: PAGE_WIDTH, height: 240 },
    visible: true,
    locked: false,
    ...changes
});

/** A page with a headline, shown through two views. */
async function openPage(page: Page, textAlign?: TextAlign) {
    const title = createShape({
        type: 'text',
        name: 'Headline',
        order: 'a0',
        value: 'Welcome',
        fontSize: 24,
        position: { x: PAGE_LEFT + PAGE_WIDTH / 2, y: 160 },
        textAlign,
        letterSpacing: textAlign ? TEST_LETTER_SPACING : undefined,
        parentFrameId: 'home'
    });
    title.id = 'title';
    const document = createDocument({
        id: 'page-text',
        name: 'Page text',
        frames: {
            home: frame('home', PAGE_LEFT, { name: 'Home', kind: 'screen', definitionOnly: true }),
            desktop: frame('desktop', PAGE_LEFT, { kind: 'view', screenId: 'home' }),
            phone: frame('phone', 500, { kind: 'view', screenId: 'home' })
        },
        shapes: { title },
        shapesIds: ['title']
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (value) => localStorage.setItem('reactor', value),
        JSON.stringify(saved)
    );
    await openEditor(page);

    const headline = (view: string) =>
        page.locator(`#screen-views [data-screen-view="${view}"] [data-cy="Headline"]`);

    return { headline, field: page.locator('svg#surface foreignObject input[aria-label="Text"]') };
}

test('a double click on page text changes it where it is shown, in every view of the page', async ({
    page
}) => {
    const { headline, field } = await openPage(page);

    await headline('phone').dblclick();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Welcome');

    await page.keyboard.type('Hello');
    await page.keyboard.press('Enter');
    await expect(field).toHaveCount(0);
    await expect(headline('phone')).toHaveText('Hello');
    await expect(headline('desktop')).toHaveText('Hello');

    await page.keyboard.press('ControlOrMeta+z');
    await expect(headline('desktop')).toHaveText('Welcome');
});

test('Escape leaves page text as it was', async ({ page }) => {
    const { headline, field } = await openPage(page);

    await headline('desktop').dblclick();
    await page.keyboard.type('Other');
    await page.keyboard.press('Escape');

    await expect(field).toHaveCount(0);
    await expect(headline('desktop')).toHaveText('Welcome');
});

async function editSpacedTitle(page: Page, alignment: TextAlign, words: string) {
    const { headline, field } = await openPage(page, alignment);
    const title = headline('phone');

    await title.dblclick();
    await expect(field).toBeFocused();
    await page.keyboard.insertText(words);
    const editing = (await field.boundingBox())!;

    await page.keyboard.press('Enter');
    await expect(title).toHaveText(words);
    const committed = (await title.boundingBox())!;

    return { editing, committed };
}

for (const [alignment, words] of [
    ['center', 'office'],
    ['right', 'Cafe\u0301']
] as const) {
    test(`keeps ${alignment}-aligned text with letter spacing in place on Enter`, async ({
        page
    }) => {
        const { editing, committed } = await editSpacedTitle(page, alignment, words);

        expect(committed.x).toBeCloseTo(editing.x, 0);
        expect(committed.y).toBeCloseTo(editing.y, 0);
    });
}

test('spaces an emoji as a single glyph in a right-aligned title', async ({ page }) => {
    const { editing, committed } = await editSpacedTitle(page, 'right', 'A😀B');

    // The fallback emoji font can extend above the input's line box.
    expect(committed.x).toBeCloseTo(editing.x, 0);
});

test('resizing a title through a Screen view preserves fractional baseline movement', async ({
    page
}) => {
    const { headline } = await openPage(page);
    const title = headline('phone');
    await title.click();
    const handle = page.locator(
        '#screen-views [data-screen-view="phone"] [data-shape-id="title"] [data-type="bottomRight"]'
    );
    await expect(handle).toBeVisible();
    const corner = (await handle.boundingBox())!;
    const x = corner.x + corner.width / 2;
    const y = corner.y + corner.height / 2;
    const baseline = async () => Number(await title.getAttribute('y'));
    const drag = 12;
    const step = 1;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + drag, y + drag);
    const previous = await baseline();
    await page.mouse.move(x + drag + step, y + drag + step);
    const change = (await baseline()) - previous;
    await page.mouse.up();

    expect(change).toBeGreaterThan(0);
    expect(change).toBeLessThan(step);
    await expect(headline('desktop')).toHaveCSS(
        'font-size',
        await title.evaluate((element) => getComputedStyle(element).fontSize)
    );
});
