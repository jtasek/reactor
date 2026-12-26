import { expect, test, type Locator, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { automaticLayoutsPrototype } from '../support/automaticScreenLayouts';
import { openEditor } from './support/editor';
import type { Document, InstanceShape } from 'src/app/types';

async function seed(page: Page, document: Document) {
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
}

const row = (page: Page, key: string) => page.locator(`[data-flow-control="${key}"]`);
const screen = (page: Page, id: string) => page.locator(`[data-flow-screen="${id}"]`);
const linkMenu = (page: Page, control: string) =>
    page.getByRole('complementary', { name: `Interaction from ${control}`, exact: true });
const choice = (menu: Locator, name: string) =>
    menu
        .getByRole('button', { name, exact: true })
        .or(menu.getByRole('menuitemradio', { name, exact: true }));

async function actions(page: Page, control: string) {
    const inspector = linkMenu(page, control);
    await inspector.getByRole('button', { name: /^Do / }).click();

    return inspector;
}

/** Where a card sits on the board, in the board's own units. */
const place = (card: Locator) =>
    card.evaluate((element) => {
        const matrix = new DOMMatrix(getComputedStyle(element).transform);

        return { x: matrix.e, y: matrix.f };
    });

/** Where a card comes to rest, once it has finished gliding there. */
async function settled(card: Locator) {
    await card.evaluate((element) =>
        Promise.all(element.getAnimations().map((animation) => animation.finished))
    );

    return place(card);
}

test('re-aims and removes links in Flow, reflects them in the Inspector, and arranges only the board', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    document.frames.view.position = { x: 400, y: 200 };
    document.frames.desktop = {
        ...document.frames.view,
        id: 'desktop',
        name: 'Desktop',
        position: { x: 1200, y: 200 }
    };
    await seed(page, document);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await openEditor(page, ['Inspector']);
    await page.getByRole('button', { name: 'More panels', exact: true }).click();
    const hit = page.locator(
        '#screen-views > [data-screen-view="view"] [data-shape-id="next"] [data-view-instance-hit]'
    );
    await hit.click();
    const geometry = await hit.boundingBox();
    const beforeResources = await page.evaluate(() =>
        performance.getEntriesByType('resource').map((entry) => entry.name)
    );
    expect(beforeResources.some((url) => /\/flow\.[^/]+\.js$/.test(url))).toBe(false);
    await page.getByRole('link', { name: 'Open flow' }).click();
    await expect(page.getByRole('heading', { name: 'Flow', exact: true })).toBeVisible();
    await expect(page.locator('[data-flow-screen]')).toHaveCount(2);
    await expect(page.locator('iframe')).toHaveCount(0);
    const afterResources = await page.evaluate(() =>
        performance.getEntriesByType('resource').map((entry) => entry.name)
    );
    expect(
        afterResources.filter((url) => url.endsWith('.js') && !beforeResources.includes(url)).length
    ).toBeGreaterThan(0);
    await expect(page.getByText('Flow · 2 pages · 2 links')).toBeVisible();
    const next = row(page, 'next');
    await expect(next).toHaveAccessibleName('Continue button');
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(next).toHaveAttribute('title', 'Continue button goes to Details');
    // One click in the menu re-aims the link, as one undo step.
    await next.click();
    await expect(next).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-flow-link="next"]')).toHaveAttribute('data-selected', 'true');
    const menu = await actions(page, 'Continue button');
    await expect(choice(menu, 'Details')).toHaveAttribute('aria-pressed', 'false');
    await choice(menu, 'Home').click();
    await expect(menu.getByRole('button', { name: /^Do / })).toBeVisible();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Home');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Home');
    await next.click();
    await menu.getByRole('button', { name: /^Do / }).click();
    await expect(choice(menu, 'Home')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    // Arranging moves the card on the board and nothing on the canvas.
    const home = screen(page, 'home');
    const before = await settled(home);
    // Plain arrows are for moving between rows; Alt/⌥ with an arrow moves the card.
    await page.getByRole('button', { name: 'Arrange Home' }).press('ArrowDown');
    expect(await settled(home)).toEqual(before);
    await page.getByRole('button', { name: 'Arrange Home' }).press('Alt+ArrowDown');
    expect(await settled(home)).toEqual({ x: before.x, y: before.y + 20 });
    const details = screen(page, 'details');
    const origin = await settled(details);
    const zoom = Number(await page.locator('[data-flow-board]').getAttribute('data-zoom')) / 100;
    const handle = page.getByRole('button', { name: 'Arrange Details' });
    const location = (await handle.boundingBox())!;
    await page.mouse.move(location.x + 40, location.y + 14);
    await page.mouse.down();
    await page.mouse.move(location.x - 20, location.y + 44, { steps: 3 });
    await page.mouse.up();
    const dropped = await settled(details);
    expect(dropped.x).toBeCloseTo(origin.x - 60 / zoom, 0);
    expect(dropped.y).toBeCloseTo(origin.y + 30 / zoom, 0);
    await page.screenshot({ path: 'test-results/flow.png' });

    await page.getByRole('link', { name: 'Back to canvas' }).click();
    await expect(page.getByLabel(/^On (activation|Enter): action$/)).toHaveValue('"home"');
    expect(await hit.boundingBox()).toEqual(geometry);
    await page.getByLabel(/^On (activation|Enter): action$/).selectOption('none');
    await page.getByRole('link', { name: 'Open flow' }).click();
    // Controls without an action remain available in the screen Inspector.
    await expect(row(page, 'wide-next')).toBeVisible();
    await expect(next).toHaveCount(0);
    expect(await settled(home)).toEqual({ x: before.x, y: before.y + 20 });
    await page.getByRole('button', { name: 'Arrange Home', exact: true }).click();
    const add = page.getByRole('complementary', { name: 'Page Home' });
    await add.getByRole('button', { name: /^Continue button/ }).click();
    await menu.getByRole('button', { name: /^Do / }).click();
    await menu.getByRole('button', { name: /^Component’s action/ }).click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await page.getByRole('link', { name: 'Back to canvas' }).click();
    await expect(
        page.getByLabel(/^On (activation|Enter): action$/).locator('option:checked')
    ).toHaveText('Source: Details');
    await page.goto('/flow');
    await expect(page.getByRole('heading', { name: 'Flow', exact: true })).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
});

test('marks a link to a missing screen and prevents edits to locked controls on direct visits', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    document.components.button.interactions = {
        activate: { type: 'navigate', screenId: 'deleted-screen' }
    };
    document.shapes.next.locked = true;
    await seed(page, document);
    await page.goto('/flow');
    const next = row(page, 'next');
    await expect(next).toHaveAccessibleDescription(/missing page/);
    await expect(next).toHaveAccessibleDescription(
        'Continue button goes to a missing page. The page it goes to was deleted'
    );
    await next.click();
    const locked = await actions(page, 'Continue button');
    await expect(locked.getByText('Locked or view only.')).toBeVisible();
    await expect(choice(locked, 'Home')).toBeDisabled();
    await locked.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(
        locked.getByRole('button', { name: 'Turn off interaction', exact: true })
    ).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(locked).toHaveCount(0);
    await expect(next).toBeFocused();
    await row(page, 'wide-next').click();
    const open = await actions(page, 'Wide continue');
    await expect(choice(open, 'Home')).toBeEnabled();
    await open.getByRole('button', { name: 'Back', exact: true }).click();
    await open.getByRole('button', { name: 'Turn off interaction', exact: true }).click();
    await expect(row(page, 'wide-next')).toHaveCount(0);
    await expect(open.getByRole('button', { name: /^Do No action/ })).toBeVisible();
    await expect(page.getByText('Flow · 2 pages · 1 link', { exact: true })).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
});

test('undoes and redoes with keyboard shortcuts', async ({ page }) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    const next = row(page, 'next');
    await next.click();
    await choice(await actions(page, 'Continue button'), 'Home').click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Home');
    await next.focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(next).toHaveAccessibleDescription('Continue button goes to Home');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
});

test('marks hidden controls and leaves them out of reachability', async ({ page }) => {
    const document = automaticLayoutsPrototype();
    document.shapes.next.visible = false;
    document.shapes['wide-next'].visible = false;
    await seed(page, document);
    await page.goto('/flow');
    await expect(page.locator('[data-flow-control][data-inactive="true"]')).toHaveCount(2);
    await expect(row(page, 'next')).toHaveAccessibleDescription(
        'Continue button goes to Details. Hidden, so never shown in the prototype'
    );
    await expect(page.locator('[data-flow-link="next"]')).toHaveAttribute('data-inactive', 'true');
    await expect(screen(page, 'details')).toHaveAttribute('data-dim', 'true');
    await expect(page.getByRole('button', { name: 'Arrange Details' })).toHaveAccessibleDescription(
        "Nothing leads here No links. Down arrow moves to the page's menu and links."
    );
});

test('treats a link that starts hidden in prototype as unreachable until something reveals it', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    for (const id of ['next', 'wide-next']) {
        (document.shapes[id] as InstanceShape).prototypeVisible = false;
    }
    await seed(page, document);
    await page.goto('/flow');
    const waiting = page.locator('[data-flow-link][data-guarded="true"]');
    await expect(waiting).toHaveCount(2);
    await expect(page.locator('[data-flow-link="next"]')).toHaveAttribute('data-guarded', 'true');
    await expect(screen(page, 'details')).toHaveAttribute('data-dim', 'true');
    // "Shown" in the same menu is where that is changed.
    await row(page, 'next').click();
    const menu = await actions(page, 'Continue button');
    await menu.getByRole('button', { name: 'Back', exact: true }).click();
    await menu.getByRole('button', { name: /^Visibility/ }).click();
    await expect(choice(menu, 'Hidden at start')).toHaveAttribute('aria-pressed', 'true');
    await choice(menu, 'Always').click();
    await expect(waiting).toHaveCount(1);
    await expect(screen(page, 'details')).toHaveAttribute('data-dim', 'false');
});

test('keeps the Inspector inside a short window and returns focus to the connector', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/flow');
    await row(page, 'wide-next').click();
    const menu = await actions(page, 'Wide continue');
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(menu.getByRole('button', { name: /^Do / })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row(page, 'wide-next')).toBeFocused();
});

test('moves no screen that did not need to move when a link changes', async ({ page }) => {
    const document = automaticLayoutsPrototype();
    document.frames.third = { ...document.frames.details, id: 'third', name: 'Third' };
    await seed(page, document);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/flow');
    const [home, details, third] = ['home', 'details', 'third'].map((id) => screen(page, id));
    await expect(third).toHaveAttribute('data-dim', 'true');
    const before = {
        home: await settled(home),
        details: await settled(details),
        third: await settled(third)
    };
    // Opening and closing the menu changes nothing.
    await row(page, 'wide-next').click();
    const menu = await actions(page, 'Wide continue');
    await expect(menu).toBeVisible();
    expect(await place(third)).toEqual(before.third);
    // Third gains a link, so it alone moves: beside Details, below it.
    await choice(menu, 'Third').click();
    await expect(third).toHaveAttribute('data-dim', 'false');
    const moved = await settled(third);
    expect(moved.x).toBe(before.details.x);
    expect(moved.y).toBeGreaterThan(before.details.y);
    expect(await place(home)).toEqual(before.home);
    expect(await place(details)).toEqual(before.details);
    // Pointing it back leaves the others where they are again.
    await row(page, 'wide-next').click();
    await menu.getByRole('button', { name: /^Do / }).click();
    await choice(menu, 'Details').click();
    await expect(third).toHaveAttribute('data-dim', 'true');
    await settled(third);
    expect(await place(home)).toEqual(before.home);
    expect(await place(details)).toEqual(before.details);
});

for (const width of [1100, 720]) {
    test(`fits the whole board in a ${width}px window, and fits again from the zoom control`, async ({
        page
    }) => {
        const document = automaticLayoutsPrototype();
        document.frames.third = { ...document.frames.details, id: 'third', name: 'Third' };
        await seed(page, document);
        await page.setViewportSize({ width, height: 800 });
        await page.goto('/flow');
        const board = page.locator('[data-flow-board]');
        const zoomGroup = page.getByRole('group', { name: 'Flow zoom' });
        const fit = page.getByRole('button', { name: 'Fit', exact: true });
        const inside = async () => {
            const frame = (await board.boundingBox())!;
            for (const card of await page.locator('[data-flow-screen]').all()) {
                const box = (await card.boundingBox())!;
                if (
                    box.x < frame.x ||
                    box.y < frame.y ||
                    box.x + box.width > frame.x + frame.width ||
                    box.y + box.height > frame.y + frame.height
                ) {
                    return false;
                }
            }

            return true;
        };
        await expect(page.locator('[data-flow-screen]')).toHaveCount(3);
        expect(await inside()).toBe(true);
        // Fitting keeps the map clear of the toolbar floating over the board.
        const bar = (await page.locator('main > header').boundingBox())!;
        for (const card of await page.locator('[data-flow-screen]').all()) {
            expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
        }
        // Cards are labelled groups, not landmarks.
        expect(await page.locator('main').ariaSnapshot()).not.toContain('region');
        const fittedZoom = await board.getAttribute('data-zoom');
        await expect(zoomGroup.getByRole('button', { name: `Zoom ${fittedZoom}%` })).toBeVisible();
        await page.mouse.move(width / 2, 400);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -400);
        await page.keyboard.up('Control');
        await expect(board).not.toHaveAttribute('data-zoom', fittedZoom!);
        await zoomGroup.getByRole('button', { name: /^Zoom \d+%/ }).click();
        await fit.click();
        await expect(board).toHaveAttribute('data-zoom', fittedZoom!);
        expect(await inside()).toBe(true);
        // Dragging empty board pans, and Ctrl/⌘ 0 brings it back.
        const first = (await screen(page, 'home').boundingBox())!;
        await page.mouse.move(width - 30, 700);
        await page.mouse.down();
        await page.mouse.move(width - 90, 660, { steps: 3 });
        await page.mouse.up();
        expect((await screen(page, 'home').boundingBox())!.x).toBeCloseTo(first.x - 60, 0);
        await page.keyboard.press('ControlOrMeta+0');
        expect((await screen(page, 'home').boundingBox())!.x).toBeCloseTo(first.x, 0);
    });
}

test('describes controls whose imported IDs contain spaces, and opens their menu from the keyboard', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    document.shapes['next control'] = { ...document.shapes.next, id: 'next control' };
    delete document.shapes.next;
    document.shapesIds = document.shapesIds.map((id) => (id === 'next' ? 'next control' : id));
    await seed(page, document);
    await page.goto('/flow');
    const control = row(page, 'next control');
    await expect(control).toHaveAccessibleName('Continue button');
    await expect(control).toHaveAccessibleDescription('Continue button goes to Details');
    await control.press('Enter');
    await expect(control).toHaveAttribute('aria-pressed', 'true');
    await expect(linkMenu(page, 'Continue button')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(control).toBeFocused();
    // ↑ and ↓ walk the card's connector handles without a repeated Add button.
    const rows = screen(page, 'home').locator('li > button');
    await expect(rows).toHaveCount(2);
    await rows.nth(0).focus();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rows.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(rows.nth(0)).toBeFocused();
});

test('keeps the start screen with the document, for Flow and the player alike', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    await expect(screen(page, 'home').getByText('Start', { exact: true })).toBeVisible();
    await expect(page.locator('[data-flow-start="home"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'More for Details', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'Page Details', exact: true });
    await choice(menu, 'Start here').click();
    await expect(screen(page, 'details').getByText('Start', { exact: true })).toBeVisible();
    await expect(page.locator('[data-flow-start="details"]')).toHaveCount(1);
    await expect(screen(page, 'home')).toHaveAttribute('data-dim', 'true');
    // The same menu opens from a right-click, and Play follows the start screen.
    await page.getByRole('button', { name: 'Arrange Details' }).click({ button: 'right' });
    await expect(choice(menu, 'Start here')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await page.goto('/flow');
    await expect(screen(page, 'details').getByText('Start', { exact: true })).toBeVisible();
    await page.goto('/prototype');
    await expect(page.getByLabel('Page', { exact: true })).toHaveValue('details');
});

test('draws a picture of every screen and outlines the selected control on it', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    await expect(page.locator('[data-flow-screen]')).toHaveCount(2);
    for (const name of ['Home', 'Details']) {
        await expect(
            page.getByRole('img', { name: `Picture of ${name}`, exact: true })
        ).toBeVisible();
    }
    const picture = screen(page, 'home').getByRole('img');
    const box = (await picture.boundingBox())!;
    expect(Math.round((box.height / box.width) * 264)).toBe(170);
    await expect(page.locator('[data-thumbnail-outline]')).toHaveCount(0);
    await row(page, 'next').click();
    await expect(screen(page, 'home').locator('[data-thumbnail-outline]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    // Selecting a screen highlights its links in and out.
    await page.getByRole('button', { name: 'Select Details', exact: true }).click();
    await expect(screen(page, 'details')).toHaveAttribute('data-selected', 'true');
    await expect(page.locator('[data-flow-link][data-selected="true"]')).toHaveCount(2);
});

test('sets visibility actions and launch visibility in the same Inspector', async ({ page }) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    const next = row(page, 'next');
    await next.click();
    const menu = await actions(page, 'Continue button');

    await expect(menu.getByText('Show or hide', { exact: true })).toBeVisible();
    await choice(menu, 'Name field').click();
    await expect(next).toHaveAccessibleDescription('Continue button shows or hides Name field');
    await expect(page.locator('[data-flow-link="next"]')).toHaveCount(0);
    const hidden = menu.getByRole('checkbox', { name: 'Name field starts hidden', exact: true });
    await expect(hidden).not.toBeChecked();
    await hidden.check();
    await expect(hidden).toBeChecked();
    // Launch visibility belongs to the selected action, rather than the action picker.
    await menu.getByRole('button', { name: /^Do / }).click();
    await expect(menu.getByRole('button', { name: 'Name field starts hidden' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // The target itself now starts hidden: its own "Shown" says so.
    await page.getByRole('button', { name: 'Arrange Home', exact: true }).click();
    await page
        .getByRole('complementary', { name: 'Page Home', exact: true })
        .getByRole('button', { name: /^Name field/ })
        .click();
    const target = linkMenu(page, 'Name field');
    await target.getByRole('button', { name: /^Visibility/ }).click();
    await expect(choice(target, 'Hidden at start')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    // Two edits, two undo steps.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
});

test('adds a named state from the Inspector and makes the control switch it', async ({ page }) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    const next = row(page, 'next');
    await next.click();
    const menu = await actions(page, 'Continue button');

    await menu.getByRole('button', { name: 'New state…', exact: true }).click();
    const form = page.getByRole('form', { name: 'New state' });
    await expect(form.getByRole('textbox')).toBeFocused();
    await form.getByRole('textbox').fill('Help is open');
    await form.getByRole('button', { name: 'Add state', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(next).toHaveAccessibleDescription('Continue button switches Help is open');
    // The new state and the switch are one step: one Undo takes back both.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(next).toHaveAccessibleDescription('Continue button switches Help is open');
    // The other control can now be shown only while that state is on.
    await row(page, 'wide-next').click();
    const other = linkMenu(page, 'Wide continue');
    await other.getByRole('button', { name: /^Visibility/ }).click();
    await choice(other, 'When Help is open is on').click();
    await expect(row(page, 'wide-next')).toHaveAccessibleDescription(
        'Wide continue goes to Details, if Help is open is on'
    );
    await expect(page.locator('[data-flow-link="wide-next"]')).toHaveAttribute(
        'data-guarded',
        'true'
    );
});

for (const name of ['List / detail', 'Forms', 'Sign-in', 'Settings']) {
    test(`draws ${name} with a picture per screen and no link across a card`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto('/documents');
        await page.getByRole('button', { name: 'Templates', exact: true }).click();
        await page.getByRole('button', { name: `Use ${name} template`, exact: true }).click();
        await page.locator('#screen-views > g').first().waitFor();
        await page.goto('/flow');
        const cards = page.locator('[data-flow-screen]');
        await expect(cards).toHaveCount(3);
        await expect(page.locator('[data-flow-screen] svg[role="img"]')).toHaveCount(
            await cards.count()
        );
        await expect(page.locator('[data-flow-start]')).toHaveCount(1);
        const goes = await page.locator('[data-flow-control][data-effect="go"]').count();
        await expect(page.locator('[data-flow-link]')).toHaveCount(goes);
        // Walk each line in small steps: no point of it may lie inside a card.
        const crossings = await page.evaluate(() => {
            const boxes = [...document.querySelectorAll('[data-flow-screen]')].map((card) =>
                card.getBoundingClientRect()
            );
            let count = 0;
            for (const path of document.querySelectorAll<SVGPathElement>('[data-flow-link]')) {
                const matrix = path.getScreenCTM()!;
                const length = path.getTotalLength();
                for (let at = 0; at <= length; at += 2) {
                    const point = path.getPointAtLength(at).matrixTransform(matrix);
                    if (
                        boxes.some(
                            (box) =>
                                point.x > box.left + 1 &&
                                point.x < box.right - 1 &&
                                point.y > box.top + 1 &&
                                point.y < box.bottom - 1
                        )
                    ) {
                        count++;
                    }
                }
            }

            return count;
        });
        expect(crossings).toBe(0);
        // Drag handles follow the exit edge, including left and upward return links.
        const misplaced = await page.locator('[data-flow-control][data-effect="go"]').evaluateAll(
            (buttons) =>
                buttons.filter((button) => {
                    const port = button.parentElement!;
                    const dot = port.querySelector('[data-flow-dot]')?.getBoundingClientRect();
                    if (!dot) {
                        return true;
                    }
                    const handle = button.getBoundingClientRect();
                    const dx = (dot.left + dot.right - handle.left - handle.right) / 2;
                    const dy = (dot.top + dot.bottom - handle.top - handle.bottom) / 2;

                    return port.dataset.side === 'left'
                        ? dx >= 0
                        : port.dataset.side === 'right'
                          ? dx <= 0
                          : port.dataset.side === 'top'
                            ? dy >= 0
                            : dy <= 0;
                }).length
        );
        expect(misplaced).toBe(0);
        const slug = name.replace(/[^a-z]+/gi, '-').toLowerCase();
        await page.screenshot({ path: `test-results/flow-${slug}.png` });
    });
}

test('zooms with two fingers on a touch screen, starting on a card or on empty board', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.goto('/flow');
    const board = page.locator('[data-flow-board]');
    await expect(screen(page, 'home')).toBeVisible();
    const before = Number(await board.getAttribute('data-zoom'));
    const thumb = (await page.getByRole('button', { name: 'Select Home' }).boundingBox())!;
    // One finger on a card's picture, one on empty board, spreading apart.
    await page.evaluate(
        ({ from }) => {
            const send = (type: string, id: number, x: number, y: number) => {
                const target =
                    (type === 'pointerdown' ? document.elementFromPoint(x, y) : null) ??
                    document.querySelector('[data-flow-board]')!;
                target.dispatchEvent(
                    new PointerEvent(type, {
                        pointerId: id,
                        pointerType: 'touch',
                        isPrimary: id === 1,
                        clientX: x,
                        clientY: y,
                        bubbles: true
                    })
                );
            };
            send('pointerdown', 1, from.x, from.y);
            send('pointerdown', 2, from.x + 100, from.y);
            for (let step = 1; step <= 10; step++) {
                send('pointermove', 1, from.x - step * 10, from.y);
                send('pointermove', 2, from.x + 100 + step * 10, from.y);
            }
            send('pointerup', 1, from.x - 100, from.y);
            send('pointerup', 2, from.x + 200, from.y);
        },
        { from: { x: thumb.x + 40, y: thumb.y + 40 } }
    );
    // 100 px apart became 300 px apart.
    await expect
        .poll(async () => Number(await board.getAttribute('data-zoom')))
        .toBeGreaterThanOrEqual(Math.min(200, before * 3) - 1);
    expect(Number(await board.getAttribute('data-zoom'))).toBeLessThanOrEqual(
        Math.min(200, before * 3) + 1
    );
    const zoomed = await board.getAttribute('data-zoom');
    await expect(page.getByRole('button', { name: `Zoom ${zoomed}%` })).toBeVisible();
});

/** The middle of an element, for the mouse. */
async function middle(target: Locator) {
    const box = (await target.boundingBox())!;

    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function threeScreens() {
    const document = automaticLayoutsPrototype();
    document.frames.third = { ...document.frames.details, id: 'third', name: 'Third' };

    return document;
}

test('links a control by dragging it from the picture onto a screen, and Esc cancels', async ({
    page
}) => {
    await seed(page, threeScreens());
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/flow');
    const next = row(page, 'next');
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    const control = screen(page, 'home').locator('[data-thumbnail-control="next"]');
    let from = await middle(control);
    let third = await middle(page.getByRole('button', { name: 'Select Third', exact: true }));
    // Under the pointer the control is outlined, as something to pick up.
    await page.mouse.move(from.x, from.y);
    await expect(control).toHaveCSS('stroke', 'rgb(26, 93, 219)');
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + 10, { steps: 2 });
    await expect(page.locator('[data-flow-live]')).toHaveCount(1);
    // Every screen offers itself; the one under the pointer, still Home, more strongly.
    await expect(page.locator('[data-flow-screen][data-drop="can"]')).toHaveCount(2);
    await expect(screen(page, 'home')).toHaveAttribute('data-drop', 'over');
    await page.mouse.move(third.x, third.y, { steps: 4 });
    await expect(screen(page, 'third')).toHaveAttribute('data-drop', 'over');
    await page.mouse.up();
    await expect(page.locator('[data-flow-live]')).toHaveCount(0);
    await expect(page.locator('[data-flow-screen][data-drop]')).toHaveCount(0);
    await expect(next).toHaveAccessibleDescription('Continue button goes to Third');
    await expect(next).toHaveAttribute('aria-pressed', 'true');
    // The drop is one undo step, and does not count as a click on either screen.
    await expect(page.locator('[data-flow-screen][data-selected="true"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();

    // Opening the Inspector changes the map's available space. Measure the live controls again.
    from = await middle(control);
    third = await middle(page.getByRole('button', { name: 'Select Third', exact: true }));
    // Esc while dragging, or letting go over empty board, changes nothing.
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(third.x, third.y, { steps: 4 });
    await expect(page.locator('[data-flow-live]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-flow-live]')).toHaveCount(0);
    await page.mouse.up();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 200, from.y + 500, { steps: 4 });
    await expect(page.locator('[data-flow-live]')).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator('[data-flow-live]')).toHaveCount(0);
    await expect(next).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();

    // A control with no action yet gains its first link the same way.
    const field = screen(page, 'home').locator('[data-thumbnail-control="name"]');
    await field.hover();
    await page.mouse.down();
    // Aim at the current, settled card rather than coordinates cached before Undo/refitting.
    await page.getByRole('button', { name: 'Select Third', exact: true }).hover();
    await expect(screen(page, 'third')).toHaveAttribute('data-drop', 'over');
    await page.mouse.up();
    await expect(row(page, 'name')).toHaveAccessibleDescription(
        'Enter in Name field goes to Third'
    );
});

test('re-aims a link by dragging its dot onto another screen', async ({ page }) => {
    await seed(page, threeScreens());
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/flow');
    const dot = page.locator('[data-flow-dot="wide-next"]');
    await expect(dot).toHaveAttribute('data-draggable', 'true');
    const from = await middle(dot);
    const third = await middle(page.getByRole('button', { name: 'Arrange Third' }));
    // A press a few pixels off the 9 px dot still takes hold of it.
    await page.mouse.move(from.x + 8, from.y - 8);
    await page.mouse.down();
    await page.mouse.move(third.x, third.y, { steps: 4 });
    await expect(screen(page, 'third')).toHaveAttribute('data-drop', 'over');
    await page.mouse.up();
    await expect(row(page, 'wide-next')).toHaveAccessibleDescription('Wide continue goes to Third');
    await expect(page.locator('[data-flow-link="wide-next"]')).toHaveAttribute(
        'data-selected',
        'true'
    );
});

test('offers no dragging to link in a locked document', async ({ page }) => {
    const document = threeScreens();
    document.locked = true;
    await seed(page, document);
    await page.goto('/flow');
    await expect(row(page, 'next')).toBeVisible();
    await expect(page.locator('[data-thumbnail-control]')).toHaveCount(0);
    await expect(page.locator('[data-flow-dot="next"]')).toHaveAttribute('data-draggable', 'false');
});

test('keeps a dragged screen where it was put when links change, until Tidy up', async ({
    page
}) => {
    await seed(page, threeScreens());
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/flow');
    const third = screen(page, 'third');
    const automatic = await settled(third);
    const board = page.locator('[data-flow-board]');
    const empty = { x: 60, y: 900 };
    // Nothing was moved, so the board's own menu has nothing to offer.
    await page.mouse.click(empty.x, empty.y, { button: 'right' });
    await expect(page.getByRole('menu', { name: 'Board', exact: true })).toHaveCount(0);
    // Dragging by the picture, away from any control, moves the card.
    const picture = (await page
        .getByRole('button', { name: 'Select Third', exact: true })
        .boundingBox())!;
    const zoom = Number(await board.getAttribute('data-zoom')) / 100;
    await page.mouse.move(picture.x + 6, picture.y + 6);
    await page.mouse.down();
    await page.mouse.move(picture.x + 66, picture.y - 34, { steps: 3 });
    await page.mouse.up();
    const put = await settled(third);
    expect(put.x).toBeCloseTo(automatic.x + 60 / zoom, 0);
    expect(put.y).toBeCloseTo(automatic.y - 40 / zoom, 0);
    await expect(third).toHaveAttribute('data-selected', 'false');
    // A link to it changes its column underneath; the card does not move.
    await row(page, 'wide-next').click();
    await choice(await actions(page, 'Wide continue'), 'Third').click();
    await expect(third).toHaveAttribute('data-dim', 'false');
    const after = await settled(third);
    expect(after.x).toBeCloseTo(put.x, 0);
    expect(after.y).toBeCloseTo(put.y, 0);
    await page.goto('/flow');
    const reloaded = await settled(third);
    expect(reloaded.x).toBeCloseTo(put.x, 0);
    expect(reloaded.y).toBeCloseTo(put.y, 0);
    // Tidy up puts every screen back in the automatic layout, and then has nothing left to do.
    await page.mouse.click(empty.x, empty.y, { button: 'right' });
    await page
        .getByRole('menu', { name: 'Board', exact: true })
        .getByRole('menuitem', { name: 'Tidy up', exact: true })
        .click();
    const tidied = await settled(third);
    expect(tidied.x).toBe((await settled(screen(page, 'details'))).x);
    expect(tidied.y).toBeGreaterThan((await place(screen(page, 'details'))).y);
    await page.mouse.click(empty.x, empty.y, { button: 'right' });
    await expect(page.getByRole('menu', { name: 'Board', exact: true })).toHaveCount(0);
});

const check = (page: Page) => page.locator('[data-flow-check]');

test('counts a broken link as a problem, lists an end screen as a note, and offers the fix', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    (document.shapes.next as InstanceShape).interactions = {
        activate: { type: 'navigate', screenId: 'deleted-screen' }
    };
    await seed(page, document);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/flow');
    await expect(check(page)).toHaveAccessibleName('1 problem');
    await expect(check(page)).toHaveText('1problem');
    await check(page).click();
    const panel = page.getByRole('dialog', { name: 'Check', exact: true });
    await expect(panel.locator('[data-flow-remark="problem"]')).toHaveText(
        '“Continue button” on Home: the page it goes to was deleted.Pick another page'
    );
    // Where the flow ends is worth knowing, and is not counted.
    await expect(panel.locator('[data-flow-remark="note"]')).toHaveText('Details ends the flow.');
    // A remark selects what it is about and puts the keyboard there.
    await panel.getByRole('button', { name: 'Details ends the flow.', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(screen(page, 'details')).toHaveAttribute('data-selected', 'true');
    await expect(page.getByRole('button', { name: 'Arrange Details', exact: true })).toBeFocused();
    // The fix opens the link's own menu; one choice there clears the problem.
    await check(page).click();
    await panel.getByRole('button', { name: 'Pick another page', exact: true }).click();
    await expect(row(page, 'next')).toHaveAttribute('aria-pressed', 'true');
    await choice(await actions(page, 'Continue button'), 'Details').click();
    await expect(check(page)).toHaveAccessibleName('No problems');
    await expect(check(page)).toHaveText('No problems');
    await expect(page.locator('[data-flow-announce]')).toHaveText(
        'Link changed: Continue button goes to Details'
    );
    // The popover also says where the prototype starts, and changes it.
    await check(page).click();
    const start = panel.getByRole('combobox', { name: 'Start page', exact: true });
    await expect(start).toHaveValue('home');
    await start.selectOption('details');
    await expect(page.locator('[data-flow-start]')).toHaveAttribute('data-flow-start', 'details');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(check(page)).toBeFocused();
});

test('pans to a screen that Check points at when it is out of view', async ({ page }) => {
    await seed(page, threeScreens());
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.goto('/flow');
    const third = screen(page, 'third');
    await expect(third).toBeVisible();
    // Zoomed in on the top-left corner, Third is off the window.
    await page.mouse.move(120, 200);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -600);
    await page.keyboard.up('Control');
    await expect(third).not.toBeInViewport({ ratio: 0.99 });
    await check(page).click();
    await page
        .getByRole('dialog', { name: 'Check', exact: true })
        .getByRole('button', { name: 'Nothing leads to Third.', exact: true })
        .click();
    await expect(third).toHaveAttribute('data-selected', 'true');
    await expect(page.getByRole('button', { name: 'Select Third', exact: true })).toBeInViewport({
        ratio: 0.99
    });
});

test('stacks the contextual Inspector below the screen list on narrow windows', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/flow');
    const list = page.locator('[data-flow-list]');
    await expect(list).toBeVisible();
    await expect(page.locator('[data-flow-board]')).toHaveCount(0);
    await expect(list.getByRole('group')).toHaveCount(2);
    const next = row(page, 'next');
    await expect(next).toHaveText('Continue button goes to Details');
    await next.click();
    const inspector = await actions(page, 'Continue button');
    await expect(inspector).toBeInViewport({ ratio: 1 });
    const box = (await inspector.boundingBox())!;
    expect(box.x).toBe(0);
    expect(box.width).toBe(390);
    await choice(inspector, 'Home').click();
    await expect(next).toHaveText('Continue button goes to Home');
    await inspector.getByRole('button', { name: 'Close Inspector' }).click();
    await expect(next).toBeFocused();
    await expect(check(page)).toHaveAccessibleName('No problems');
    await page.setViewportSize({ width: 900, height: 844 });
    await expect(page.locator('[data-flow-board]')).toBeVisible();
    await expect(list).toHaveCount(0);
});

test('moves by keyboard: Tab between screens, arrows along a card, ⌫ removes, Esc deselects', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/flow');
    const home = page.getByRole('button', { name: 'Arrange Home', exact: true });
    const details = page.getByRole('button', { name: 'Arrange Details', exact: true });
    await expect(home).toHaveAccessibleDescription(
        "2 links. Down arrow moves to the page's menu and links."
    );
    await home.focus();
    // One Tab stop per screen.
    await page.keyboard.press('Tab');
    await expect(details).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(home).toBeFocused();
    // ↓ walks the card: its menu button, then its rows.
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'More for Home', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'next')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(linkMenu(page, 'Continue button')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row(page, 'next')).toBeFocused();
    // Escape closes the Inspector and deselects the interaction.
    await expect(row(page, 'next')).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'wide-next')).toBeFocused();
    // ⌫ removes the link in one undo step and says so.
    await page.keyboard.press('Backspace');
    await expect(row(page, 'wide-next')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Arrange Home', exact: true })).toBeFocused();
    await expect(page.locator('[data-flow-announce]')).toHaveText(
        'Link removed: Wide continue goes to Details'
    );
    await page.keyboard.press('ControlOrMeta+z');
    await expect(row(page, 'wide-next')).toBeVisible();
    await expect(page.locator('[data-flow-announce]')).toHaveText(
        'Link added: Wide continue goes to Details'
    );
    // Tidy up has a keyboard path: the screen's own menu, once something was moved.
    await home.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Page Home', exact: true });
    await expect(menu.getByRole('menuitem', { name: 'Tidy up', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await home.focus();
    const before = await settled(screen(page, 'home'));
    await page.keyboard.press('Alt+ArrowDown');
    expect((await settled(screen(page, 'home'))).y).toBe(before.y + 20);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await menu.getByRole('menuitem', { name: 'Tidy up', exact: true }).click();
    expect((await settled(screen(page, 'home'))).y).toBe(before.y);
});

test('leaves a locked link alone when ⌫ is pressed on its row', async ({ page }) => {
    const document = automaticLayoutsPrototype();
    document.shapes.next.locked = true;
    await seed(page, document);
    await page.goto('/flow');
    await row(page, 'next').focus();
    await page.keyboard.press('Backspace');
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button goes to Details');
});

test('keeps Check readable and large enough to tap on a touch screen', async ({ browser }) => {
    const context = await browser.newContext({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 390, height: 844 }
    });
    const page = await context.newPage();
    const document = automaticLayoutsPrototype();
    (document.shapes.next as InstanceShape).interactions = {
        activate: { type: 'navigate', screenId: 'deleted-screen' }
    };
    await seed(page, document);
    await page.goto('/flow');
    const button = check(page);
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await button.tap();
    const panel = page.getByRole('dialog', { name: 'Check', exact: true });
    // Opaque, so the list underneath never shows through the remarks.
    await expect(panel).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    for (const target of await panel.locator('button, select').all()) {
        expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await context.close();
});

test('discovers controls, their actual events and searchable actions without applying a search', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/flow');
    await page.getByRole('button', { name: 'Add interaction', exact: true }).click();
    const sources = page.getByRole('complementary', { name: 'Choose a control' });
    await sources.getByRole('searchbox', { name: 'Find a control' }).fill('Name field');
    await expect(sources.getByRole('button', { name: /^Wide continue/ })).toHaveCount(0);
    await sources.getByRole('button', { name: /^Name field/ }).click();
    const inspector = linkMenu(page, 'Name field');
    await page.getByRole('button', { name: 'Arrange Home', exact: true }).click();
    const screenInspector = page.getByRole('complementary', { name: 'Page Home' });
    await expect(screenInspector.getByRole('button', { name: /^Wide continue/ })).toBeVisible();
    await screenInspector.getByRole('button', { name: /^Name field/ }).click();
    await expect(inspector.getByRole('group', { name: 'When', exact: true })).toContainText(
        'Enter'
    );
    await expect(inspector.getByRole('button', { name: /^When / })).toHaveCount(0);
    const eventHelp = inspector.getByRole('button', { name: 'About events', exact: true });
    await expect(eventHelp).toHaveAttribute('aria-expanded', 'false');
    await eventHelp.click();
    await expect(inspector.getByText('Buttons use Tap / Click.', { exact: false })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(eventHelp).toHaveAttribute('aria-expanded', 'false');
    await expect(eventHelp).toBeFocused();
    await inspector.getByRole('button', { name: /^Do / }).click();
    const search = inspector.getByRole('searchbox', { name: 'Search actions' });
    await expect(search).toBeFocused();
    await search.fill('navigate');
    await expect(inspector.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
    await search.fill('Home');
    await expect(inspector.getByRole('button', { name: 'Details', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await inspector.getByRole('button', { name: 'Home', exact: true }).click();
    await expect(row(page, 'name')).toHaveAccessibleDescription('Enter in Name field goes to Home');
    await expect(
        inspector.getByRole('button', { name: 'Do Go to Home', exact: true })
    ).toBeFocused();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(row(page, 'name')).toHaveCount(0);
    await expect(
        inspector.getByRole('button', { name: 'Do No action', exact: true })
    ).toBeVisible();
    await page.screenshot({ path: 'test-results/flow-inspector-discovery.png' });
    await inspector.getByRole('button', { name: /^Do / }).click();
    await search.fill('navigate');
    await page.screenshot({ path: 'test-results/flow-inspector-actions.png' });
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(inspector).toBeInViewport({ ratio: 1 });
    expect(
        await page
            .locator('header')
            .first()
            .evaluate((element) => element.scrollWidth <= element.clientWidth)
    ).toBe(true);
    await page.screenshot({ path: 'test-results/flow-inspector-phone.png' });
});

test('authors typed state actions and reset, and distinguishes explicit none from inheritance', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    document.prototypeBooleans.count = { id: 'count', name: 'Count', type: 'number', initial: 1 };
    await seed(page, document);
    await page.goto('/flow');
    await row(page, 'next').click();
    const inspector = await actions(page, 'Continue button');
    await inspector.getByRole('searchbox', { name: 'Search actions' }).fill('Set Count');
    await inspector.getByRole('button', { name: 'Count', exact: true }).click();
    const value = inspector.getByRole('spinbutton', { name: 'Value' });
    await value.fill('');
    await expect(inspector.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
    await value.fill('12.5');
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription(/12.5/);
    await inspector.getByRole('button', { name: /^Do / }).click();
    await inspector.getByRole('searchbox', { name: 'Search actions' }).fill('Reset Count');
    await inspector.getByRole('button', { name: 'Count', exact: true }).click();
    await expect(inspector.getByRole('spinbutton', { name: 'Value' })).toHaveValue('12.5');
    const change = inspector.getByLabel('Change', { exact: true });
    await change.selectOption('add');
    const amount = inspector.getByRole('spinbutton', { name: 'Amount' });
    await expect(amount).toHaveValue('1');
    await change.selectOption('set');
    await expect(value).toHaveValue('12.5');
    await change.selectOption('add');
    await amount.fill('-3');
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription(/subtracts 3 from Count/);
    await inspector.getByRole('button', { name: /^Do / }).click();
    await inspector.getByRole('button', { name: 'Count', exact: true }).click();
    await expect(amount).toHaveValue('-3');
    await change.selectOption('reset');
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription(/resets Count/i);
    await inspector.getByRole('button', { name: /^Do / }).click();
    await inspector.getByRole('searchbox', { name: 'Search actions' }).fill('No action');
    await inspector.getByRole('button', { name: 'No action', exact: true }).click();
    await expect(row(page, 'next')).toHaveCount(0);
    await expect(inspector.getByText('Uses the component’s action.')).toHaveCount(0);
    await inspector.getByRole('button', { name: /^Do / }).click();
    await inspector.getByRole('searchbox', { name: 'Search actions' }).fill('Component’s action');
    await inspector.getByRole('button', { name: /^Component’s action/ }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(inspector.getByText('Uses the component’s action.')).toBeVisible();
});

test('opens an interaction directly from a control in the screen picture without editing it', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    await screen(page, 'home').locator('[data-thumbnail-control="next"]').click();
    const inspector = linkMenu(page, 'Continue button');
    await expect(inspector.getByRole('group', { name: 'When', exact: true })).toContainText(
        'Tap / Click'
    );
    await expect(inspector.getByText('Home', { exact: true })).toBeVisible();
    await expect(
        inspector.getByRole('button', { name: 'Do Go to Details', exact: true })
    ).toBeVisible();
    await expect(row(page, 'next')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await inspector.getByRole('button', { name: 'Close Inspector' }).click();
    await expect(row(page, 'next')).toBeFocused();
    // The map refits after the Inspector closes; wait for its card to settle before aiming.
    await screen(page, 'home').hover({ position: { x: 5, y: 5 } });
    const point = await page.locator('[data-flow-link="next"]').evaluate((element) => {
        const path = element as SVGPathElement;
        const middle = path.getPointAtLength(path.getTotalLength() / 2);
        const client = middle.matrixTransform(path.getScreenCTM()!);

        return { x: client.x, y: client.y };
    });
    await page.mouse.click(point.x, point.y);
    await expect(inspector).toBeVisible();
});

test('offers one state entry with toggle, set and reset, applying only on Apply', async ({
    page
}) => {
    const document = automaticLayoutsPrototype();
    document.prototypeBooleans.help = { id: 'help', name: 'Help', initial: false };
    await seed(page, document);
    await page.goto('/flow');
    await row(page, 'next').click();
    const inspector = await actions(page, 'Continue button');
    await inspector.getByRole('searchbox', { name: 'Search actions' }).fill('Help');
    await expect(inspector.getByRole('button', { name: 'Help', exact: true })).toHaveCount(1);
    await expect(
        inspector.getByRole('button', { name: /Switch Help|Turn Help|Reset Help/ })
    ).toHaveCount(0);
    await inspector.getByRole('button', { name: 'Help', exact: true }).click();
    const change = inspector.getByRole('combobox', { name: 'Change', exact: true });
    await expect(change).toHaveValue('toggle');
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button switches Help');
    await inspector.getByRole('button', { name: /^Do / }).click();
    await inspector.getByRole('button', { name: 'Help', exact: true }).click();
    await change.selectOption('set');
    await inspector.getByRole('combobox', { name: 'Value', exact: true }).selectOption('true');
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button turns Help on');
    await inspector.getByRole('button', { name: /^Do / }).click();
    await inspector.getByRole('button', { name: 'Help', exact: true }).click();
    await expect(inspector.getByRole('combobox', { name: 'Value', exact: true })).toHaveValue(
        'true'
    );
    await inspector.getByRole('combobox', { name: 'Value', exact: true }).selectOption('false');
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button turns Help off');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button turns Help on');
});

test('shows creation only once, starts with unassigned controls and labels the start screen as status', async ({
    page
}) => {
    await seed(page, automaticLayoutsPrototype());
    await page.goto('/flow');
    await expect(page.getByRole('button', { name: 'Add interaction', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Add link on|Interactions on/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Arrange Home', exact: true }).click();
    const inspector = page.getByRole('complementary', { name: 'Page Home' });
    await expect(inspector.getByText('Start page', { exact: true })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Start page', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Add interaction', exact: true }).click();
    const sources = page.getByRole('complementary', { name: 'Choose a control' });
    await expect(sources.getByRole('button', { name: /^Continue button/ })).toHaveCount(0);
    await expect(sources.getByRole('heading', { name: 'Details', exact: true })).toHaveCount(0);
    await expect(
        sources.getByRole('button', { name: /^Name field/ }).locator('.lucide-corner-down-left')
    ).toHaveCount(1);
    await sources.getByRole('button', { name: /^Name field/ }).click();
    await expect(linkMenu(page, 'Name field').getByText('Home', { exact: true })).toBeVisible();
});

test('keeps a rejected text-state draft open and shows its validation error', async ({ page }) => {
    const document = automaticLayoutsPrototype();
    document.prototypeBooleans.message = {
        id: 'message',
        name: 'Message',
        type: 'text',
        initial: ''
    };
    await seed(page, document);
    await page.goto('/flow');
    await row(page, 'next').click();
    const inspector = await actions(page, 'Continue button');
    await inspector.getByRole('button', { name: 'Message', exact: true }).click();
    const field = inspector.getByRole('textbox', { name: 'Value', exact: true });
    const draft = 'x'.repeat(1001);
    await field.fill(draft);
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(inspector.getByText('A state value has up to 1,000 characters.')).toBeVisible();
    await expect(field).toHaveValue(draft);
    await expect(row(page, 'next')).toHaveAccessibleDescription('Continue button goes to Details');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await field.fill('Valid message');
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(row(page, 'next')).toHaveAccessibleDescription(
        'Continue button sets Message to “Valid message”'
    );
});
