import type { Context } from 'src/app';
import {
    PERSISTENCE_KEY,
    SCHEMA_VERSION,
    migratePersistedState,
    restoreDocuments,
    type UnreadableDocument
} from './documentStorage';

/** Loads the local storage save into the store; returns false when it cannot be saved on. */
export function loadLocalData({ effects, state, actions }: Context): boolean {
    try {
        const raw = effects.loadState(PERSISTENCE_KEY);

        if (raw === undefined) {
            return true;
        }

        let repaired = false;
        const unreadable: UnreadableDocument[] = [];
        const persisted = migratePersistedState(
            raw,
            () => {
                repaired = true;
            },
            (document) => unreadable.push(document)
        );

        if (!persisted) {
            effects.backupState(PERSISTENCE_KEY);
            actions.displayError(
                'Saved data could not be loaded: it is damaged or was saved by a newer version. The original is preserved; autosave is disabled for this session.'
            );

            return false;
        }

        if (unreadable.length > 0) {
            const left = unreadable.map(
                ({ name, reason }) => `“${name}” could not be opened: ${reason}.`
            );
            const rest = Object.keys(persisted.documents).length
                ? 'The other documents opened'
                : 'A new document was started';

            actions.displayError(
                `${left.join(' ')} ${rest}, and the original save is kept in this browser as a backup.`
            );
        }

        if (
            unreadable.length > 0 ||
            repaired ||
            (typeof raw === 'object' &&
                raw !== null &&
                'version' in raw &&
                raw.version !== SCHEMA_VERSION)
        ) {
            effects.backupState(PERSISTENCE_KEY);
        }

        state.documents = restoreDocuments(persisted);
        state.currentDocumentId = persisted.currentDocumentId;

        return true;
    } catch {
        actions.displayError(
            'Saved data could not be read or backed up. The original is preserved; autosave is disabled for this session.'
        );

        return false;
    }
}
