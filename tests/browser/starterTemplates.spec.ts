import { expect, test } from '@playwright/test';

test('creates, reopens and plays the form starter: a record form with a rule and a new request', async ({
    page
}) => {
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Start with a template' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Use .* template$/ })).toHaveCount(5);
    await page.screenshot({ path: 'test-results/starter-picker.png' });
    await page.getByRole('button', { name: 'Use Forms template', exact: true }).click();
    await expect(page.locator('#screen-views > g')).toHaveCount(4);
    await page.reload();
    await expect(page.locator('#screen-views > g')).toHaveCount(4);
    await page.getByRole('link', { name: 'Prototype', exact: true }).click();
    const player = page.frameLocator('iframe[title="Prototype"]');
    await expect(
        player.getByRole('button', { name: 'Access to the design files', exact: true })
    ).toBeVisible();
    await player.getByRole('button', { name: 'Replace a laptop charger', exact: true }).click();
    await expect(player.getByText('Normal', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Edit record', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Edit Requests record' });
    await form.getByLabel('Priority', { exact: false }).selectOption('Urgent');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form.getByText('Urgent requests need details.', { exact: true })).toBeVisible();
    await page.screenshot({ path: 'test-results/starter-record-form.png' });
    await form.getByLabel('Details', { exact: false }).fill('The charger stopped working.');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(player.getByText('Urgent', { exact: true })).toBeVisible();
    await player.getByRole('button', { name: 'Back to requests', exact: true }).click();
    await player.getByRole('button', { name: 'New request', exact: true }).click();
    await expect(player.getByRole('textbox', { name: 'Your name', exact: true })).toHaveAttribute(
        'placeholder',
        'Ada Lovelace'
    );
    await player.getByRole('textbox', { name: 'Your name', exact: true }).fill('Ada');
    await expect(player.getByRole('textbox', { name: 'Your name', exact: true })).toHaveValue(
        'Ada'
    );
    await page.screenshot({ path: 'test-results/starter-form.png' });
    await player.getByRole('button', { name: 'Send request', exact: true }).click();
    await player.getByRole('button', { name: 'See your requests', exact: true }).click();
    await expect(player.getByRole('button', { name: 'New request', exact: true })).toBeVisible();
});

test('fits narrow screens and restores focus when dismissed', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/documents');
    const open = page.getByRole('button', { name: 'Templates', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: 'Use Settings template' })).toBeVisible();
    await expect(
        dialog.getByRole('button', { name: 'Use Settings template' })
    ).toHaveAccessibleDescription(
        'Edit a profile, review a saved state and manage connections. 3 pages · Includes an empty state'
    );
    await page.screenshot({ path: 'test-results/starter-picker-narrow.png' });
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
});

for (const journey of [
    {
        name: 'List / detail',
        steps: ['See empty state', 'Explore an example project', 'Back to projects'],
        end: 'Website redesign'
    },
    {
        name: 'Sign-in',
        steps: ['Preview email link', 'Continue demo', 'Back to sign in'],
        end: 'Preview email link'
    },
    {
        name: 'Settings',
        steps: [
            'Connected accounts',
            'Back to settings',
            'Preview saved state',
            'Back to settings'
        ],
        end: 'Connected accounts'
    }
]) {
    test(`plays the ${journey.name} starter and its empty state`, async ({ page }) => {
        await page.goto('/documents');
        expect(
            await page.evaluate(() =>
                performance
                    .getEntriesByType('resource')
                    .some((entry) => entry.name.includes('starter-templates.'))
            )
        ).toBe(false);
        await page.getByRole('button', { name: 'Templates', exact: true }).click();
        await page
            .getByRole('button', { name: `Use ${journey.name} template`, exact: true })
            .click();
        await expect(page.locator('#screen-views > g')).toHaveCount(3);
        await page.getByRole('link', { name: 'Prototype', exact: true }).click();
        const player = page.frameLocator('iframe[title="Prototype"]');

        for (const step of journey.steps) {
            await player.getByRole('button', { name: step, exact: true }).click();
        }

        await expect(player.getByRole('button', { name: journey.end, exact: true })).toBeVisible();
    });
}

test('saves a document as a template, finds it by search and starts a new document from it', async ({
    page
}) => {
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await page.getByRole('button', { name: 'Use Sign-in template', exact: true }).click();
    await expect(page.locator('#screen-views > g')).toHaveCount(3);
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Actions for Sign-in starter', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Save as template', exact: true }).click();
    await expect(page.getByText('Saved “Sign-in starter” as a template')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Documents' }).getByRole('listitem')).toHaveCount(
        2
    );
    await page.getByRole('button', { name: 'Show templates' }).click();
    const picker = page.getByRole('dialog', { name: 'Start with a template' });
    const yours = picker.getByRole('region', { name: 'Your templates' });
    await expect(yours.getByRole('button', { name: 'Use Sign-in starter template' })).toBeVisible();
    await picker.getByRole('searchbox', { name: 'Search templates' }).fill('journey');
    await expect(yours.getByRole('button', { name: /^Use .* template$/ })).toHaveCount(0);
    await expect(picker.getByRole('button', { name: 'Use Sign-in template' })).toHaveCount(1);
    await picker.getByRole('searchbox', { name: 'Search templates' }).fill('zzz');
    await expect(picker.getByText('No templates match “zzz”.')).toBeVisible();
    await picker.getByRole('searchbox', { name: 'Search templates' }).fill('sign');
    await yours.getByRole('button', { name: 'Use Sign-in starter template' }).click();
    await expect(picker).toHaveCount(0);
    await expect(page.locator('#screen-views > g')).toHaveCount(3);
    await page.reload();
    await page.goto('/documents');
    await expect(page.getByRole('list', { name: 'Documents' }).getByRole('listitem')).toHaveCount(
        3
    );
    await expect(page.getByRole('button', { name: 'Open Sign-in starter 2' })).toBeVisible();
});

test('marks templates while editing, undoes a delete in the picker and tags deleted templates', async ({
    page
}) => {
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await page.getByRole('button', { name: 'Use Sign-in template', exact: true }).click();
    await expect(page.locator('#screen-views > g')).toHaveCount(3);
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Actions for Sign-in starter', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Save as template', exact: true }).click();
    await page.getByRole('button', { name: 'Show templates' }).click();
    const picker = page.getByRole('dialog', { name: 'Start with a template' });
    const yours = picker.getByRole('region', { name: 'Your templates' });

    await picker.getByRole('button', { name: 'Delete Sign-in starter template' }).click();
    await expect(picker.getByRole('status')).toHaveText(
        'Moved “Sign-in starter” to Recently DeletedUndo'
    );
    await expect(yours).toHaveCount(0);
    await expect(picker.getByRole('button', { name: 'Undo' })).toBeFocused();
    await picker.getByRole('button', { name: 'Undo' }).click();
    await expect(picker.getByRole('status')).toBeEmpty();
    await expect(yours.getByRole('button', { name: 'Use Sign-in starter template' })).toBeVisible();

    await picker.getByRole('button', { name: 'Edit Sign-in starter template' }).click();
    await expect(page.locator('#status-message')).toHaveText('Sign-in starterTemplate');

    await page.goto('/documents');
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await picker.getByRole('button', { name: 'Delete Sign-in starter template' }).click();
    await picker.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('Moved “Sign-in starter” to Recently Deleted')).toBeVisible();
    await page.getByRole('button', { name: /^Recently Deleted/ }).click();
    const deleted = page.getByRole('list', { name: 'Documents' }).getByRole('listitem');
    await expect(deleted).toHaveCount(1);
    await expect(deleted.getByText('Template', { exact: true })).toBeVisible();
});

test('plays the shopping checkout in both directions after reload', async ({ page }) => {
    await page.goto('/documents');
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await page.getByRole('button', { name: 'Use Shopping checkout template' }).click();
    const views = page.locator('#screen-views > g');
    await expect(views).toHaveCount(4);
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await expect(views).toHaveCount(4);
    await page.getByRole('link', { name: 'Prototype', exact: true }).click();
    const player = page.frameLocator('iframe[title="Prototype"]');
    const tap = (name: string) => player.getByRole('button', { name, exact: true }).click();

    await tap('Add to cart');
    await tap('Back to product');
    await tap('Add to cart');
    const total = player.getByText('$43.00', { exact: true });
    await expect(total).toBeVisible();
    await tap('Continue to checkout');
    await expect(total).toBeVisible();
    await tap('Back to cart');
    await tap('Continue to checkout');
    await tap('Place demo order · $43.00');
    await expect(player.getByText('You’re all set.', { exact: true })).toBeVisible();
    await expect(total).toBeVisible();
    await expect(player.getByText('No payment was taken.', { exact: true })).toBeVisible();
    await tap('Back to product');
    await expect(player.getByRole('button', { name: 'Add to cart' })).toBeVisible();
});
