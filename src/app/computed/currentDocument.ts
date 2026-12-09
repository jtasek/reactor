import { derived } from '../../store';
import { Application } from '../types';

export const currentDocument = derived(({ currentDocumentId, documents }: Application) => {
    return documents[currentDocumentId];
});
