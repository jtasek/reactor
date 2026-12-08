/** The database of documents kept signed out; each account has one of its own. */
const NAME = 'reactor';
const VERSION = 2;
const DOCUMENTS = 'documents';
const UPDATES = 'updates';
const ASSETS = 'assets';

/** An image kept for the documents that show it, named by the SHA-256 of its bytes. */
export interface Asset {
    hash: string;
    type: string;
    bytes: Uint8Array<ArrayBuffer>;
}

interface UpdateRecord {
    documentId: string;
    update: Uint8Array;
}

const request = <T>(pending: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
        pending.onsuccess = () => resolve(pending.result);
        pending.onerror = () => reject(pending.error);
    });

const completion = (transaction: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error('Transaction aborted'));
    });

/**
 * Saved documents in IndexedDB: an index of the documents, and each document's
 * Yjs updates on their own. Open copies of the editor on one device write at the
 * same time, so every change is a record of its own and none overwrites another.
 */
export class DocumentDatabase {
    private constructor(private readonly database: IDBDatabase) {
        // Let a newer build upgrade the database.
        database.onversionchange = () => database.close();
    }

    static async open(factory: IDBFactory = indexedDB, name = NAME): Promise<DocumentDatabase> {
        const opening = factory.open(name, VERSION);

        opening.onupgradeneeded = ({ oldVersion }) => {
            const database = opening.result;

            if (oldVersion < 1) {
                database.createObjectStore(DOCUMENTS, { keyPath: 'id' });
                database
                    .createObjectStore(UPDATES, { autoIncrement: true })
                    .createIndex('documentId', 'documentId');
            }

            if (oldVersion < 2) {
                database.createObjectStore(ASSETS, { keyPath: 'hash' });
            }
        };

        return new DocumentDatabase(await request(opening));
    }

    /** Ids of the saved documents. */
    async documentIds(): Promise<string[]> {
        const keys = await request(
            this.database.transaction(DOCUMENTS).objectStore(DOCUMENTS).getAllKeys()
        );

        return keys.map(String);
    }

    /** A document's saved updates, oldest first. */
    async load(documentId: string): Promise<Uint8Array[]> {
        const records = await request<UpdateRecord[]>(
            this.database
                .transaction(UPDATES)
                .objectStore(UPDATES)
                .index('documentId')
                .getAll(documentId)
        );

        return records.map(({ update }) => update);
    }

    /** Saves a new document and its starting state. */
    create(documentId: string, state: Uint8Array, replace = false): Promise<void> {
        const transaction = this.database.transaction([DOCUMENTS, UPDATES], 'readwrite');

        transaction.objectStore(DOCUMENTS).put({ id: documentId });
        const updates = transaction.objectStore(UPDATES);
        const add = () => updates.add({ documentId, update: state });
        if (replace) {
            const keys = updates.index('documentId').getAllKeys(documentId);
            keys.onsuccess = () => {
                keys.result.forEach((key) => updates.delete(key));
                add();
            };
        } else add();

        return completion(transaction);
    }

    /** Saves a change to a document, unless another copy deleted the document. */
    append(documentId: string, update: Uint8Array): Promise<void> {
        const transaction = this.database.transaction([DOCUMENTS, UPDATES], 'readwrite');
        const saved = transaction.objectStore(DOCUMENTS).getKey(documentId);

        saved.onsuccess = () => {
            if (saved.result !== undefined) {
                transaction.objectStore(UPDATES).add({ documentId, update });
            }
        };

        return completion(transaction);
    }

    /**
     * Replaces a document's updates with one that merges them. Only the updates read
     * here are replaced, so one another copy saves meanwhile is kept.
     */
    compact(documentId: string, merge: (updates: Uint8Array[]) => Uint8Array): Promise<void> {
        const transaction = this.database.transaction(UPDATES, 'readwrite');
        const updates = transaction.objectStore(UPDATES);
        const keys = updates.index('documentId').getAllKeys(documentId);
        const records = updates.index('documentId').getAll(documentId);

        records.onsuccess = () => {
            const saved: UpdateRecord[] = records.result;

            if (saved.length < 2) {
                return;
            }

            const merged = merge(saved.map(({ update }) => update));

            keys.result.forEach((key) => updates.delete(key));
            updates.add({ documentId, update: merged });
        };

        return completion(transaction);
    }

    /** Deletes a document and its updates. */
    remove(documentId: string): Promise<void> {
        const transaction = this.database.transaction([DOCUMENTS, UPDATES], 'readwrite');
        const updates = transaction.objectStore(UPDATES);
        const keys = updates.index('documentId').getAllKeys(documentId);

        transaction.objectStore(DOCUMENTS).delete(documentId);
        keys.onsuccess = () => keys.result.forEach((key) => updates.delete(key));

        return completion(transaction);
    }

    /** Keeps an image; one already kept under the hash is the same image. */
    putAsset(asset: Asset): Promise<void> {
        const transaction = this.database.transaction(ASSETS, 'readwrite');

        transaction.objectStore(ASSETS).put(asset);

        return completion(transaction);
    }

    /** The image kept under a hash, if any. */
    asset(hash: string): Promise<Asset | undefined> {
        return request<Asset | undefined>(
            this.database.transaction(ASSETS).objectStore(ASSETS).get(hash)
        );
    }

    close(): void {
        this.database.close();
    }
}

/**
 * Deletes a database. Open copies of the editor close theirs when asked, as
 * `DocumentDatabase` does, and the deletion waits until they have.
 */
export const deleteDocumentDatabase = (name: string, factory: IDBFactory = indexedDB) =>
    new Promise<void>((resolve, reject) => {
        const deleting = factory.deleteDatabase(name);

        deleting.onsuccess = () => resolve();
        deleting.onerror = () => reject(deleting.error);
    });

/** The database of this device, from the browser's IndexedDB. */
export const openDocumentDatabase = (name?: string) => DocumentDatabase.open(indexedDB, name);
