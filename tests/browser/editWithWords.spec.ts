import { operations as responsiveScreenOperations } from '../ai/cases/create-responsive-screen/case';
import csvCase from '../ai/cases/data-entity-from-csv/case';
import { createVariable } from './support/variables';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { MAX_CONTEXT_BYTES } from '../../src/ai/context';
import { drawRect, openEditor, shapes } from './support/editor';
import { showDataTab, openData } from './support/dataView';
import { buildStarterTemplate } from 'src/templates/build';
import { createDocument } from 'src/app/factories';
import { Collaboration } from 'src/app/services/collaboration';

const SIGN_IN_BUTTON = {
    op: 'addShape',
    key: 'button',
    shape: {
        type: 'rectangle',
        name: 'Sign in',
        position: { x: 300, y: 200 },
        size: { width: 120, height: 40 }
    }
};

/** Signs a person in on a server offering AI, which answers each request with `answer`. */
async function signInWithAi(page: Page, answer: (body: object) => Promise<string> | string) {
    const requests: object[] = [];

    await page.route('**/api/auth/get-session', (route) =>
        route.fulfill({
            json: { user: { id: 'user-ada', name: 'Ada', email: 'ada@example.com' } }
        })
    );
    await page.route('**/api/workspaces', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/ai', (route) => route.fulfill({ json: { available: true } }));
    await page.route('**/api/ai/documents/*/requests', async (route) => {
        const body = route.request().postDataJSON() as object;

        requests.push(body);
        await route.fulfill({ contentType: 'application/x-ndjson', body: await answer(body) });
    });
    await page.routeWebSocket(/\/sync(\?|$)/, () => {});

    return requests;
}

/** Rectangles drawn in a preview, without the outline that marks the changes. */
const ARTWORK_RECTS = 'svg rect:not([data-change-outline])';

/** Whether the preview's view shows the whole of `element`. */
async function shownWhole(preview: Locator, element: Locator) {
    const view = (await preview.getByRole('img').getAttribute('viewBox'))!.split(' ').map(Number);
    const [x, y, width, height] = await element.evaluate((item) => {
        const box = (item as SVGGraphicsElement).getBBox();

        return [box.x, box.y, box.width, box.height];
    });

    return (
        x >= view[0] &&
        y >= view[1] &&
        x + width <= view[0] + view[2] &&
        y + height <= view[1] + view[3]
    );
}

const lines = (...events: object[]) => events.map((event) => `${JSON.stringify(event)}\n`).join('');

const editWithWords = (page: Page) =>
    page.getByRole('navigation', { name: 'Application' }).getByRole('button', {
        name: 'Edit with words'
    });

test('composed screens show actual component labels and top-left text after acceptance and reload', async ({
    page
}) => {
    let sequence = 0;
    const library = buildStarterTemplate('forms', () => `source-${++sequence}`);
    const sourceIds = new Set(
        Object.values(library.components).flatMap((component) => component.shapesIds)
    );
    const document = createDocument({
        id: 'composition',
        name: 'Composition',
        components: library.components,
        shapes: Object.fromEntries(
            Object.entries(library.shapes).filter(([id]) => sourceIds.has(id))
        ),
        shapesIds: [...sourceIds],
        variables: {
            ink: { id: 'ink', name: 'Ink', type: 'color', values: { default: '#20242c' } },
            surface: {
                id: 'surface',
                name: 'Surface',
                type: 'color',
                values: { default: '#ffffff' }
            }
        }
    });
    const button = Object.values(document.components).find(
        (component) => component.interaction?.role === 'button'
    )!;
    const input = Object.values(document.components).find(
        (component) => component.interaction?.role === 'input'
    )!;
    const collaboration = new Collaboration();
    await collaboration.initialize({
        getDocument: () => document,
        applyRemoteChanges: () => {},
        addMutationListener: () => () => {}
    });
    collaboration.open(document.id);
    const update = Array.from(collaboration.state(document.id));
    collaboration.dispose();
    await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: null }));
    await page.goto('/login');
    await page.evaluate(
        async ({ update, id }) => {
            localStorage.setItem('reactor:account', 'user-ada');
            localStorage.setItem(
                'reactor:view:user-ada',
                JSON.stringify({ currentDocumentId: id })
            );
            localStorage.setItem(
                'reactor:server:user-ada',
                JSON.stringify({ unsent: [id], deleting: [] })
            );
            const opening = indexedDB.open('reactor-user-ada', 2);
            opening.onupgradeneeded = () => {
                const db = opening.result;
                db.createObjectStore('documents', { keyPath: 'id' });
                db.createObjectStore('updates', { autoIncrement: true }).createIndex(
                    'documentId',
                    'documentId'
                );
                db.createObjectStore('assets', { keyPath: 'hash' });
            };
            await new Promise<void>((resolve, reject) => {
                opening.onerror = () => reject(opening.error);
                opening.onsuccess = () => {
                    const db = opening.result;
                    const transaction = db.transaction(['documents', 'updates'], 'readwrite');
                    transaction.objectStore('documents').put({ id });
                    transaction
                        .objectStore('updates')
                        .add({ documentId: id, update: new Uint8Array(update) });
                    transaction.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    transaction.onerror = () => reject(transaction.error);
                };
            });
        },
        { update, id: document.id }
    );
    await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'composition-request', model: 'test' },
            {
                type: 'operation',
                operation: {
                    op: 'composeScreen',
                    key: 'screen',
                    name: 'Contact',
                    width: 480,
                    height: 640,
                    background: 'surface',
                    padding: 32,
                    gap: 24,
                    content: [
                        { kind: 'text', text: 'Contact us', fontSize: 28, color: 'ink' },
                        {
                            kind: 'input',
                            componentId: input.id,
                            label: 'Email',
                            placeholder: 'you@example.com'
                        },
                        {
                            kind: 'button',
                            componentId: button.id,
                            label: 'Send request',
                            placeholder: ''
                        }
                    ]
                }
            },
            { type: 'done' }
        )
    );
    await openEditor(page);
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    await chat.getByRole('textbox', { name: 'Change to make' }).fill('Create a contact screen');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('region', { name: 'Proposal' })).toContainText('Send request');
    await expect(page.locator('#screen-views > g')).toHaveCount(0);
    const visualDraft = chat.getByRole('figure', { name: 'Proposed result' });
    await expect(
        visualDraft.locator('svg').getByText('Send request', { exact: true })
    ).toBeVisible();
    await expect(
        visualDraft.locator('svg').getByText('you@example.com', { exact: true })
    ).toBeVisible();
    await chat.getByRole('button', { name: 'Accept' }).click();
    const views = page.locator('#screen-views > g');
    await expect(views.getByText('Send request', { exact: true })).toBeVisible();
    await expect(views.getByText('you@example.com', { exact: true })).toBeVisible();
    await expect(views.getByText('Contact us', { exact: true })).toHaveCSS(
        'fill',
        'rgb(32, 36, 44)'
    );
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await expect(views.getByText('Send request', { exact: true })).toBeVisible();
    await expect(views.getByText('you@example.com', { exact: true })).toBeVisible();
});

test('a change described in words is proposed, then applied once accepted, as one undo step', async ({
    page
}) => {
    const requests = await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'request-1', model: 'claude-haiku-5-5' },
            { type: 'message', text: 'I will add a sign-in button.' },
            { type: 'operation', operation: SIGN_IN_BUTTON },
            { type: 'done' }
        )
    );

    await openEditor(page);
    await editWithWords(page).click();

    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    const prompt = chat.getByRole('textbox', { name: 'Change to make' });

    await expect(prompt).toBeFocused();
    await prompt.fill('Add a sign-in button');
    await prompt.press('Enter');

    const proposal = chat.getByRole('region', { name: 'Proposal' });

    await expect(proposal).toContainText('Add rectangle “Sign in”');
    await expect(proposal).toContainText('I will add a sign-in button.');
    expect(requests).toEqual([
        expect.objectContaining({ task: 'edit', prompt: 'Add a sign-in button' })
    ]);
    await expect(shapes(page)).toHaveCount(0);

    const preview = chat.getByRole('figure', { name: 'Proposed result' });
    await expect(preview).toBeVisible();
    await expect(preview.locator(ARTWORK_RECTS)).toHaveCount(1);
    await expect(preview.locator('[data-change-outline]')).not.toHaveAttribute('visibility');
    await chat.getByRole('button', { name: 'Inspect preview' }).click();
    const expanded = page.getByRole('dialog', { name: 'Proposed result' });
    await expect(expanded.locator(ARTWORK_RECTS)).toHaveCount(1);
    // The enlarged view is measured once its dialog shows, not while it is still hidden.
    await expect.poll(() => shownWhole(expanded, expanded.locator(ARTWORK_RECTS))).toBe(true);
    await expect(expanded.locator('[data-change-outline]')).not.toHaveAttribute('visibility');
    await page.keyboard.press('Escape');
    await expect(expanded).toHaveCount(0);
    await expect(chat.getByRole('button', { name: 'Inspect preview' })).toBeFocused();

    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(preview).toHaveCount(0);
    await expect(chat).toContainText(/Applied \d+ changes?\./);
    await expect(shapes(page)).toHaveCount(1);

    await page.locator('svg#surface').click({ position: { x: 500, y: 400 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(shapes(page)).toHaveCount(0);
});

test('Data opens chat from the empty state, map and application bar and applies an entity', async ({
    page
}) => {
    await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'data-1', model: 'claude-haiku-5-5' },
            { type: 'operation', operation: csvCase.reference![0][0] },
            { type: 'done' }
        )
    );
    await openData(page);
    const data = page.getByRole('region', { name: 'Data', exact: true });
    const prompt = data.getByRole('textbox', { name: 'Change to make' });
    await data.getByRole('button', { name: 'Generate with AI' }).click();
    await expect(prompt).toBeFocused();
    await prompt.fill(csvCase.prompt);
    await prompt.press('Enter');
    await data.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(data.getByLabel('SKU, record 4', { exact: true })).toHaveValue('00042');
    await data.getByRole('button', { name: 'Edit with words' }).click();
    await expect(prompt).toHaveCount(0);
    await editWithWords(page).click();
    await expect(prompt).toBeFocused();
    await prompt.press('Escape');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(data.getByRole('button', { name: 'Generate with AI' })).toBeVisible();
});

test('pasted CSV becomes an entity with valid records once accepted, as one undo step', async ({
    page
}) => {
    const [entity] = csvCase.reference![0];
    const requests = await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'request-1', model: 'claude-haiku-5-5' },
            { type: 'operation', operation: entity },
            { type: 'done' }
        )
    );

    await openEditor(page);
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    const prompt = chat.getByRole('textbox', { name: 'Change to make' });
    await expect(prompt).toHaveAttribute('maxlength', '20000');
    await prompt.fill(csvCase.prompt);
    await prompt.press('Enter');

    await expect(chat.getByRole('region', { name: 'Proposal' })).toContainText(
        'Add entity “Products” with SKU (text), Name (text), Price (number), In stock (boolean), Category (choice), Released (text) and 20 records'
    );
    expect(requests).toEqual([expect.objectContaining({ prompt: csvCase.prompt })]);
    const records = chat.getByRole('figure', { name: 'Proposed records of Products' });
    await expect(records).toContainText('Products: 20 records');
    await expect(records.getByRole('row')).toHaveCount(6);
    await expect(records.getByRole('row').nth(4)).toHaveText(
        '00042Bar stool129.5NoChairs2024-01-08'
    );
    // Data alone changes nothing a drawing of the canvas could show.
    await expect(chat.getByRole('figure', { name: 'Proposed result' })).toHaveCount(0);

    await drawRect(page, { x: 400, y: 300 }, { x: 450, y: 350 });
    await expect(chat.getByRole('status')).toContainText('The document changed');
    await expect(records).toHaveCount(0);
    await chat.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(shapes(page)).toHaveCount(0);
    await expect(prompt).toHaveValue(csvCase.prompt);
    await prompt.press('Enter');
    await expect(records).toBeVisible();
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(chat).toContainText(/Applied \d+ changes?\./);
    // One step takes the whole entity away, and one brings it back.
    const history = page.getByRole('list', { name: 'Commands' });
    await history.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(history.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
    await history.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(history.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await openData(page);
    const panel = page.getByRole('region', { name: 'Data', exact: true });
    await panel
        .getByRole('navigation', { name: 'Entities', exact: true })
        .getByRole('button', { name: /^Products/ })
        .click();
    await showDataTab(panel, 'Records');
    await expect(panel.getByRole('textbox', { name: 'SKU, record 4', exact: true })).toHaveValue(
        '00042'
    );
    await expect(panel.getByRole('textbox', { name: 'Name, record 20', exact: true })).toHaveValue(
        'Storage bench'
    );
    await expect(panel.getByRole('region', { name: 'Data diagnostics' })).toHaveCount(0);
});

test('cancelling a proposal under way changes nothing and keeps the words', async ({ page }) => {
    const requests = await signInWithAi(page, () => new Promise<string>(() => {}));

    await openEditor(page);
    await editWithWords(page).click();

    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    const prompt = chat.getByRole('textbox', { name: 'Change to make' });

    await prompt.fill('Add a sign-in button');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat).toContainText('Waiting for AI…');

    await chat.getByRole('button', { name: 'Stop' }).click();
    await expect(prompt).toHaveValue('Add a sign-in button');
    await expect(prompt).toBeEditable();
    expect(requests).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(chat).toHaveCount(0);
    await expect(shapes(page)).toHaveCount(0);
});

test('a refused request says why and offers nothing to accept', async ({ page }) => {
    await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'request-1', model: 'claude-haiku-5-5' },
            { type: 'error', code: 'AI_LIMIT_REACHED' }
        )
    );

    await openEditor(page);
    await editWithWords(page).click();

    const chat = page.getByRole('region', { name: 'AI chat', exact: true });

    await chat.getByRole('textbox', { name: 'Change to make' }).fill('Add a button');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('alert')).toHaveText(/used up today’s AI requests/);
    await expect(chat.getByRole('button', { name: 'Accept' })).toHaveCount(0);
});

test('without AI, Edit with words is not offered', async ({ page }) => {
    await openEditor(page);
    await expect(page.getByRole('navigation', { name: 'Application' })).toBeVisible();
    await expect(editWithWords(page)).toHaveCount(0);
});

for (const width of [1280, 390]) {
    test(`sends only selected context and keeps the chat usable at ${width}px`, async ({
        page
    }, testInfo) => {
        await page.setViewportSize({ width, height: 800 });
        const requests = await signInWithAi(page, () =>
            lines(
                { type: 'start', requestId: 'request-1', model: 'example-model' },
                { type: 'operation', operation: SIGN_IN_BUTTON },
                { type: 'done' }
            )
        );

        await openEditor(page);
        await drawRect(page, { x: 100, y: 200 }, { x: 160, y: 250 });
        await drawRect(page, { x: 210, y: 300 }, { x: 270, y: 350 });
        await editWithWords(page).click();

        const chat = page.getByRole('region', { name: 'AI chat', exact: true });

        // The chip names what the request shares.
        await expect(chat).toContainText('rectangle-2');
        await chat.getByRole('textbox', { name: 'Change to make' }).fill('Add a button below this');
        await page.screenshot({ path: testInfo.outputPath('context.png') });
        await chat.getByRole('button', { name: 'Send' }).click();
        await expect(chat.getByRole('button', { name: 'Accept' })).toBeVisible();

        const { context } = requests[0] as {
            context: { shapes: Record<string, { name: string }>; selection: string[] };
        };

        expect(Object.values(context.shapes).map(({ name }) => name)).toEqual(['rectangle-2']);
        expect(context.selection).toEqual(Object.keys(context.shapes));
        await expect(shapes(page)).toHaveCount(2);
        const box = (await chat.boundingBox())!;

        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        await page.screenshot({ path: testInfo.outputPath('proposal.png') });
        await chat.getByRole('button', { name: 'Discard' }).click();
        await expect(chat.getByRole('figure', { name: 'Proposed result' })).toHaveCount(0);
        await expect(shapes(page)).toHaveCount(2);
        await expect(chat.getByRole('textbox', { name: 'Change to make' })).toHaveValue(
            'Add a button below this'
        );
    });
}

test('rejects oversized context locally and keeps the prompt available', async ({ page }) => {
    const requests = await signInWithAi(page, () => '');

    await openEditor(page, ['Variables']);
    await createVariable(page, 'Large text', 'Text');
    await page
        .getByLabel('Value of Large text', { exact: true })
        .fill('x'.repeat(MAX_CONTEXT_BYTES));
    await page.getByLabel('Value of Large text', { exact: true }).press('Enter');
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    const prompt = chat.getByRole('textbox', { name: 'Change to make' });

    await expect(chat).toContainText('Whole document');
    await prompt.fill('Add a button');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('alert')).toContainText(/select a page or some shapes/i);
    expect(requests).toEqual([]);
    await expect(prompt).toBeEditable();
    await expect(prompt).toHaveValue('Add a button');
    await expect(shapes(page)).toHaveCount(0);
});

test('an edit while AI is answering requires fresh inspection without a repair request', async ({
    page
}) => {
    const pending = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    await signInWithAi(page, () => {
        started.resolve();
        return pending.promise;
    });
    const repairs: string[] = [];
    await page.route('**/requests/*/repairs', (route) => {
        repairs.push(route.request().url());
        return route.abort();
    });
    await openEditor(page);
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    const prompt = chat.getByRole('textbox', { name: 'Change to make' });
    await prompt.fill('Add a sign-in button');
    await prompt.press('Enter');
    await started.promise;
    await drawRect(page, { x: 400, y: 300 }, { x: 450, y: 350 });
    pending.resolve(
        lines(
            { type: 'start', requestId: 'stale', model: 'example-model' },
            { type: 'operation', operation: SIGN_IN_BUTTON },
            { type: 'done' }
        )
    );
    await expect(chat.getByRole('alert')).toContainText('The document changed');
    await expect(prompt).toHaveValue('Add a sign-in button');
    await expect(chat.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    expect(repairs).toEqual([]);
});

test('chat stays beside an editable canvas and keeps its conversation when docked', async ({
    page
}) => {
    const requests = await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'request-1', model: 'example-model' },
            { type: 'operation', operation: SIGN_IN_BUTTON },
            { type: 'done' }
        )
    );

    await openEditor(page);
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    const prompt = chat.getByRole('textbox', { name: 'Change to make' });

    await prompt.fill('A draft');
    await prompt.press('ControlOrMeta+a');
    await prompt.press('Delete');
    await expect(prompt).toHaveValue('');
    await drawRect(page, { x: 400, y: 300 }, { x: 450, y: 350 });
    await expect(shapes(page)).toHaveCount(1);
    await prompt.fill('Add a sign-in button');
    await prompt.press('Enter');
    await expect(chat.getByRole('button', { name: 'Accept' })).toBeVisible();

    const visualDraft = chat.getByRole('figure', { name: 'Proposed result' });
    await expect(visualDraft.locator(ARTWORK_RECTS)).toHaveCount(2);
    // The view stays fitted to what the proposal adds, outlined.
    await expect
        .poll(() => shownWhole(visualDraft, visualDraft.locator('[data-changed] rect')))
        .toBe(true);
    await drawRect(page, { x: 500, y: 300 }, { x: 550, y: 350 });
    await expect(chat.getByRole('status')).toContainText('The document changed');
    await expect(chat.getByRole('button', { name: 'Accept' })).toBeDisabled();

    const header = chat.getByRole('button', { name: /^Move AI chat/ });

    await header.focus();
    await header.press('Shift+ArrowLeft');
    await expect(header).toBeFocused();
    await expect(chat.getByRole('log')).toContainText('Add a sign-in button');
    expect(requests).toHaveLength(1);
    // Discarding returns the words, to ask again about the document as it is now.
    await chat.getByRole('button', { name: 'Discard' }).click();
    await expect(prompt).toHaveValue('Add a sign-in button');
    await prompt.press('Enter');
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(shapes(page)).toHaveCount(3);
    await expect(chat).toContainText(/Applied \d+ changes?\./);
    await prompt.fill('Add another button');
    await prompt.press('Enter');
    await expect(chat.getByRole('button', { name: 'Accept' })).toBeVisible();
    await expect(chat.getByRole('log')).toContainText('Add a sign-in button');
    await expect(chat.getByRole('log')).toContainText('Add another button');
    await chat.getByRole('button', { name: 'New chat' }).click();
    await expect(chat.getByRole('log')).not.toContainText('Add another button');
    await expect(chat.getByRole('button', { name: 'Accept' })).toHaveCount(0);
    await expect(shapes(page)).toHaveCount(3);
    await chat.getByRole('button', { name: 'Close AI chat' }).click();
    await expect(chat).toHaveCount(0);
    await expect(editWithWords(page)).toBeFocused();
});

test('accepts AI screens and responsive views together, with correct artwork and one undo', async ({
    page
}) => {
    await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'screen-request', model: 'test-model' },
            ...responsiveScreenOperations.map((operation) => ({ type: 'operation', operation })),
            { type: 'done' }
        )
    );
    await openEditor(page);
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    await chat
        .getByRole('textbox', { name: 'Change to make' })
        .fill('Create responsive Home views');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('region', { name: 'Proposal' })).toContainText(
        'Add page size “Desktop”'
    );
    await expect(page.locator('#screen-views > g')).toHaveCount(0);
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(page.locator('#screen-views > g')).toHaveCount(2);
    const views = page.locator('#screen-views > g');
    await expect(views.filter({ hasText: 'Hello mobile' })).toHaveCount(1);
    await expect(views.filter({ hasText: 'Hello desktop' })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.locator('svg#surface').click({ position: { x: 50, y: 600 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(views).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(views).toHaveCount(2);
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await expect(page.locator('#screen-views > g')).toHaveCount(2);
});

test('a complete-screen tool produces visible artwork after acceptance, undo and reload', async ({
    page
}) => {
    await signInWithAi(page, () =>
        lines(
            { type: 'start', requestId: 'composed-screen-request', model: 'test-model' },
            {
                type: 'operation',
                operation: {
                    op: 'addScreen',
                    key: 'screen',
                    screen: {
                        name: 'Screenshot',
                        position: { x: 0, y: 0 },
                        size: { width: 480, height: 640 }
                    },
                    shapes: [
                        {
                            key: 'heading',
                            shape: {
                                type: 'text',
                                position: { x: 32, y: 64 },
                                value: 'Visible screenshot artwork',
                                fontSize: 20
                            }
                        }
                    ]
                }
            },
            { type: 'done' }
        )
    );
    await openEditor(page);
    await editWithWords(page).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    await chat.getByRole('textbox', { name: 'Change to make' }).fill('Create this screen');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('region', { name: 'Proposal' })).toContainText('Screenshot');
    const views = page.locator('#screen-views > g');
    await expect(views).toHaveCount(0);
    await chat.getByRole('button', { name: 'Accept' }).click();
    await expect(views).toHaveCount(1);
    await expect(views.getByText('Visible screenshot artwork', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('svg#surface').click({ position: { x: 50, y: 600 } });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(views).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(views).toHaveCount(1);
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await page.reload();
    await expect(
        page.locator('#screen-views > g').getByText('Visible screenshot artwork', { exact: true })
    ).toBeVisible();
});

test('a proposal whose shape is deleted on the canvas can no longer be accepted', async ({
    page
}) => {
    await signInWithAi(page, (body) => {
        const { context } = body as { context: { selection: string[] } };

        return lines(
            { type: 'start', requestId: 'rename-request', model: 'example-model' },
            {
                type: 'operation',
                operation: {
                    op: 'updateShape',
                    shape: context.selection[0],
                    changes: { name: 'Renamed' }
                }
            },
            { type: 'done' }
        );
    });
    await openEditor(page);
    await drawRect(page, { x: 400, y: 300 }, { x: 450, y: 350 });
    await editWithWords(page).click();

    const chat = page.getByRole('region', { name: 'AI chat', exact: true });

    await chat.getByRole('textbox', { name: 'Change to make' }).fill('Rename this');
    await chat.getByRole('button', { name: 'Send' }).click();
    await expect(chat.getByRole('figure', { name: 'Proposed result' })).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Accept' })).toBeEnabled();

    await page
        .getByRole('list', { name: 'Commands' })
        .getByRole('button', { name: 'Delete', exact: true })
        .click();
    await expect(shapes(page)).toHaveCount(0);
    await expect(chat.getByRole('status')).toContainText('The document changed');
    await expect(chat.getByRole('button', { name: 'Accept' })).toBeDisabled();
    await expect(chat.getByRole('button', { name: 'Discard' })).toBeEnabled();
});

test('command line opens an unsent AI draft without making a request', async ({ page }) => {
    const requests = await signInWithAi(page, () => lines({ type: 'done' }));
    await openEditor(page, ['Command Line']);
    const input = page.getByRole('combobox', { name: 'Command' });
    await input.fill('Make a welcome screen');
    await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
    const chat = page.getByRole('region', { name: 'AI chat', exact: true });
    await expect(chat.getByRole('textbox', { name: 'Change to make' })).toHaveValue(
        'Make a welcome screen'
    );
    expect(requests).toHaveLength(0);
    await expect(input).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Command Line', exact: true }).check();
    await expect(page.getByRole('button', { name: 'Repeat last command' })).toHaveCount(0);
    await expect(page.getByText('Recent commands', { exact: true })).toHaveCount(0);
    await input.fill('Another idea');
    await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
    await expect(input).toHaveValue('Another idea');
    await expect(chat.getByRole('textbox', { name: 'Change to make' })).toHaveValue(
        'Make a welcome screen'
    );
    expect(requests).toHaveLength(0);
});
