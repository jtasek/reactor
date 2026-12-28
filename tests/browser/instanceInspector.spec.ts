import { expect, test } from '@playwright/test';
import { createComponent, createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { openEditor } from './support/editor';

test('a component leads with its properties and tap action, its name clear of the handle', async ({
    page
}) => {
    const art = createShape({
        type: 'rectangle',
        name: 'Artwork',
        order: 'a0',
        position: { x: 0, y: 0 },
        size: { width: 160, height: 40 }
    });
    const component = createComponent({
        interaction: { role: 'button', props: {} },
        id: 'button',
        name: 'A button with a long name',
        sourceOnly: true,
        shapesIds: [art.id]
    });
    const instance = createShape({
        type: 'instance',
        name: 'A button with a long name',
        order: 'a1',
        componentId: component.id,
        position: { x: 500, y: 300 },
        overrides: {}
    });
    const document = createDocument({
        id: 'instance-inspector',
        shapes: { [art.id]: art, [instance.id]: instance },
        components: { [component.id]: component }
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });

    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await openEditor(page, ['Explorer', 'Inspector'], { closedExplorer: true });
    await page
        .getByRole('region', { name: 'Canvas' })
        .getByRole('button', { name: instance.name, exact: true })
        .click();

    const top = async (name: string) =>
        (await page
            .locator('[data-panel="inspector"]')
            .getByText(name, { exact: true })
            .first()
            .boundingBox())!.y;
    const order = ['Properties', 'Interactions', 'Layout', 'Appearance', 'Frame', 'Role'];
    const tops = await Promise.all(order.map(top));

    expect(tops).toEqual([...tops].sort((a, b) => a - b));

    const name = (await page.locator('[data-selection-badge]').boundingBox())!;
    const handle = (await page.locator('svg#surface [data-type="rotate"]').boundingBox())!;

    expect(name.x + name.width).toBeLessThanOrEqual(handle.x);
});
