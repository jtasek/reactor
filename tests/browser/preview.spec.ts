import { expect, test } from '@playwright/test';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { previewFixture } from '../support/preview';
import { openEditor } from './support/editor';
import { openPrototype } from './support/prototypeControls';
import { buildVariable, writeText } from 'src/app/variables';
import { createShape } from 'src/app/factories';

test('renders templates in native input values, placeholders and accessible labels', async ({
    page
}) => {
    const document = previewFixture();
    document.variables.person = buildVariable('person', 'Person', 'text', 'Ada')!;
    const field = document.shapes.field;
    const caption = document.shapes.caption;
    if (field.type !== 'text' || caption.type !== 'text') {
        throw new Error('Invalid preview fixture');
    }
    writeText(field, 'Hello ${Person}', document.variables);
    writeText(caption, 'Continue ${Person}', document.variables);
    document.components.input.interaction!.props = {
        label: 'label',
        value: 'label',
        placeholder: 'label'
    };
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(saved)
    );
    await openEditor(page);
    const iframe = await openPrototype(page);
    const input = iframe.getByRole('textbox', { name: 'Hello Ada', exact: true });
    await expect(input).toHaveValue('Hello Ada');
    await expect(input).toHaveAttribute('placeholder', 'Hello Ada');
    await iframe.getByRole('button', { name: 'Continue Ada', exact: true }).click();
    await expect(page.getByLabel('Page', { exact: true })).toHaveValue('details');
});

test('plays native inputs and navigation in an opaque sandbox and resets local state', async ({
    page
}) => {
    const document = previewFixture();
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(saved)
    );
    const violations: string[] = [];
    page.on('console', (message) => {
        if (message.type() === 'error' && message.text().includes('Content Security Policy')) {
            violations.push(message.text());
        }
    });
    await openEditor(page);
    const iframe = await openPrototype(page);
    await expect(iframe.getByLabel('Your name')).toBeVisible();
    await iframe.getByLabel('Your name').fill('Ada');
    const child = page.frames().find((frame) => frame.url().startsWith('http://127.0.0.1:4194'))!;
    expect(
        await child.evaluate(() => {
            try {
                return window.parent.document.title;
            } catch {
                return 'blocked';
            }
        })
    ).toBe('blocked');
    expect(
        await child.evaluate(() => {
            try {
                return localStorage.length;
            } catch {
                return 'blocked';
            }
        })
    ).toBe('blocked');
    await iframe.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByLabel('Page', { exact: true })).toHaveValue('details');
    await page.getByLabel('Page', { exact: true }).selectOption('home');
    await expect(iframe.getByLabel('Your name')).toHaveValue('Ada');
    await page.getByRole('button', { name: 'Restart prototype' }).click();
    await expect(iframe.getByLabel('Your name')).toHaveValue('');
    await page.screenshot({ path: '/tmp/reactor-preview-normal.png' });
    await page.setViewportSize({ width: 600, height: 850 });
    await expect(iframe.getByLabel('Your name')).toBeVisible();
    await page.screenshot({ path: '/tmp/reactor-preview-narrow.png' });
    expect(violations).toEqual([]);
});

test('explains unavailable hosting', async ({ page }) => {
    const document = previewFixture();
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(saved)
    );
    await page.route('**/api/preview-config', (route) => route.fulfill({ json: { origin: null } }));
    await openEditor(page);
    await openPrototype(page);
    await expect(page.getByText('Preview is not configured.', { exact: false })).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
});

test('serves only static runtime files with a restricted policy', async ({ request }) => {
    const response = await request.get('http://127.0.0.1:4194/');
    expect(response.headers()['content-security-policy']).toContain("connect-src 'none'");
    expect(response.headers()['content-security-policy']).toContain(
        'frame-ancestors http://127.0.0.1:4173'
    );
    expect(response.headers()['set-cookie']).toBeUndefined();
    expect((await request.get('http://127.0.0.1:4194/api/auth/get-session')).status()).toBe(404);
});

test('clips screens to their frame and keeps previewing a button whose screen is hidden', async ({
    page
}) => {
    const document = previewFixture();
    // Artwork sticking out above the frame must not cover the preview controls.
    document.shapes.banner = {
        ...createShape({
            type: 'rectangle',
            name: 'Banner',
            order: 'a9',
            position: { x: -50, y: -120 },
            size: { width: 500, height: 130 },
            parentFrameId: 'home',
            fill: '#ff0000'
        }),
        id: 'banner',
        selected: false
    };
    document.shapesIds.push('banner');
    document.frames.details.visible = false;
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript(
        (saved) => localStorage.setItem('reactor', saved),
        JSON.stringify(saved)
    );
    await openEditor(page);
    const iframe = await openPrototype(page);
    await expect(
        page.locator('p', { hasText: 'Continue button links to an unavailable page' })
    ).toBeVisible();
    await iframe.getByLabel('Your name').fill('Ada');
    await iframe.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByLabel('Page', { exact: true })).toHaveValue('home');
    await page.getByRole('button', { name: 'Restart prototype' }).click({ timeout: 5000 });
    await expect(iframe.getByLabel('Your name')).toHaveValue('');
});
