import { expect, test } from '@playwright/test';
import { createComponent, createDocument, createShape } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { openEditor } from './support/editor';

test('lists variants inside their component, in the order people count', async ({ page }) => {
    const art = (name: string) =>
        createShape({
            type: 'rectangle',
            name: `${name} art`,
            order: 'a0',
            position: { x: 0, y: 0 },
            size: { width: 40, height: 40 }
        });
    const names = ['Card 10', 'Card 2', 'Button', 'Button Wide', 'Button Quiet'];
    const shapes = names.map(art);
    const components = names.map((name, index) =>
        createComponent({
            id: name,
            name,
            sourceOnly: true,
            shapesIds: [shapes[index].id],
            ...(name === 'Button' ? { variantIds: ['Button Wide', 'Button Quiet'] } : {})
        })
    );
    const document = createDocument({
        id: 'explorer-components',
        shapes: Object.fromEntries(shapes.map((shape) => [shape.id, shape])),
        components: Object.fromEntries(components.map((component) => [component.id, component]))
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });

    await page.addInitScript((raw) => localStorage.setItem('reactor', raw), JSON.stringify(saved));
    await openEditor(page, ['Explorer'], { closedExplorer: true });
    const list = page.getByRole('region', { name: 'Components' });
    const row = (name: string) => list.getByRole('button', { name, exact: true });

    await expect(list).toContainText('2 variants');
    await expect(row('Button Wide')).toHaveCount(0);
    expect(await list.innerText()).toMatch(/Button[^]*Card 2[^]*Card 10/);
    await list.getByRole('button', { name: 'Expand Button', exact: true }).click({
        modifiers: ['Alt']
    });
    await expect(row('Button Quiet')).toBeVisible();
    // Option-click opens the variants too, all of them.
    await expect(row('Button Quiet art')).toBeVisible();
    await expect(row('Button Wide art')).toBeVisible();

    // The search stays in reach, and a match lists itself without everything inside it.
    await page.getByRole('searchbox', { name: 'Search' }).fill('button');
    await expect(row('Button')).toBeVisible();
    await expect(row('Button art')).toHaveCount(0);
});
