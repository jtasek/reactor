import type { Context } from 'src/app';
import {
    PERSISTENCE_KEY,
    SCHEMA_VERSION,
    isReadableShape,
    migratePersistedState,
    orUndefined,
    record,
    type PersistedState,
    type UnreadableDocument
} from './documentStorage';

type Storage = Pick<Context['effects'], 'loadState' | 'saveState' | 'removeState'>;

type Owner = Context['actions']['addDocument'];
const pending = new WeakMap<
    Owner,
    Map<string, { storage: Storage; key: string; original: unknown }>
>();

/** Retire a source document only after this copy has saved its replacement. */
export function trackLocalDocument(owner: Owner, storage: Storage, key: string, savedId: string) {
    const save = record(storage.loadState(PERSISTENCE_KEY));
    const original = record(save.documents)[key];
    const documents = pending.get(owner) ?? new Map();
    documents.set(savedId, { storage, key, original });
    pending.set(owner, documents);
}

/** A successful whole-document database write acknowledges an explicitly loaded/imported copy. */
export function savedLocalDocument(owner: Owner, id: string) {
    const documents = pending.get(owner);
    const source = documents?.get(id);
    if (!source) {
        return;
    }
    try {
        const raw = record(source.storage.loadState(PERSISTENCE_KEY));
        if (newer(raw)) {
            return;
        }
        const entries = record(raw.documents);
        if (JSON.stringify(entries[source.key]) !== JSON.stringify(source.original)) {
            return;
        }
        const kept = Object.keys(entries).filter((key) => key !== source.key);
        if (kept.length > 0) {
            source.storage.saveState(PERSISTENCE_KEY, keepDocuments(raw, kept));
        } else {
            source.storage.removeState(PERSISTENCE_KEY);
        }
        documents?.delete(id);
    } catch {
        // Keep the original and retry after a later successful save.
    }
}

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
 * When `saving`, readable documents are retired only after their database writes commit.
 * Other originals remain available to delete or import (`IncompatibleDocuments`).
 * `restore` is the caller's own, so documents are made by the modules the store uses.
 */
export function loadLocalData(
    { effects, state, actions }: Context,
    restore: (persisted: PersistedState) => Context['state']['documents'],
    saving: boolean,
    owner: Owner,
    known: readonly string[] = []
): boolean {
    const source = (() => {
        try {
            return { value: effects.loadState(PERSISTENCE_KEY) };
        } catch (error) {
            if (error instanceof SyntaxError) {
                return { value: null };
            }

            return undefined;
        }
    })();
    if (!source && known.length > 0) {
        return true;
    }
    if (!source) {
        actions.displayError('Saved data could not be read. The original is kept.');

        return false;
    }

    const raw = source.value;
    if (raw === undefined) {
        return true;
    }

    if (known.length > 0 && newer(raw)) {
        return true;
    }
    if (newer(raw)) {
        actions.displayError('Saved by a newer version. Reload the page to update.');

        return false;
    }

    const persisted = migratePersistedState(raw);
    if (!persisted && known.length > 0) {
        return true;
    }

    if (persisted) {
        const restored = restore(persisted);
        if (known.length === 0) {
            state.documents = restored;
            state.currentDocumentId = persisted.currentDocumentId;
        } else {
            // Documents already in the database stay as saved there.
            for (const [id, document] of Object.entries(restored)) {
                if (!known.includes(id) && !Object.hasOwn(state.documents, id)) {
                    state.documents[id] = document;
                }
            }
        }
    } else {
        actions.displayError('Removed saved documents (damaged).');
    }

    if (persisted) {
        for (const [key, document] of Object.entries(record(record(raw).documents))) {
            const id = orUndefined(() => record(document).id);
            if (typeof id === 'string' && persisted.documents[id] && !known.includes(id)) {
                trackLocalDocument(owner, effects, key, id);
            }
        }
    }
    if (saving && !persisted) {
        effects.removeState(PERSISTENCE_KEY);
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
 * Prepares copies without unreadable shapes. Failed documents and the source save stay
 * intact until a replacement is acknowledged or the person explicitly deletes it.
 */
export function importIncompatibleDocuments(
    storage: Storage,
    keys = incompatibleDocuments(storage).map((document) => document.key)
) {
    const save = record(readSave(storage));
    const leftOut = { shapes: 0, documents: 0 };
    const documents = Object.entries(record(save.documents))
        .filter(([key]) => keys.includes(key))
        .flatMap(([key, value]) => {
            try {
                const document = record(value);
                const shapes = record(document.shapes ?? {});
                const kept = Object.entries(shapes).filter(([, shape]) => isReadableShape(shape));
                const read = migratePersistedState({
                    ...save,
                    documents: { [key]: { ...document, shapes: Object.fromEntries(kept) } }
                });
                const recovered = Object.values(read?.documents ?? {})[0];
                if (!recovered) {
                    leftOut.documents++;

                    return [];
                }
                leftOut.shapes += Object.keys(shapes).length - kept.length;

                return [{ key, document: recovered }];
            } catch {
                leftOut.documents++;

                return [];
            }
        });

    return { documents, leftOut };
}

/** Removes the documents that cannot be opened; if that fails, they are offered again. */
export function deleteIncompatibleDocuments(
    storage: Storage,
    keys = incompatibleDocuments(storage).map((document) => document.key)
) {
    const raw = record(storage.loadState(PERSISTENCE_KEY));
    const kept = Object.keys(record(raw.documents)).filter((key) => !keys.includes(key));
    if (kept.length > 0) {
        storage.saveState(PERSISTENCE_KEY, keepDocuments(raw, kept));

        return;
    }
    storage.removeState(PERSISTENCE_KEY);
}
