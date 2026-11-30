import type { Context } from 'src/app';
import {
    PERSISTENCE_KEY,
    SCHEMA_VERSION,
    isReadableShape,
    migratePersistedState,
    record,
    type PersistedState,
    type UnreadableDocument
} from './documentStorage';

type Storage = Pick<Context['effects'], 'loadState' | 'saveState' | 'removeState'>;

const newer = (raw: unknown) =>
    typeof raw === 'object' &&
    raw !== null &&
    'version' in raw &&
    typeof raw.version === 'number' &&
    raw.version > SCHEMA_VERSION;

const readSave = (storage: Storage) => {
    try {
        return storage.loadState(PERSISTENCE_KEY);
    } catch {
        return null;
    }
};

/** Only the documents of `raw` saved under `keys`. */
const keepDocuments = (raw: unknown, keys: string[]) => {
    const save = record(raw);
    const documents = record(save.documents);

    return { ...save, documents: Object.fromEntries(keys.map((key) => [key, documents[key]])) };
};

/**
 * Loads the local storage save into the store; returns false when it cannot be saved on.
 * When `saving`, the save is then removed, or keeps only the documents that cannot be
 * opened, for the person to delete or import (`IncompatibleDocuments`).
 * `restore` is the caller's own, so documents are made by the modules the store uses.
 */
export function loadLocalData(
    { effects, state, actions }: Context,
    restore: (persisted: PersistedState) => Context['state']['documents'],
    saving: boolean
): boolean {
    const raw = readSave(effects);

    if (raw === undefined) {
        return true;
    }

    if (newer(raw)) {
        actions.displayError('Saved by a newer version. Reload the page to update.');

        return false;
    }

    const unreadable: UnreadableDocument[] = [];
    const persisted = migratePersistedState(raw, undefined, (document) =>
        unreadable.push(document)
    );

    if (persisted) {
        state.documents = restore(persisted);
        state.currentDocumentId = persisted.currentDocumentId;
    } else {
        actions.displayError('Removed saved documents (damaged).');
    }

    if (saving) {
        try {
            if (persisted && unreadable.length > 0) {
                effects.saveState(
                    PERSISTENCE_KEY,
                    keepDocuments(
                        raw,
                        unreadable.map(({ key }) => key)
                    )
                );
            } else {
                effects.removeState(PERSISTENCE_KEY);
            }
        } catch {
            // Left as it was, the documents already moved are not offered again.
        }
    }

    return true;
}

/** The documents in the local storage save that cannot be opened, and why. */
export function incompatibleDocuments(storage: Storage): UnreadableDocument[] {
    const raw = readSave(storage);
    const unreadable: UnreadableDocument[] = [];

    if (raw !== undefined && !newer(raw)) {
        migratePersistedState(raw, undefined, (document) => unreadable.push(document));
    }

    return unreadable;
}

/**
 * Reads the local storage save without the shapes that cannot be read, and removes it.
 * Documents still unreadable without them are left out.
 */
export function importIncompatibleDocuments(storage: Storage) {
    const save = record(readSave(storage));
    let shapes = 0;
    let documents = 0;
    const lenient = Object.fromEntries(
        Object.entries(record(save.documents)).map(([key, value]) => {
            const document = record(value);
            const kept = Object.entries(record(document.shapes ?? {})).filter(([, shape]) =>
                isReadableShape(shape)
            );

            shapes += Object.keys(record(document.shapes ?? {})).length - kept.length;

            return [key, { ...document, shapes: Object.fromEntries(kept) }];
        })
    );
    const read = migratePersistedState({ ...save, documents: lenient }, undefined, () => {
        documents++;
    });

    storage.removeState(PERSISTENCE_KEY);

    return {
        documents: Object.values(read?.documents ?? {}),
        leftOut: { shapes, documents }
    };
}

/** Removes the documents that cannot be opened; if that fails, they are offered again. */
export function deleteIncompatibleDocuments(storage: Storage) {
    try {
        storage.removeState(PERSISTENCE_KEY);
    } catch {
        // Still saved, they are offered again on the next start.
    }
}
