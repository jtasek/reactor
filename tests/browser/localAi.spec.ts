import { expect, test, type Locator, type Page } from '@playwright/test';
import { shapes } from './support/editor';

const editWithWords = (page: Page) =>
    page.getByRole('navigation', { name: 'Application' }).getByRole('button', {
        name: 'Edit with words'
    });

async function ask(page: Page, words: string) {
    const prompt = page.getByRole('textbox', { name: 'Change to make' });

    await prompt.fill(words);
    await prompt.press('Enter');
}

test('the chat is not offered signed out without ?ai=local', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('svg#surface')).toBeVisible();
    await expect(editWithWords(page)).toHaveCount(0);
});

test('?ai=local answers the chat in the browser, with no request to the server', async ({
    page
}) => {
    const sent: string[] = [];

    page.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/ai')) {
            sent.push(request.url());
        }
    });
    await page.goto('/?ai=local');
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'false');
    await editWithWords(page).click();
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'true');

    const chat = page.getByRole('group', { name: 'Chat controls' });

    await expect(chat).toContainText('Local test model');
    await ask(page, 'add 2 red circles');
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(shapes(page)).toHaveCount(2);

    await ask(page, '/repair add a rectangle');
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(shapes(page)).toHaveCount(3);

    await ask(page, '/fail limit');
    await expect(chat.getByRole('alert')).toContainText('used up today’s AI requests');

    // Words only are shown once, as the answer, not again as a problem.
    await ask(page, '/words Hello there');
    // The words come back to the composer once the answer has ended.
    await expect(page.getByRole('textbox', { name: 'Change to make' })).toHaveValue(
        '/words Hello there'
    );
    await expect(chat.getByText('Hello there', { exact: true })).toHaveCount(1);

    await editWithWords(page).click();
    await expect(chat).toHaveCount(0);
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'false');

    // The choice lasts for the tab, until the address asks for the server again.
    await page.goto('/');
    await expect(editWithWords(page)).toBeVisible();
    await page.goto('/?ai=server');
    await expect(page.locator('svg#surface')).toBeVisible();
    await expect(editWithWords(page)).toHaveCount(0);
    expect(sent).toEqual([]);
});

test('the selection offers the AI bar, which shares its chat with the panel', async ({ page }) => {
    await page.goto('/?ai=local');
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'false');
    await editWithWords(page).click();
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'true');
    await ask(page, 'add a red rectangle');

    const chat = page.getByRole('group', { name: 'Chat controls' });

    await chat.getByRole('button', { name: 'Accept' }).click();
    await page.getByRole('button', { name: 'Close AI chat' }).click();

    const askAi = page.getByRole('button', { name: 'Ask AI about the selection' });

    await expect(askAi).toHaveCount(0);
    await page.getByRole('button', { name: 'rectangle-1' }).first().click();
    const more = page.getByRole('button', { name: 'More selection actions' });
    await expect(more).toHaveCSS('border-radius', '50%');
    const aiBox = (await askAi.boundingBox())!;
    expect(await more.boundingBox()).toMatchObject({
        x: aiBox.x,
        width: aiBox.width,
        height: aiBox.height
    });

    // Bring the drawing out from under the Explorer, where the button can be pressed.
    await page.mouse.move(640, 400);
    await page.mouse.wheel(-420, -260);
    await askAi.click();

    const bar = page.getByRole('region', { name: 'AI bar' });

    await expect(bar.getByRole('textbox', { name: 'Change to make' })).toBeFocused();
    await expect(bar).toContainText('rectangle-1');
    // The button hides while the chat is open.
    await expect(askAi).toHaveCount(0);
    await ask(page, 'make it green');
    await bar.getByRole('button', { name: 'Accept' }).click();
    await expect(bar).toContainText('Applied 1 change.');

    await bar.getByRole('button', { name: 'Open in chat panel' }).click();
    await expect(bar).toHaveCount(0);
    // The panel carries on the bar's conversation; closing the panel earlier ended the first one.
    await expect(page.getByRole('log', { name: 'AI conversation' })).toContainText('make it green');

    await page.getByRole('button', { name: 'Close AI chat' }).click();
    await askAi.click();
    await page.keyboard.press('Escape');
    await expect(bar).toHaveCount(0);
    await expect(askAi).toBeVisible();

    // Data has no selection bar, so an open chat must appear in its panel.
    await askAi.click();
    await expect(bar).toBeVisible();
    await page.getByRole('link', { name: 'Data', exact: true }).click();
    await expect(page.getByRole('region', { name: 'AI chat' })).toContainText('Local test model');
});

test('help gives examples by kind, the full list on request, and Tab finishes a sentence', async ({
    page
}) => {
    await page.goto('/?ai=local');
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'false');
    await editWithWords(page).click();
    await expect(editWithWords(page)).toHaveAttribute('aria-pressed', 'true');

    const chat = page.getByRole('group', { name: 'Chat controls' });
    const prompt = page.getByRole('textbox', { name: 'Change to make' });
    const applied = chat.getByText(/^Applied/);

    // Clear of the panels over the canvas, where it can be clicked.
    for (const [index, words] of [
        'add a 160x48 rectangle named "Card"',
        'move all rectangles right 400',
        'move all rectangles down 300'
    ].entries()) {
        await ask(page, words);
        await chat.getByRole('button', { name: 'Accept' }).click();
        await expect(applied).toHaveCount(index + 1);
    }
    await shapes(page).first().click();
    await ask(page, 'help');
    await expect(chat.getByRole('term')).toHaveText(['Add', 'ChangeCard', 'Arrange']);
    await expect(chat.getByRole('definition').nth(1)).toContainText('now 0');
    await expect(chat.getByRole('definition').nth(2)).not.toContainText('help all');
    await expect(prompt).toHaveValue('help');
    await chat.getByRole('button', { name: 'corner radius 12' }).click();
    await expect(prompt).toHaveValue('corner radius 12');
    await expect(prompt).toBeFocused();

    await prompt.fill('make it wi');
    await expect(chat.getByText('Tab to complete')).toBeVisible();
    await expect(prompt).toHaveAccessibleDescription(/^Tab to complete ?: make it wider by 40$/);
    await prompt.press('Tab');
    await expect(prompt).toHaveValue('make it wider by 40');
    await expect(prompt).toBeFocused();
    await prompt.press('Enter');
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(applied).toHaveCount(4);

    await ask(page, 'help all');
    await expect(chat.getByRole('heading', { name: 'Everything I understand' })).toBeVisible();
    await expect(chat).toContainText('font weight');
    await expect(prompt).toHaveValue('help all');
});

test('both actions follow the rotated corners and hide while turning', async ({ page }) => {
    await page.goto('/?ai=local');
    await page.locator('#surface').waitFor();
    await page.keyboard.press('r');
    await page.mouse.move(530, 330);
    await page.mouse.down();
    await page.mouse.move(675, 393, { steps: 5 });
    await page.mouse.up();

    const menu = page.getByRole('button', { name: 'More selection actions' });
    const ai = page.getByRole('button', { name: 'Ask AI about the selection' });
    const rotate = page.locator('[data-type="rotate"]').first();

    await rotate.hover();
    await page.mouse.down();
    await page.mouse.move(575, 287, { steps: 5 });
    await expect(menu).toHaveCount(0);
    await expect(ai).toHaveCount(0);
    await page.mouse.up();
    await page.mouse.move(600, 360);

    const center = async (target: Locator) => {
        const box = (await target.boundingBox())!;

        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const top = await center(menu);
    const bottom = await center(ai);

    expect(bottom.x).toBeGreaterThan(top.x + 10);

    for (const [button, corner] of [
        [top, 'topRight'],
        [bottom, 'bottomRight']
    ] as const) {
        const handle = await center(page.locator(`[data-type="${corner}"]`).first());
        if (corner === 'topRight') {
            expect(button.y).toBeLessThan(handle.y);
        } else {
            expect(button.y).toBeGreaterThan(handle.y);
        }

        expect(button.x).toBeGreaterThan(handle.x);
        expect(Math.hypot(button.x - handle.x, button.y - handle.y)).toBeCloseTo(
            Math.hypot(20, 20),
            0
        );
    }
});

test('a person accepts only the changes they keep ticked', async ({ page }) => {
    await page.goto('/?ai=local');
    await editWithWords(page).click();
    const chat = page.getByRole('group', { name: 'Chat controls' });
    await ask(page, 'add 3 circles');
    const changes = chat.getByRole('list', { name: 'Changes' }).getByRole('checkbox');
    await expect(changes).toHaveCount(3);
    await changes.nth(1).uncheck();
    await expect(chat).toContainText('2 of 3 changes');
    await changes.nth(0).uncheck();
    await changes.nth(2).uncheck();
    await expect(chat.getByRole('button', { name: 'Accept' })).toBeDisabled();
    await changes.nth(0).check();
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(chat).toContainText('Applied 1 change.');
    await expect(shapes(page)).toHaveCount(1);
});

test('Data page scopes local AI to entities, fields and sample records', async ({ page }) => {
    await page.goto('/data?ai=local');
    const data = page.getByRole('region', { name: 'Data', exact: true });
    await data.getByRole('button', { name: 'Generate with AI' }).click();
    const chat = page.getByRole('group', { name: 'Chat controls' });

    await expect(chat).toContainText('What data should change?');
    await ask(
        page,
        'add entity "Products" with Title, Price (number), In stock (boolean) and 2 sample records'
    );
    await chat.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(data.getByLabel('Title, record 1', { exact: true })).toHaveValue('Title 1');
    await expect(data.getByLabel('Price, record 2', { exact: true })).toHaveValue('20');

    // Selecting a field narrows what the chat shares to it.
    await data
        .getByRole('button', { name: /^Price/ })
        .first()
        .click();
    await expect(chat).toContainText('Field: Price');
    await ask(page, 'list entities');
    await expect(chat).toContainText('Entities shared with Price');

    await data.getByRole('button', { name: 'Delete Price…', exact: true }).click();
    await data.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(chat).toContainText('Field: Unavailable');
    await ask(page, 'list entities');
    await expect(chat.getByRole('alert')).toContainText('The selected field is unavailable');
    await data.getByRole('button', { name: 'All fields', exact: true }).click();
    await ask(page, 'list entities');
    await expect(chat).toContainText('Entities in this document');
});
