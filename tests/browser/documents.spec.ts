import { expect, test, type Page } from '@playwright/test';
import { createComponent, createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { drawRect, openEditor, shapes } from './support/editor';

const showDocuments = (page: Page) =>
    page
        .getByRole('navigation', { name: 'Application' })
        .getByRole('link', { name: 'Documents' })
        .dispatchEvent('click');
const rows = (page: Page) => page.getByRole('list', { name: 'Documents' }).getByRole('listitem');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Runs one action from a document's ⋯ menu. */
async function act(page: Page, document: string, action: string) {
    await button(page, `Actions for ${document}`).click();
    await page
        .getByRole('menu', { name: `Actions for ${document}` })
        .getByRole('menuitem', { name: action, exact: true })
        .click();
}

async function drawShapeAndShowDocuments(page: Page) {
    await openEditor(page);
    await drawRect(page, { x: 100, y: 100 }, { x: 150, y: 150 });
    await showDocuments(page);
}

async function openDocumentExamples(page: Page) {
    const shape = createShape({
        type: 'rectangle',
        name: 'Preview rectangle',
        position: { x: 20, y: 30 },
        size: { width: 100, height: 60 },
        order: 'a0'
    });
    const documents = [
        createDocument({
            name: 'Interface kit',
            author: 'Ada',
            createdBy: 'Lin',
            modifiedBy: 'Ada',
            modified: new Date(2026, 9, 13, 8),
            tags: ['UI kit', 'Client project'],
            shapes: { [shape.id]: shape }
        }),
        createDocument({
            name: 'Checkout flow',
            modified: new Date(2026, 9, 12, 9),
            tags: ['Prototype', ' client PROJECT ']
        }),
        createDocument({
            name: 'Mobile onboarding',
            modified: new Date(2026, 9, 3, 10),
            tags: ['Prototype', 'Mobile', 'Client project']
        }),
        createDocument({ name: 'Archive', modified: new Date(2026, 8, 3, 11) })
    ];
    const saved = serializePersistedState({
        currentDocumentId: documents[0].id,
        documents: Object.fromEntries(documents.map((document) => [document.id, document]))
    });

    await page.clock.setFixedTime(new Date(2026, 9, 13, 12));
    await page.addInitScript((raw) => {
        if (localStorage.getItem('reactor') === null) {
            localStorage.setItem('reactor', raw);
        }
    }, JSON.stringify(saved));
    await page.goto('/documents');
    await expect(rows(page)).toHaveCount(documents.length);
}

test('documents can be listed, cloned, deleted, created and opened', async ({ page }) => {
    await drawShapeAndShowDocuments(page);

    await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('Untitled');
    await expect(rows(page).first()).toContainText('Current');
    await expect(rows(page).first().locator('time')).toHaveText('Edited today');
    await expect(
        rows(page).first().getByRole('img', { name: 'Preview of Untitled' }).locator('rect')
    ).toHaveCount(1);
    await expect(button(page, 'New document').locator('svg')).toHaveCount(1);
    await expect(button(page, 'Actions for Untitled')).toHaveAttribute('aria-haspopup', 'menu');
    expect((await button(page, 'Actions for Untitled').boundingBox())!.width).toBe(32);

    await act(page, 'Untitled', 'Duplicate');
    await expect(rows(page)).toHaveCount(2);
    // The newest edit comes first.
    await expect(rows(page).first()).toContainText('Untitled copy');

    // Deleting moves a document to Recently Deleted, at once and undoably.
    await act(page, 'Untitled copy', 'Delete');
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByRole('status').filter({ hasText: 'Moved' })).toHaveText(
        'Moved “Untitled copy” to Recently DeletedUndo'
    );
    await expect(button(page, 'Undo')).toBeFocused();
    await button(page, 'Undo').click();
    await expect(rows(page)).toHaveCount(2);

    await act(page, 'Untitled copy', 'Delete');
    await expect(rows(page)).toHaveCount(1);
    await button(page, 'Recently Deleted (1)').click();
    await expect(page.getByRole('heading', { name: 'Recently Deleted' })).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('30 days left');
    await expect(button(page, 'Open Untitled copy')).toHaveCount(0);

    await act(page, 'Untitled copy', 'Delete now…');
    const confirmation = page.getByRole('dialog', { name: 'Delete “Untitled copy” now?' });
    await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmation).not.toBeVisible();
    await expect(rows(page)).toHaveCount(1);

    await act(page, 'Untitled copy', 'Delete now…');
    await confirmation.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Recently Deleted is empty' })).toBeVisible();
    await button(page, 'Back to Documents').click();
    await expect(rows(page)).toHaveCount(1);
    await expect(button(page, 'Recently Deleted')).toHaveCount(0);

    await button(page, 'New document').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(shapes(page)).toHaveCount(0);

    await showDocuments(page);
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText('Untitled 2');
    await expect(rows(page).first()).toContainText('Current');
    await expect(rows(page).first()).toContainText('Empty canvas');

    await expect(button(page, 'Open Untitled')).toHaveText('Untitled');
    await button(page, 'Open Untitled').click();
    await expect(page).toHaveURL(/\/$/);
    await expect(shapes(page)).toHaveCount(1);
});

test('a click on the preview or a double click on the card opens it, not on its controls', async ({
    page
}) => {
    await openDocumentExamples(page);

    const authors = rows(page).first().getByRole('img', { name: 'Ada, Lin', exact: true });
    await expect(authors).toBeVisible();
    await expect(authors.locator('svg')).toHaveCount(2);

    await button(page, 'Actions for Interface kit').dblclick();
    await expect(page).toHaveURL(/\/documents$/);
    await page.keyboard.press('Escape');
    await act(page, 'Interface kit', 'Rename');
    const name = page.getByRole('textbox', { name: 'Name for Interface kit' });
    await name.dblclick();
    await expect(page).toHaveURL(/\/documents$/);
    await name.press('Escape');

    await act(page, 'Interface kit', 'Tags…');
    const tags = page.getByRole('dialog', { name: 'Edit tags' });
    await tags.getByRole('heading', { name: 'Edit tags' }).dblclick();
    await expect(page).toHaveURL(/\/documents$/);
    await page.keyboard.press('Escape');

    // A click on the preview opens the document.
    await page.getByRole('img', { name: 'Preview of Interface kit' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(shapes(page)).toHaveCount(1);

    await showDocuments(page);
    await button(page, 'List view').click();
    await rows(page)
        .filter({ has: button(page, 'Open Checkout flow') })
        .locator('time')
        .dblclick();
    await expect(page).toHaveURL(/\/$/);
    await expect(shapes(page)).toHaveCount(0);
});

test('a document can be renamed from its menu', async ({ page }) => {
    await drawShapeAndShowDocuments(page);

    await act(page, 'Untitled', 'Rename');
    const name = page.getByRole('textbox', { name: 'Name for Untitled' });
    await expect(name).toBeFocused();
    await name.fill('Storyboard');
    await name.press('Enter');
    await expect(rows(page).first()).toContainText('Storyboard');
    await expect(button(page, 'Actions for Storyboard')).toBeFocused();

    await act(page, 'Storyboard', 'Rename');
    await page.getByRole('textbox', { name: 'Name for Storyboard' }).fill('Discarded name');
    await page.getByRole('textbox', { name: 'Name for Storyboard' }).press('Escape');
    await expect(rows(page).first()).toContainText('Storyboard');
    await expect(rows(page).first()).not.toContainText('Discarded name');
    await expect(button(page, 'Actions for Storyboard')).toBeFocused();
});

test('a document thumbnail includes instance text overrides after loading', async ({ page }) => {
    const label = createShape({
        type: 'text',
        name: 'Label',
        order: 'a0',
        position: { x: 100, y: 100 },
        value: 'I',
        fontSize: 24
    });
    const propId = 'label-text';
    const component = createComponent({
        shapesIds: [label.id],
        props: [{ id: propId, label: 'Text', shapeId: label.id, key: 'text' }]
    });
    const longerText = 'W'.repeat(60);
    const instance = createShape({
        type: 'instance',
        name: 'Long label',
        order: 'a1',
        componentId: component.id,
        position: { x: 300, y: 300 },
        overrides: { [propId]: longerText }
    });
    const document = createDocument({
        shapes: { [label.id]: label, [instance.id]: instance },
        components: { [component.id]: component }
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await page.goto('/documents');

    const preview = page.getByRole('img', { name: `Preview of ${document.name}` });
    await expect(preview.locator('text').last()).toHaveText(longerText);
    await expect
        .poll(() =>
            preview.evaluate((svg: SVGSVGElement) => {
                const content = svg.querySelector('g')!.getBBox();
                const frame = svg.viewBox.baseVal;

                return (
                    frame.x <= content.x &&
                    frame.y <= content.y &&
                    frame.x + frame.width >= content.x + content.width &&
                    frame.y + frame.height >= content.y + content.height
                );
            })
        )
        .toBe(true);
});

test('shortcuts do not change the shapes of a document that is not shown', async ({ page }) => {
    await drawShapeAndShowDocuments(page);
    await expect(rows(page)).toHaveCount(1);

    await page.keyboard.press('Delete');
    await button(page, 'Open Untitled').click();

    await expect(shapes(page)).toHaveCount(1);
});

test('documents created or deleted in one tab are in the others', async ({ page }) => {
    const otherTab = await page.context().newPage();

    await openEditor(page);
    await openEditor(otherTab);
    await showDocuments(page);
    await showDocuments(otherTab);
    await expect(rows(otherTab)).toHaveCount(1);

    await act(page, 'Untitled', 'Duplicate');
    await expect(rows(otherTab)).toHaveCount(2);
    await expect(rows(otherTab).first()).toContainText('Untitled copy');

    await act(page, 'Untitled copy', 'Delete');
    await expect(rows(otherTab)).toHaveCount(1);
    await expect(button(otherTab, 'Recently Deleted (1)')).toBeVisible();

    await button(page, 'Undo').click();
    await expect(rows(otherTab)).toHaveCount(2);
});

test('document cards show the preview, then the title and date, and switch to a list', async ({
    page
}) => {
    await openDocumentExamples(page);

    // Newest edits first.
    await expect(rows(page).getByRole('button', { name: /^Open / })).toHaveText([
        'Interface kit',
        'Checkout flow',
        'Mobile onboarding',
        'Archive'
    ]);

    const card = rows(page).filter({ has: button(page, 'Open Interface kit') });
    const preview = card.getByRole('img', { name: 'Preview of Interface kit' });
    const name = card.getByRole('button', { name: 'Open Interface kit', exact: true });
    await expect(button(page, 'Actions for Interface kit')).toHaveCSS('opacity', '1');

    const cardPreview = await preview.boundingBox();
    const title = await name.boundingBox();
    const date = await card.locator('time').boundingBox();

    await expect(card.locator('time')).toHaveText('Edited today');
    expect(cardPreview!.y + cardPreview!.height).toBeLessThanOrEqual(title!.y);
    expect(title!.y + title!.height).toBeLessThanOrEqual(date!.y);

    await button(page, 'List view').click();
    await expect(button(page, 'List view')).toHaveAttribute('aria-pressed', 'true');
    const listPreview = await preview.boundingBox();
    const listTitle = await name.boundingBox();

    expect(listPreview!.height).toBeLessThan(cardPreview!.height);
    expect(listPreview!.x + listPreview!.width).toBeLessThan(listTitle!.x);
    // The list marks the current document and keeps an empty preview's text out of its tile.
    await expect(card.getByText('Current', { exact: true })).toBeVisible();
    await expect(
        rows(page)
            .filter({ has: button(page, 'Open Archive') })
            .getByText('Empty canvas')
    ).toBeHidden();

    await button(page, 'Card view').click();
    await expect(button(page, 'Card view')).toHaveAttribute('aria-pressed', 'true');
    expect((await preview.boundingBox())!.height).toBeGreaterThan(listPreview!.height);
});

test('documents sort by name and the bar leads back to the open document', async ({ page }) => {
    await openDocumentExamples(page);

    const sort = page.getByRole('button', { name: 'Sort by: Last edited' });
    await sort.click();
    await page.getByRole('menuitemradio', { name: 'Name', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sort by: Name' })).toBeFocused();
    await expect(rows(page).getByRole('button', { name: /^Open / })).toHaveText([
        'Archive',
        'Checkout flow',
        'Interface kit',
        'Mobile onboarding'
    ]);

    await page.getByRole('link', { name: 'Canvas, back to Interface kit', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
});

test('the documents page keeps its layout after a reload', async ({ page }) => {
    await openDocumentExamples(page);

    await button(page, 'List view').click();
    await page.reload();
    await expect(rows(page)).toHaveCount(4);
    await expect(button(page, 'List view')).toHaveAttribute('aria-pressed', 'true');
});

test('search finds names and tags, and a tag on a card filters by it', async ({ page }) => {
    await openDocumentExamples(page);

    const search = page.getByRole('searchbox', { name: 'Search documents' });

    await search.fill(' CHECKOUT ');
    await expect(rows(page)).toHaveCount(1);
    await expect(button(page, 'Open Checkout flow')).toBeVisible();
    await search.fill('mobile');
    await expect(rows(page)).toHaveCount(1);
    await expect(button(page, 'Open Mobile onboarding')).toBeVisible();
    await search.fill('client');
    await expect(rows(page)).toHaveCount(3);
    await search.fill('nothing like this');
    await expect(page.getByRole('heading', { name: 'No documents found' })).toBeVisible();
    await button(page, 'Clear filters').first().click();
    await expect(rows(page)).toHaveCount(4);

    await rows(page)
        .filter({ has: button(page, 'Open Interface kit') })
        .getByRole('button', { name: 'UI kit', exact: true })
        .click();
    await expect(rows(page)).toHaveCount(1);
    await button(page, 'Remove UI kit filter').click();
    await expect(rows(page)).toHaveCount(4);
});

test('new tags persist and +N expands all document tags inline', async ({ page }) => {
    await openDocumentExamples(page);

    const card = rows(page).filter({ has: button(page, 'Open Interface kit') });

    await act(page, 'Interface kit', 'Tags…');
    const picker = page.getByRole('dialog', { name: 'Edit tags' });

    await picker.getByRole('searchbox', { name: 'Search tags' }).fill('Design review');
    await picker.getByRole('button', { name: 'Create “Design review”' }).click();
    await expect(picker.getByRole('checkbox', { name: 'Design review' })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(card.getByRole('button', { name: 'Design review', exact: true })).toHaveCount(0);
    await card.getByRole('button', { name: '+1', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Less', exact: true })).toHaveAttribute(
        'aria-expanded',
        'true'
    );
    for (const tag of ['UI kit', 'Client project', 'Design review']) {
        await expect(card.getByRole('button', { name: tag, exact: true })).toBeVisible();
    }

    await button(page, 'Open Interface kit').click();
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await showDocuments(page);
    await page.reload();
    await expect(card.getByRole('button', { name: '+1', exact: true })).toBeVisible();
    await card.getByRole('button', { name: '+1', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Design review', exact: true })).toBeVisible();
});

test('tag edits apply at once, keep the focus where it was and stay as the picker closes', async ({
    page
}) => {
    await openDocumentExamples(page);

    const card = rows(page).filter({ has: button(page, 'Open Interface kit') });

    await act(page, 'Interface kit', 'Tags…');
    const picker = page.getByRole('dialog', { name: 'Edit tags' });
    const uiKit = picker.getByRole('checkbox', { name: 'UI kit', exact: true });

    await uiKit.uncheck();
    await expect(card.getByRole('button', { name: 'UI kit', exact: true })).toHaveCount(0);
    // The card renders again with its new tags; the focus stays on the tag.
    await expect(uiKit).toBeFocused();
    // Taken off its only document, the tag stays listed to be put back.
    await expect(uiKit).not.toBeChecked();

    await picker.getByRole('searchbox', { name: 'Search tags' }).fill('Fresh tag');
    await picker.getByRole('button', { name: 'Create “Fresh tag”' }).click();
    await expect(card.getByRole('button', { name: 'Fresh tag', exact: true })).toBeVisible();

    await page.getByRole('heading', { name: 'Documents' }).click();
    await expect(picker).not.toBeVisible();
    await expect(card.getByRole('button', { name: 'Fresh tag', exact: true })).toBeVisible();

    // Focus leaving the picker closes it.
    await act(page, 'Interface kit', 'Tags…');
    await picker.getByRole('searchbox', { name: 'Search tags' }).focus();
    await page.keyboard.press('Shift+Tab');
    await expect(picker).not.toBeVisible();
});

test('the search shows its focus ring and the sort menu matches its button', async ({ page }) => {
    await openDocumentExamples(page);
    const search = page.getByRole('searchbox', { name: 'Search documents' });
    await search.focus();
    await expect(search).toHaveCSS('outline-style', 'none');
    await expect(search.locator('..')).toHaveCSS('outline-style', 'solid');
    const sort = page.getByRole('button', { name: /^Sort by/ });
    await sort.click();
    const label = page
        .getByRole('menu', { name: 'Sort by' })
        .getByRole('menuitemradio')
        .first()
        .locator('span')
        .first();
    await expect(label).toHaveCSS(
        'font-family',
        await sort.evaluate((element) => getComputedStyle(element).fontFamily)
    );
    await page.keyboard.press('Escape');
    await expect(sort).toHaveAccessibleName('Sort by: Last edited');
});

test('a tag keeps the color picked for it on every document and after reloading', async ({
    page
}) => {
    await openDocumentExamples(page);

    const card = rows(page).filter({ has: button(page, 'Open Interface kit') });
    const clientTags = page
        .getByRole('list', { name: 'Documents' })
        .getByRole('button', { name: /^client project$/i });

    // Mobile onboarding shows its third tag, Client project, behind +1.
    await expect(clientTags).toHaveCount(2);
    await act(page, 'Interface kit', 'Tags…');
    const picker = page.getByRole('dialog', { name: 'Edit tags' });
    const color = picker.getByRole('button', { name: 'Color of Client project' });

    await color.click();
    await picker
        .getByRole('radiogroup', { name: 'Colors for Client project' })
        .getByRole('radio', { name: 'Lilac' })
        .click();
    await expect(color).toBeFocused();
    await expect(color).toHaveAttribute('data-tone', 'purple');
    for (const tag of await clientTags.all()) {
        await expect(tag).toHaveAttribute('data-tone', 'purple');
    }
    // Picking a color is not an edit: the documents keep their order and dates.
    await expect(card.locator('time')).toHaveText('Edited today');
    await page.keyboard.press('Escape');

    await button(page, 'Open Interface kit').click();
    await expect(page.locator('#status-save')).toHaveText('Saved');
    await showDocuments(page);
    await page.reload();
    await expect(clientTags).toHaveCount(2);
    for (const tag of await clientTags.all()) {
        await expect(tag).toHaveAttribute('data-tone', 'purple');
    }
});
