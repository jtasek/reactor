import type { Context } from 'src/app';
import {
    PERSISTENCE_KEY,
    SCHEMA_VERSION,
    migratePersistedState,
    type PersistedState,
    type UnreadableDocument
} from './documentStorage';

const newer = (raw: unknown) =>
    typeof raw === 'object' &&
    raw !== null &&
    'version' in raw &&
    typeof raw.version === 'number' &&
    raw.version > SCHEMA_VERSION;

/**
 * Loads the local storage save into the store; returns false when it cannot be saved on.
 * What cannot be opened is left out, and the caller removes the save once it is moved.
 * `restore` is the caller's own, so documents are made by the modules the store uses.
 */
export function loadLocalData(
    { effects, state, actions }: Context,
    restore: (persisted: PersistedState) => Context['state']['documents']
): boolean {
    let raw: unknown;

    try {
        raw = effects.loadState(PERSISTENCE_KEY);
    } catch {
        raw = null;
    }

    if (raw === undefined) {
        return true;
    }

    if (newer(raw)) {
        actions.displayError(
            'Saved documents come from a newer version of the editor. Reload the page to update; until then, changes made here are not saved.'
        );

        return false;
    }

    const unreadable: UnreadableDocument[] = [];
    const persisted = migratePersistedState(raw, undefined, (document) =>
        unreadable.push(document)
    );

    if (!persisted) {
        actions.displayError(
            'Saved documents could not be opened because the save is damaged. It was removed and a new document was started.'
        );

        return true;
    }

    if (unreadable.length > 0) {
        const left = unreadable.map(
            ({ name, reason }) =>
                `“${name}” could not be opened because ${reason}, so it was removed.`
        );
        const rest = Object.keys(persisted.documents).length
            ? 'The other documents opened.'
            : 'A new document was started.';

        actions.displayError(`${left.join(' ')} ${rest}`);
    }

    state.documents = restore(persisted);
    state.currentDocumentId = persisted.currentDocumentId;

    return true;
}
