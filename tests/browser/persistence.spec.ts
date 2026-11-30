import { expect, test, type Page } from '@playwright/test';
import { drawRect, openEditor, shapes } from './support/editor';

/** How many changes the page's documents have saved in IndexedDB. */
const savedChanges = (page: Page) =>
    page.evaluate(
        () =>
            new Promise<number>((resolve, reject) => {
                const opening = indexedDB.open('reactor');

                opening.onerror = () => reject(opening.error);
                opening.onsuccess = () => {
                    const count = opening.result
                        .transaction('updates')
                        .objectStore('updates')
                        .count();

                    count.onsuccess = () => {
                        opening.result.close();
                        resolve(count.result);
                    };
                };
            })
    );

/** Saves a document whose content this build cannot read. */
const saveUnreadableDocument = (page: Page) =>
    page.evaluate(
        () =>
            new Promise<void>((resolve, reject) => {
                const opening = indexedDB.open('reactor');

                opening.onsuccess = () => {
                    const database = opening.result;
                    const transaction = database.transaction(['documents', 'updates'], 'readwrite');

                    transaction.objectStore('documents').put({ id: 'unreadable' });
                    transaction
                        .objectStore('updates')
                        .add({ documentId: 'unreadable', update: new Uint8Array([9, 9, 9]) });
                    transaction.oncomplete = () => {
                        database.close();
                        resolve();
                    };
                    transaction.onerror = () => reject(transaction.error);
                };
            })
    );

test('migrates a legacy text shape, renders its content, and moves it out of local storage', async ({
    page
}) => {
    const metadata = {
        created: '2026-01-01T00:00:00.000Z',
        modified: '2026-01-01T00:00:00.000Z',
        createdBy: 'anonymous',
        modifiedBy: 'anonymous',
        locked: false
    };
    const snapshot = {
        version: 1,
        currentDocumentId: 'document-1',
        documents: {
            'document-1': {
                ...metadata,
                id: 'restored-document',
                author: 'anonymous',
                name: 'Saved drawing',
                tags: [],
                camera: { scale: 1, position: { x: 0, y: 0 } },
                grid: { width: 10, height: 10, factor: 10, visible: true },
                shapes: {
                    label: {
                        ...metadata,
                        id: 'label',
                        name: 'Saved label',
                        type: 'text',
                        position: { x: 100, y: 100 },
                        visible: true,
                        value: 'Restored text',
                        fontSize: 24
                    }
                },
                groups: {},
                layers: {},
                components: {},
                links: {},
                guides: {}
            }
        }
    };
    const original = JSON.stringify(snapshot);
    const errors: string[] = [];

    page.on('pageerror', (error) => errors.push(error.message));

    await page.addInitScript((raw) => {
        if (!sessionStorage.getItem('seeded')) {
            localStorage.setItem('reactor', raw);
            sessionStorage.setItem('seeded', 'true');
        }
    }, original);
    await page.goto('/');

    await expect(page.locator('svg#surface text[data-cy="Saved label"]')).toHaveText(
        'Restored text'
    );
    await expect(page.getByRole('alert')).toHaveCount(0);

    await page.reload();

    await expect(page.locator('svg#surface text[data-cy="Saved label"]')).toHaveText(
        'Restored text'
    );

    expect(await page.evaluate(() => localStorage.getItem('reactor'))).toBeNull();
    expect(errors).toEqual([]);
});

test('asks what to do with saved documents it cannot open, and imports them without what fails', async ({
    page
}) => {
    const metadata = {
        created: '2026-01-01T00:00:00.000Z',
        modified: '2026-01-01T00:00:00.000Z',
        createdBy: 'anonymous',
        modifiedBy: 'anonymous',
        locked: false
    };
    const document = (id: string, name: string, shapes: Record<string, object>) => ({
        ...metadata,
        id,
        author: 'anonymous',
        name,
        tags: [],
        camera: { scale: 1, position: { x: 0, y: 0 } },
        grid: { width: 10, height: 10, factor: 10, visible: true },
        shapes,
        groups: {},
        layers: {},
        components: {},
        links: {},
        guides: {}
    });
    const label = {
        ...metadata,
        id: 'label',
        name: 'Saved label',
        type: 'text',
        position: { x: 100, y: 100 },
        visible: true,
        value: 'Kept text',
        fontSize: 24
    };
    const save = JSON.stringify({
        version: 1,
        currentDocumentId: 'old',
        documents: {
            old: document('old', 'Old drawing', {
                label,
                star: { ...label, id: 'star', name: 'Star', type: 'star' }
            })
        }
    });

    await page.addInitScript((raw) => {
        if (!sessionStorage.getItem('seeded')) {
            localStorage.setItem('reactor', raw);
            sessionStorage.setItem('seeded', 'true');
        }
    }, save);
    await page.goto('/');

    const dialog = page.getByRole('dialog', { name: 'Some saved documents can’t be opened' });

    await expect(dialog).toContainText('Old drawing');
    await expect(dialog).toContainText('star shapes are no longer supported');
    await dialog.getByRole('button', { name: 'Import documents' }).click();
    await expect(page.getByRole('status')).toContainText('Imported 1 document without 1 shape.');

    await page.reload();

    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('reactor'))).toBeNull();
});

test('says why damaged saved data was removed, and starts a new document', async ({ page }) => {
    await page.addInitScript(() => {
        if (!sessionStorage.getItem('seeded')) {
            localStorage.setItem('reactor', '{unreadable');
            sessionStorage.setItem('seeded', 'true');
        }
    });
    await page.goto('/');

    await expect(page.locator('svg#surface')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Removed saved documents (damaged).');
    expect(await page.evaluate(() => localStorage.getItem('reactor'))).toBeNull();

    await page.reload();

    await expect(page.locator('svg#surface')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
});

test('saves drawn shapes, so they survive a reload', async ({ page }) => {
    await openEditor(page);

    const saved = await savedChanges(page);

    await drawRect(page, { x: 100, y: 100 }, { x: 150, y: 150 });
    await expect.poll(() => savedChanges(page)).toBeGreaterThan(saved);
    await expect(page.locator('#status-save')).toHaveText('Saved');

    await page.reload();

    await expect(shapes(page)).toHaveCount(1);
});

test('a document that cannot be loaded leaves the others working', async ({ page }) => {
    await openEditor(page);

    const saved = await savedChanges(page);

    await drawRect(page, { x: 100, y: 100 }, { x: 150, y: 150 });
    await expect.poll(() => savedChanges(page)).toBeGreaterThan(saved);
    await saveUnreadableDocument(page);

    await page.reload();

    await expect(shapes(page)).toHaveCount(1);
    await expect(page.getByRole('alert')).toContainText('could not be loaded');
});

test('open tabs share their changes, and both survive a reload', async ({ page }) => {
    const otherTab = await page.context().newPage();

    await openEditor(page);
    await openEditor(otherTab);

    await drawRect(page, { x: 100, y: 100 }, { x: 150, y: 150 });
    await expect(shapes(otherTab)).toHaveCount(1);

    await drawRect(otherTab, { x: 300, y: 100 }, { x: 350, y: 150 });
    await expect(shapes(page)).toHaveCount(2);

    await page.reload();

    await expect(shapes(page)).toHaveCount(2);
});
