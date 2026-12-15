import { expect, test, type Page } from '@playwright/test';
import { SCHEMA_VERSION, type PersistedState } from 'src/app/services/documentStorage';
import { drawRect, handles, openEditor, pointer, shapes } from './support/editor';

/** An Explorer row, whose hide and lock buttons show on hover. */
const itemMenu = (page: Page, name: string) =>
    page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name, exact: true })
        .locator('..');

/** A saved document with one rectangle at (100, 100) inside a visible layer. */
function layeredDocument(): PersistedState {
    const metadata = {
        created: '2026-01-01T00:00:00.000Z',
        modified: '2026-01-01T00:00:00.000Z',
        createdBy: 'anonymous',
        modifiedBy: 'anonymous',
        locked: false
    };

    return {
        version: SCHEMA_VERSION,
        currentDocumentId: 'document',
        documents: {
            document: {
                ...metadata,
                id: 'document',
                author: 'anonymous',
                name: 'Layered',
                tags: [],
                tagTones: {},
                camera: { scale: 1, position: { x: 0, y: 0 } },
                grid: { width: 10, height: 10, factor: 10, visible: true },
                frames: {},
                variables: {},
                dimensions: {},
                prototypeBooleans: {},
                dataEntities: {},
                dataFields: {},
                dataRecords: {},
                dataRules: {},
                shapes: {
                    box: {
                        id: 'box',
                        name: 'Box',
                        type: 'rectangle',
                        locked: false,
                        visible: true,
                        order: 'a0',
                        layerId: 'layer',
                        rotation: 0,
                        position: { x: 100, y: 100 },
                        size: { width: 50, height: 50 }
                    }
                },
                groups: {},
                layers: {
                    layer: {
                        id: 'layer',
                        name: 'Layer',
                        order: 'a0',
                        locked: false,
                        visible: true
                    }
                },
                components: {},
                guides: {}
            }
        }
    };
}

test('hiding a layer hides its shapes on the canvas and from presses', async ({ page }) => {
    await page.addInitScript(
        (raw) => localStorage.setItem('reactor', raw),
        JSON.stringify(layeredDocument())
    );
    await openEditor(page, ['Explorer']);
    await expect(shapes(page)).toHaveCount(1);

    // Layers are hidden and shown in Manage layers, from the Explorer's filter menu.
    await page
        .getByRole('region', { name: 'Explorer' })
        .getByRole('button', { name: 'Filter', exact: true })
        .click();
    await page.getByRole('menuitem', { name: 'Manage layers…' }).click();
    const layer = page.getByRole('dialog', { name: 'Layers' });

    await layer.getByRole('button', { name: 'Hide Layer', exact: true }).click();

    await expect(shapes(page)).toHaveCount(0);

    // Dragging where the hidden shape was must neither select nor move it.
    await pointer(page, 'pointerdown', { x: 120, y: 120 });
    await pointer(page, 'pointermove', { x: 160, y: 160 });
    await pointer(page, 'pointerup', { x: 160, y: 160 });

    await layer.getByRole('button', { name: 'Show Layer', exact: true }).click();

    await expect(shapes(page)).toHaveCount(1);
    await expect(shapes(page).locator('rect[data-cy]')).toHaveAttribute('x', '100');
    await expect(handles(page)).toHaveCount(0);
});

test('a locked selected shape offers no resize or rotate handles', async ({ page }) => {
    await openEditor(page, ['Explorer']);
    await drawRect(page, { x: 100, y: 100 }, { x: 150, y: 150 });

    // Resize and rotate handles, and a rectangle's radius handles.
    await expect(handles(page)).toHaveCount(13);

    await page.getByRole('button', { name: 'rectangle-1', exact: true }).hover();
    await itemMenu(page, 'rectangle-1').getByRole('button', { name: 'Lock', exact: true }).click();

    await expect(handles(page)).toHaveCount(0);
});
