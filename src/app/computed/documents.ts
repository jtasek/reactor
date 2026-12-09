import { derived } from '../../store';
import { Application } from '../types';

export const documentsIds = derived(({ documents }: Application) => {
    return Object.keys(documents);
});
