import { expect, test, type Page } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { prototypeDocument } from '../support/prototype';

async function seed(page: Page) {
    const document = prototypeDocument();
    for (const shape of Object.values(document.shapes)) {
        if (shape.type === 'instance' && shape.name !== 'Name field') {
            shape.interactions = { activate: null };
            delete shape.interaction;
        }
    }
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
}

const bar = (page: Page) => page.getByRole('region', { name: 'AI bar' });

async function ask(page: Page, words: string) {
    const prompt = bar(page).getByRole('textbox', { name: 'Change to make' });

    await prompt.fill(words);
    await prompt.press('Enter');
}

test('the AI bar on Flow proposes a link, drawn dashed until Accept', async ({ page }) => {
    await seed(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/flow?ai=local');
    await expect(page.getByText('Flow · 2 pages · 0 links')).toBeVisible();
    await expect(bar(page).getByRole('textbox', { name: 'Change to make' })).toHaveAttribute(
        'placeholder',
        'Describe a link, like “Open Details when I click Continue”'
    );
    await page.screenshot({ path: 'test-results/flow-ai-bar-resting.png' });

    await ask(page, 'open Details when I click Continue');
    const reply = bar(page).getByRole('log', { name: 'AI conversation' });
    await expect(reply).toContainText('Which “Continue”? Pick one:');
    // The answer has finished once its reply can be closed.
    await expect(reply.getByRole('button', { name: 'Close reply' })).toBeVisible();
    await page.screenshot({ path: 'test-results/flow-ai-bar-which.png' });
    await reply.getByRole('button', { name: /Continue button on Home/ }).click();
    await bar(page).getByRole('textbox', { name: 'Change to make' }).press('Enter');

    await expect(reply).toContainText('On “Home”, “Continue button” opens “Details”');
    const row = page.locator('[data-flow-control="next"]');
    await expect(row).toHaveAttribute('data-proposed', 'true');
    await expect(page.locator('[data-flow-link="next"]')).toHaveAttribute('data-proposed', 'true');
    await page.screenshot({ path: 'test-results/flow-ai-bar-proposal.png' });

    await reply.getByRole('button', { name: 'Accept' }).click();
    await expect(reply).toContainText('Applied 1 change.');
    await expect(row).not.toHaveAttribute('data-proposed');
    await expect(page.getByText('Flow · 2 pages · 1 link')).toBeVisible();

    await ask(page, 'start on Details');
    await expect(page.locator('[data-flow-screen="details"]')).toHaveAttribute(
        'data-proposed',
        'true'
    );
    // Any change to the document, such as an undo, makes the proposal stale.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByText('Flow · 2 pages · 0 links')).toBeVisible();
    await expect(page.locator('[data-flow-link="next"]')).toHaveCount(0);
    await expect(reply.getByRole('status')).toHaveText(
        'This no longer applies: The document changed after you asked for this.'
    );
    await expect(page.locator('[data-flow-screen="details"]')).not.toHaveAttribute('data-proposed');
    await expect(reply.getByRole('button', { name: 'Accept' })).toBeDisabled();
    await reply.getByRole('button', { name: 'Discard' }).click();
    await expect(reply).toContainText('Discarded. Nothing changed.');
    await bar(page).getByRole('textbox', { name: 'Change to make' }).press('Escape');
    await expect(reply).toHaveCount(0);
});

test('the AI bar is not offered on Flow without AI', async ({ page }) => {
    await seed(page);
    await page.goto('/flow');
    await expect(page.getByText('Flow · 2 pages · 0 links')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
});

test('narrow Flow marks draft actions and start pages until accepted or discarded', async ({
    page
}) => {
    await seed(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/flow?ai=local');
    const list = page.locator('[data-flow-list]');
    const reply = bar(page).getByRole('log', { name: 'AI conversation' });
    await ask(page, 'open Details when I click Continue button on Home');
    const row = list.locator('[data-flow-control="next"]');
    await expect(row).toHaveAttribute('data-proposed', 'true');
    await expect(row).toHaveAccessibleDescription(/Draft. Not applied yet/);
    await expect(row).toHaveCSS('outline-style', 'dashed');
    await reply.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(row).not.toHaveAttribute('data-proposed');
    await expect(row).not.toHaveAccessibleDescription(/Draft/);
    await ask(page, 'start on Details');
    const details = list.locator('[data-flow-screen="details"]');
    await expect(details).toHaveAttribute('data-proposed', 'true');
    await expect(details.getByText('Start · Draft', { exact: true })).toHaveCSS(
        'outline-style',
        'dashed'
    );
    await reply.getByRole('button', { name: 'Discard', exact: true }).click();
    await expect(details).not.toHaveAttribute('data-proposed');
    await expect(list.getByText('Start · Draft', { exact: true })).toHaveCount(0);
});

test('Tab finishes a link sentence from the pages on Flow', async ({ page }) => {
    await seed(page);
    await page.goto('/flow?ai=local');
    const prompt = bar(page).getByRole('textbox', { name: 'Change to make' });

    await prompt.pressSequentially('ope');
    await expect(bar(page)).toContainText('Tab to complete');
    await prompt.press('Tab');
    await expect(prompt).toHaveValue(/^open .+ when I click .+/);
});
