import { expect, test } from '@playwright/test';

test.use({
    storageState: {
        cookies: [],
        origins: [
            {
                origin: 'http://127.0.0.1:4173',
                localStorage: [{ name: 'reactor:notices', value: '["first","many"]' }]
            }
        ]
    }
});

test('starts from a template, plays it and is asked to sign in to share', async ({ page }) => {
    await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: null }));
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Start a prototype' })).toBeVisible();
    // Component variants are not a first prototype's concern.
    await expect(page.getByRole('button', { name: /^Start from / })).toHaveCount(4);
    await page.getByRole('button', { name: 'Start from Forms' }).click();

    await expect(page.getByRole('heading', { name: 'Start a prototype' })).toBeHidden();
    await expect(page.getByText('Forms starter', { exact: true })).toBeVisible();
    await expect(page.locator('#status-save')).toHaveText('Saved');

    await expect(
        page
            .getByRole('navigation', { name: 'Application' })
            .getByRole('link', { name: 'Sign in to share' })
    ).toHaveAttribute('href', '/login?returnTo=/');

    await page.goto('/prototype');
    await page.getByRole('button', { name: 'Sign in to share' }).click();
    await expect(page).toHaveURL(/\/login\?returnTo=%2F$|\/login\?returnTo=\/$/);
    const documentId = await page.evaluate(
        () => JSON.parse(localStorage.getItem('reactor:open-after-sign-in') ?? '{}').documentId
    );
    expect(documentId).toEqual(expect.any(String));
});

test('a blank start is not offered templates again', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Start with a blank canvas' }).click();
    await expect(page.getByRole('heading', { name: 'Start a prototype' })).toBeHidden();

    await page.reload();
    await expect(page.locator('svg#surface')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Start a prototype' })).toBeHidden();
});

test('a drawing tool starts blank', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Start a prototype' })).toBeVisible();
    await page
        .getByRole('list', { name: 'Tools' })
        .getByRole('button', { name: 'Draws a rectangle or square', exact: true })
        .dispatchEvent('click');
    await expect(page.getByRole('heading', { name: 'Start a prototype' })).toBeHidden();
    expect(
        await page.evaluate(() => localStorage.getItem('reactor:first-run:started'))
    ).not.toBeNull();
});
