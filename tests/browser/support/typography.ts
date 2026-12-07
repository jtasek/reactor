import type { Page } from '@playwright/test';
import { createDocument } from 'src/app/factories';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { buildInspectorTypography } from '../../support/inspectorTypography';

/** Opens the editor on the interactive typography document, saved once per tab. */
export async function openTypography(page: Page) {
    let next = 0;
    const document = createDocument({
        id: 'typography',
        ...buildInspectorTypography(() => `typography-${next++}`)
    });
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    await page.addInitScript((raw) => {
        if (!sessionStorage.getItem('typography')) {
            sessionStorage.setItem('typography', 'saved');
            localStorage.setItem('reactor', raw);
        }
    }, JSON.stringify(saved));
    await page.goto('/');
}
