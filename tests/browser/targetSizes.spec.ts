import { expect, test } from '@playwright/test';
import { drawRect, openEditor } from './support/editor';

test('small controls are at least 24 px to press', async ({ page }) => {
    await openEditor(page, ['Explorer', 'Inspector']);
    await drawRect(page, { x: 500, y: 300 }, { x: 560, y: 360 });
    const explorer = page.getByRole('region', { name: 'Explorer' });
    await explorer.getByRole('button', { name: /^rectangle/ }).hover();

    for (const control of [
        page.getByRole('button', { name: 'Choose Select, Move', exact: true }),
        page.getByRole('button', { name: /^Resize Inspector/ }).first(),
        explorer.getByRole('button', { name: /^Hide/ }).first(),
        explorer.getByRole('button', { name: /^Lock/ }).first()
    ]) {
        const { width, height } = (await control.boundingBox())!;

        expect(Math.min(width, height)).toBeGreaterThanOrEqual(24);
    }
});
