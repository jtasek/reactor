import { IDBFactory } from 'fake-indexeddb';
import { createDocument, createShape } from 'src/app/factories';
import { DocumentDatabase } from 'src/app/services/documentDatabase';
import {
    PERSISTENCE_KEY,
    SCHEMA_VERSION,
    hydrateDocument,
    serializePersistedState
} from 'src/app/services/documentStorage';
import { accountCopy } from 'src/app/services/documentSync';
import {
    deleteIncompatibleDocuments,
    importIncompatibleDocuments,
    incompatibleDocuments,
    trackLocalDocument
} from 'src/app/services/localSave';
import type { AccountUser, Accounts } from 'src/app/services/accounts';
import type { Channel } from 'src/app/services/tabSync';
import { Hub } from '../../../../tests/support/channel';
import { createTestStore } from '../../../../tests/support/store';

const rectangle = {
    type: 'rectangle' as const,
    position: { x: 0, y: 0 },
    size: { width: 20, height: 10 }
};

/** A local storage save of one document, `saved`, holding one rectangle. */
function localSave() {
    const document = createDocument({ id: 'saved', name: 'Saved drawing' });
    const shape = createShape({ ...rectangle, order: 'a0', name: 'shape' });

    document.shapes[shape.id] = shape;

    return JSON.stringify(
        serializePersistedState({ currentDocumentId: 'saved', documents: { saved: document } })
    );
}

/** The saved rectangle of `localSave()` as a star, a shape type the editor does not have. */
const stars = (save: { documents: { saved: { shapes: object } } }) =>
    Object.fromEntries(
        Object.entries(save.documents.saved.shapes).map(([key, shape]) => [
            key,
            { ...shape, type: 'star' }
        ])
    );

/** Starts a copy of the editor on a device whose IndexedDB is `indexedDB`. */
async function start(
    indexedDB: IDBFactory,
    options: {
        seed?: Record<string, string>;
        autoSave?: boolean;
        hub?: Hub;
        signedIn?: AccountUser;
    } = {}
) {
    const { hub, signedIn } = options;
    let channel: Channel | undefined;
    const test = createTestStore(options.seed, {
        autoSave: options.autoSave ?? true,
        indexedDB,
        openChannel: hub && (() => (channel = hub.open())),
        accounts: signedIn && { ...signedOut, session: async () => signedIn }
    });

    await test.store.onInitialize();

    return { ...test, channel };
}

/** A server with accounts, where no one is signed in. */
const signedOut: Accounts = {
    session: async () => null,
    signIn: async () => ({ ok: true }),
    signUp: async () => ({ ok: true }),
    sendSignInLink: async () => ({ ok: true }),
    signOut: async () => ({ ok: true })
};

const ada: AccountUser = { id: 'user-ada', name: 'Ada', email: 'ada@example.com' };

/** The database as another copy reads it, after the writes asked for so far. */
const database = (indexedDB: IDBFactory) => DocumentDatabase.open(indexedDB);

const messages = ({ store }: { store: ReturnType<typeof createTestStore>['store'] }) =>
    store.state.notifications.filter(({ type }) => type === 'error').map(({ message }) => message);

describe('document sync', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('moves the local storage save into the database once, and removes it', async () => {
        const indexedDB = new IDBFactory();
        const first = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: localSave() } });

        expect(Object.keys(first.store.state.documents)).toEqual(['saved']);
        await vi.waitFor(() => expect(first.storage.has(PERSISTENCE_KEY)).toBe(false));
        expect(first.store.state.loading).toBe(false);

        const later = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: '{unread' } });

        expect(later.store.state.documents.saved.name).toBe('Saved drawing');
        expect(Object.keys(later.store.state.currentDocument.shapes)).toHaveLength(1);
        expect(messages(later)).toEqual([]);
    });

    /** Starts on a save holding `saved` and `old`, whose shape the editor does not have. */
    const startWithOld = (indexedDB: IDBFactory) => {
        const save = JSON.parse(localSave());
        const old = createDocument({ id: 'old', name: 'Old drawing' });

        save.documents.old = { ...JSON.parse(JSON.stringify(old)), shapes: stars(save) };

        return start(indexedDB, { seed: { [PERSISTENCE_KEY]: JSON.stringify(save) } });
    };

    it('moves the documents it can read and keeps the rest for the person to decide', async () => {
        const indexedDB = new IDBFactory();
        const first = await startWithOld(indexedDB);

        expect(Object.keys(first.store.state.documents)).toEqual(['saved']);
        expect(messages(first)).toEqual([]);
        expect(incompatibleDocuments(first.effects)).toEqual([
            { key: 'old', name: 'Old drawing', reason: 'star shapes are no longer supported' }
        ]);

        const later = await start(indexedDB, { seed: Object.fromEntries(first.storage) });

        expect(Object.keys(later.store.state.documents)).toEqual(['saved']);
        expect(incompatibleDocuments(later.effects)).toHaveLength(1);
    });

    it('imports the kept documents without the shapes that cannot be read', async () => {
        const indexedDB = new IDBFactory();
        const first = await startWithOld(indexedDB);
        const { documents, leftOut } = importIncompatibleDocuments(first.effects);

        expect(documents.map(({ document: { id, shapes } }) => [id, shapes])).toEqual([
            ['old', {}]
        ]);
        expect(leftOut).toEqual({ shapes: 1, documents: 0 });
        expect(first.storage.has(PERSISTENCE_KEY)).toBe(true);
        trackLocalDocument(
            first.store.actions.addDocument,
            first.effects,
            documents[0].key,
            documents[0].document.id
        );
        first.store.actions.addDocument(hydrateDocument(documents[0].document));
        first.effects.collaboration.flush();
        await vi.waitFor(async () =>
            expect((await (await database(indexedDB)).documentIds()).sort()).toEqual([
                'old',
                'saved'
            ])
        );
    });

    it('keeps the only legacy copy when its initial database write fails', async () => {
        vi.spyOn(DocumentDatabase.prototype, 'create').mockRejectedValue(
            new Error('QuotaExceededError')
        );
        const original = localSave();
        const first = await start(new IDBFactory(), { seed: { [PERSISTENCE_KEY]: original } });
        await vi.waitFor(() => expect(first.store.state.saveStatus.kind).toBe('notSaving'));
        expect(first.storage.get(PERSISTENCE_KEY)).toBe(original);
    });

    it('does not acknowledge an unsaved recovery source when its database record is deleted', async () => {
        const indexedDB = new IDBFactory();
        const rejected: Array<(reason: Error) => void> = [];
        vi.spyOn(DocumentDatabase.prototype, 'create').mockImplementation(
            () => new Promise((_resolve, reject) => rejected.push(reject))
        );
        const removed = vi.spyOn(DocumentDatabase.prototype, 'remove');
        const original = localSave();
        const first = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: original } });
        expect(first.store.state.saveStatus.kind).toBe('saving');
        first.store.actions.removeDocument('saved');
        first.effects.collaboration.flush();
        await vi.waitFor(() => expect(removed).toHaveBeenCalledWith('saved'));
        expect(await (await database(indexedDB)).documentIds()).toEqual([]);
        expect(first.storage.get(PERSISTENCE_KEY)).toBe(original);
        rejected.forEach((reject) => reject(new Error('Storage unavailable')));
    });

    it('retries the remaining legacy documents after a partially failed migration and reload', async () => {
        const indexedDB = new IDBFactory();
        const raw = JSON.parse(localSave());
        raw.documents.other = { ...raw.documents.saved, id: 'other', name: 'Other drawing' };
        const create = DocumentDatabase.prototype.create;
        vi.spyOn(DocumentDatabase.prototype, 'create').mockImplementation(function (
            this: DocumentDatabase,
            id,
            update,
            replace
        ) {
            if (id === 'other') {
                return Promise.reject(new Error('Storage unavailable'));
            }

            return create.call(this, id, update, replace);
        });
        const first = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: JSON.stringify(raw) } });
        await vi.waitFor(() =>
            expect(Object.keys(JSON.parse(first.storage.get(PERSISTENCE_KEY)!).documents)).toEqual([
                'other'
            ])
        );
        vi.restoreAllMocks();
        const later = await start(indexedDB, { seed: Object.fromEntries(first.storage) });
        expect(Object.keys(later.store.state.documents).sort()).toEqual(['other', 'saved']);
        await vi.waitFor(() => expect(later.storage.has(PERSISTENCE_KEY)).toBe(false));
    });

    it('keeps an imported original until its replacement has been saved', async () => {
        const first = await startWithOld(new IDBFactory());
        const recovered = importIncompatibleDocuments(first.effects).documents[0];
        vi.spyOn(DocumentDatabase.prototype, 'create').mockRejectedValue(
            new Error('QuotaExceededError')
        );
        trackLocalDocument(
            first.store.actions.addDocument,
            first.effects,
            recovered.key,
            recovered.document.id
        );
        first.store.actions.addDocument(hydrateDocument(recovered.document));
        first.effects.collaboration.flush();
        await vi.waitFor(() => expect(first.store.state.saveStatus.kind).toBe('notSaving'));
        expect(incompatibleDocuments(first.effects).map(({ key }) => key)).toContain('old');
    });

    it('does not delete a document that still cannot be imported after removing bad shapes', async () => {
        const first = await startWithOld(new IDBFactory());
        const raw = JSON.parse(first.storage.get(PERSISTENCE_KEY)!);
        raw.documents.old.frames = { broken: { id: 'broken', size: 'invalid' } };
        first.storage.set(PERSISTENCE_KEY, JSON.stringify(raw));
        const recovered = importIncompatibleDocuments(first.effects);
        expect(recovered.documents).toEqual([]);
        expect(recovered.leftOut.documents).toBe(1);
        expect(first.storage.get(PERSISTENCE_KEY)).toBe(JSON.stringify(raw));
    });

    it('deletes only the requested incompatible documents while readable copies await saving', async () => {
        vi.spyOn(DocumentDatabase.prototype, 'create').mockRejectedValue(
            new Error('QuotaExceededError')
        );
        const first = await startWithOld(new IDBFactory());
        deleteIncompatibleDocuments(first.effects);
        const kept = JSON.parse(first.storage.get(PERSISTENCE_KEY)!);
        expect(Object.keys(kept.documents)).toEqual(['saved']);
    });

    it('deletes the kept documents when asked', async () => {
        const first = await startWithOld(new IDBFactory());

        deleteIncompatibleDocuments(first.effects);

        await vi.waitFor(() => expect(first.storage.has(PERSISTENCE_KEY)).toBe(false));
        expect(incompatibleDocuments(first.effects)).toEqual([]);
    });

    it('starts a new document when no saved document can be read', async () => {
        const save = JSON.parse(localSave());

        save.documents.saved.shapes = stars(save);
        const { store, effects } = await start(new IDBFactory(), {
            seed: { [PERSISTENCE_KEY]: JSON.stringify(save) }
        });

        expect(Object.keys(store.state.documents)).toHaveLength(1);
        expect(store.state.documents.saved).toBeUndefined();
        expect(messages({ store })).toEqual([]);
        expect(incompatibleDocuments(effects)).toHaveLength(1);
    });

    it('moves the readable documents when another saved entry is not a document', async () => {
        const save = JSON.parse(localSave());

        save.documents = { broken: 5, ...save.documents };
        const indexedDB = new IDBFactory();
        const first = await start(indexedDB, {
            seed: { [PERSISTENCE_KEY]: JSON.stringify(save) }
        });

        expect(Object.keys(first.store.state.documents)).toEqual(['saved']);
        expect(messages(first)).toEqual([]);
        await vi.waitFor(async () =>
            expect(await (await database(indexedDB)).documentIds()).toEqual(['saved'])
        );
        await vi.waitFor(() =>
            expect(Object.keys(JSON.parse(first.storage.get(PERSISTENCE_KEY)!).documents)).toEqual([
                'broken'
            ])
        );
    });

    it('removes a damaged save and starts a new document', async () => {
        const { store, storage } = await start(new IDBFactory(), {
            seed: { [PERSISTENCE_KEY]: '{unread' }
        });

        expect(Object.keys(store.state.documents)).toHaveLength(1);
        expect(storage.has(PERSISTENCE_KEY)).toBe(false);
        expect(messages({ store })).toEqual(['Removed saved documents (damaged).']);
    });

    it('keeps a save from a newer version and saves nothing until the page reloads', async () => {
        const indexedDB = new IDBFactory();
        const newer = JSON.stringify({ ...JSON.parse(localSave()), version: SCHEMA_VERSION + 1 });
        const { store, storage } = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: newer } });

        expect(storage.get(PERSISTENCE_KEY)).toBe(newer);
        expect(messages({ store })[0]).toMatch(/newer version/);
        expect(await (await database(indexedDB)).documentIds()).toEqual([]);
    });

    it('saves each change, so the next start loads it', async () => {
        const indexedDB = new IDBFactory();
        const { store, effects } = await start(indexedDB);

        store.actions.addShape(rectangle);
        effects.collaboration.flush();

        const next = await start(indexedDB);

        expect(Object.keys(next.store.state.currentDocument.shapes)).toHaveLength(1);
    });

    it('merges a document’s saved updates once they add up', async () => {
        const indexedDB = new IDBFactory();
        const { store, effects } = await start(indexedDB);

        for (let index = 0; index < 100; index++) {
            store.actions.addShape(rectangle);
            effects.collaboration.flush();
        }

        expect(await (await database(indexedDB)).load('test-document')).toHaveLength(1);
        expect(
            Object.keys((await start(indexedDB)).store.state.currentDocument.shapes)
        ).toHaveLength(100);
    });

    it('keeps the document shown and each camera on the device', async () => {
        const indexedDB = new IDBFactory();
        const { store, storage } = await start(indexedDB);

        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        store.actions.addDocument({ id: 'other' });
        store.actions.openDocument('other');
        store.actions.tools.panCamera({ dx: 30, dy: 40 });
        vi.advanceTimersByTime(500);
        vi.useRealTimers();

        const next = await start(indexedDB, { seed: Object.fromEntries(storage) });

        expect(next.store.state.currentDocumentId).toBe('other');
        expect(next.store.state.documents.other.camera).toEqual(store.state.documents.other.camera);
    });

    it('loads the other documents when one cannot be loaded, and keeps it as saved', async () => {
        const indexedDB = new IDBFactory();

        await start(indexedDB);
        await (await database(indexedDB)).create('broken', new Uint8Array([9, 9, 9]));

        const next = await start(indexedDB);

        expect(Object.keys(next.store.state.documents)).toEqual(['test-document']);
        expect(messages(next)).toEqual([
            'A saved document could not be loaded. It is kept as it was saved.'
        ]);
        expect(await (await database(indexedDB)).load('broken')).toEqual([
            new Uint8Array([9, 9, 9])
        ]);
    });

    it('shares the documents a copy creates and deletes with the other open copies', async () => {
        const indexedDB = new IDBFactory();
        const hub = new Hub();
        const a = await start(indexedDB, { hub });
        const b = await start(indexedDB, { hub });

        a.store.actions.addDocument({ id: 'other', name: 'Other' });
        await Promise.resolve();
        hub.deliver();
        expect(b.store.state.documents.other.name).toBe('Other');

        b.store.actions.removeDocument('other');
        await Promise.resolve();
        hub.deliver();
        expect(a.store.state.documents.other).toBeUndefined();
        expect(await (await database(indexedDB)).documentIds()).toEqual(['test-document']);
    });

    it('picks up a document it missed while frozen once shown again', async () => {
        const indexedDB = new IDBFactory();
        const hub = new Hub();
        const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });

        vi.stubGlobal('window', Object.assign(new EventTarget(), { document }));

        const a = await start(indexedDB, { hub });
        const b = await start(indexedDB, { hub });

        hub.frozen.add(b.channel!);
        a.store.actions.addDocument({ id: 'other', name: 'Other' });
        await Promise.resolve();
        hub.deliver();
        hub.frozen.clear();
        expect(b.store.state.documents.other).toBeUndefined();

        document.visibilityState = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));

        await vi.waitFor(() => expect(b.store.state.documents.other?.name).toBe('Other'));
    });

    it('saves nothing with autosave off', async () => {
        const indexedDB = new IDBFactory();
        const { store, effects, storage } = await start(indexedDB, {
            autoSave: false,
            seed: { [PERSISTENCE_KEY]: localSave() }
        });

        store.actions.addShape(rectangle);
        effects.collaboration.flush();

        expect(Object.keys(store.state.documents)).toEqual(['saved']);
        expect(await (await database(indexedDB)).documentIds()).toEqual([]);
        expect(storage.has(PERSISTENCE_KEY)).toBe(true);
    });

    it('leaves saved documents alone with autosave off, deleting included', async () => {
        const indexedDB = new IDBFactory();
        const saving = await start(indexedDB);

        saving.store.actions.addDocument({ id: 'other' });
        await Promise.resolve();

        const reading = await start(indexedDB, { autoSave: false });

        reading.store.actions.removeDocument('other');
        await Promise.resolve();

        expect(await (await database(indexedDB)).documentIds()).toEqual(['other', 'test-document']);
    });

    it('writes nothing over saved documents when they cannot be listed', async () => {
        const indexedDB = new IDBFactory();
        const first = await start(indexedDB);

        first.store.actions.addShape(rectangle);
        first.effects.collaboration.flush();
        vi.spyOn(DocumentDatabase.prototype, 'documentIds').mockRejectedValueOnce(
            new Error('Read failed')
        );

        const second = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: localSave() } });

        expect(second.store.state.documents.saved).toBeUndefined();
        expect(messages(second)).toEqual([
            'Saved documents could not be read. They are kept as saved; changes made here are not.'
        ]);
        expect(second.store.state.saveStatus).toEqual({
            kind: 'notSaving',
            reason: 'Saved documents could not be read. They are kept as saved; changes made here are not.'
        });

        second.store.actions.addShape(rectangle);
        second.effects.collaboration.flush();

        const third = await start(indexedDB);

        expect(Object.keys(third.store.state.documents)).toEqual(['test-document']);
        expect(Object.keys(third.store.state.currentDocument.shapes)).toHaveLength(1);
    });

    it('keeps a document whose save failed', async () => {
        const indexedDB = new IDBFactory();
        const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });

        vi.stubGlobal('window', Object.assign(new EventTarget(), { document }));

        const { store } = await start(indexedDB);

        vi.spyOn(DocumentDatabase.prototype, 'create').mockRejectedValueOnce(
            new DOMException('Quota exceeded', 'QuotaExceededError')
        );
        store.actions.addDocument({ id: 'drawing' });
        await vi.waitFor(() => expect(store.state.saveStatus.kind).toBe('notSaving'));

        document.visibilityState = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(store.state.documents.drawing).toBeDefined();
    });

    it('takes no other copy’s messages until its documents are loaded', async () => {
        const indexedDB = new IDBFactory();
        const hub = new Hub();
        const a = await start(indexedDB, { hub });
        const list = DocumentDatabase.prototype.documentIds;

        vi.spyOn(DocumentDatabase.prototype, 'documentIds').mockImplementationOnce(async function (
            this: DocumentDatabase
        ) {
            const documentIds = await list.call(this);

            // Another copy creates a document right after this one listed the saved ones.
            a.store.actions.addDocument({ id: 'late', name: 'Late' });
            await Promise.resolve();
            hub.deliver();

            return documentIds;
        });

        const b = await start(indexedDB, { hub });

        await vi.waitFor(() => expect(b.store.state.documents.late?.name).toBe('Late'));

        b.store.actions.addDocument({ id: 'unrelated' });
        await Promise.resolve();
        hub.deliver();

        expect(a.store.state.documents.late).toBeDefined();
        expect(await (await database(indexedDB)).documentIds()).toContain('late');
    });

    it('shares a deletion made right after starting, and its replacement', async () => {
        const indexedDB = new IDBFactory();
        const hub = new Hub();
        const a = await start(indexedDB, { hub });
        const b = await start(indexedDB, { hub });

        a.store.actions.removeDocument('test-document');
        await Promise.resolve();
        hub.deliver();

        expect(Object.keys(b.store.state.documents)).toEqual(Object.keys(a.store.state.documents));
        expect(Object.keys(a.store.state.documents)).not.toContain('test-document');
    });

    it('keeps a document another copy shared although that copy could not save it', async () => {
        const indexedDB = new IDBFactory();
        const hub = new Hub();
        const document = Object.assign(new EventTarget(), { visibilityState: 'hidden' });

        vi.stubGlobal('window', Object.assign(new EventTarget(), { document }));

        const a = await start(indexedDB, { hub });
        const b = await start(indexedDB, { hub });

        vi.spyOn(DocumentDatabase.prototype, 'create').mockRejectedValueOnce(
            new DOMException('Quota exceeded', 'QuotaExceededError')
        );
        a.store.actions.addDocument({ id: 'drawing' });
        await Promise.resolve();
        hub.deliver();
        expect(b.store.state.documents.drawing).toBeDefined();

        document.visibilityState = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise((resolve) => setTimeout(resolve, 10));

        expect(b.store.state.documents.drawing).toBeDefined();
    });

    it('keeps working, and says so, when documents cannot be saved', async () => {
        const unavailable = {
            open: () => {
                throw new Error('IndexedDB is unavailable');
            }
        } as unknown as IDBFactory;
        const { store } = await start(unavailable, { seed: { [PERSISTENCE_KEY]: localSave() } });

        expect(Object.keys(store.state.documents)).toEqual(['saved']);
        expect(messages({ store })).toEqual([
            'Documents cannot be saved in this browser. Changes made here are not kept.'
        ]);
        expect(store.state.saveStatus).toEqual({
            kind: 'notSaving',
            reason: 'Documents cannot be saved in this browser. Changes made here are not kept.'
        });
    });

    it('shows whether changes are being saved, and that they are not with autosave off', async () => {
        const { store, effects } = await start(new IDBFactory());

        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'saved' }));

        store.actions.addShape(rectangle);
        effects.collaboration.flush();

        expect(store.state.saveStatus).toEqual({ kind: 'saving' });
        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'saved' }));

        const off = await start(new IDBFactory(), { autoSave: false });

        expect(off.store.state.saveStatus).toEqual({
            kind: 'notSaving',
            reason: 'Autosave is off.'
        });
        expect(messages(off)).toEqual([]);
    });

    it('shows that changes are not saved while writing fails, and saved once they all are', async () => {
        const indexedDB = new IDBFactory();
        const { store, effects } = await start(indexedDB);

        vi.spyOn(DocumentDatabase.prototype, 'append').mockRejectedValueOnce(
            new DOMException('Quota exceeded', 'QuotaExceededError')
        );
        store.actions.addShape(rectangle);
        effects.collaboration.flush();

        await vi.waitFor(() =>
            expect(store.state.saveStatus).toEqual({
                kind: 'notSaving',
                reason: 'Changes could not be saved. Storage may be full or unavailable.'
            })
        );
        expect(messages({ store })).toEqual([
            'Changes could not be saved. Storage may be full or unavailable.'
        ]);

        store.actions.addShape(rectangle);
        effects.collaboration.flush();

        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'saved' }));
        expect(messages({ store })).toEqual([]);
        expect(
            Object.keys((await start(indexedDB)).store.state.currentDocument.shapes)
        ).toHaveLength(2);
    });

    it('shows that changes are not saved once a newer build has upgraded the database', async () => {
        const indexedDB = new IDBFactory();
        const { store, effects } = await start(indexedDB);

        // A newer build opening the database closes this copy's connection.
        await new Promise<void>((resolve, reject) => {
            const newer = indexedDB.open('reactor', 99);

            newer.onsuccess = () => {
                newer.result.close();
                resolve();
            };
            newer.onerror = () => reject(newer.error);
        });
        store.actions.addShape(rectangle);
        effects.collaboration.flush();

        await vi.waitFor(() =>
            expect(store.state.saveStatus).toEqual({
                kind: 'notSaving',
                reason: 'Changes could not be saved. Storage may be full or unavailable.'
            })
        );
    });

    it('shows saved again once a document that could not be saved is deleted', async () => {
        const { store } = await start(new IDBFactory());

        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'saved' }));
        vi.spyOn(DocumentDatabase.prototype, 'create').mockRejectedValueOnce(
            new DOMException('Quota exceeded', 'QuotaExceededError')
        );
        store.actions.addDocument({ id: 'drawing' });
        await vi.waitFor(() => expect(store.state.saveStatus.kind).toBe('notSaving'));

        store.actions.removeDocument('drawing');
        await Promise.resolve();

        expect(store.state.saveStatus).toEqual({ kind: 'saved' });
        expect(messages({ store })).toEqual([]);
    });

    it('keeps an account’s documents apart from the ones kept signed out', async () => {
        const indexedDB = new IDBFactory();
        const signedOutCopy = await start(indexedDB, { seed: { [PERSISTENCE_KEY]: localSave() } });

        signedOutCopy.store.actions.addShape(rectangle);
        signedOutCopy.effects.collaboration.flush();

        const signedIn = await start(indexedDB, {
            signedIn: ada,
            seed: { [PERSISTENCE_KEY]: localSave() }
        });

        // The local storage save belongs to this browser signed out, not to Ada.
        expect(signedIn.store.state.documents.saved).toBeUndefined();
        expect(Object.keys(signedIn.store.state.currentDocument.shapes)).toHaveLength(0);
        expect(
            await (await DocumentDatabase.open(indexedDB, 'reactor-user-ada')).documentIds()
        ).toEqual(Object.keys(signedIn.store.state.documents));

        const later = await start(indexedDB);

        expect(Object.keys(later.store.state.documents)).toEqual(['saved']);
        expect(Object.keys(later.store.state.currentDocument.shapes)).toHaveLength(2);
    });

    /** A copy whose account `session` reads, on a browser that opened `lastOwner`'s documents last. */
    function createCopy(
        session: Accounts['session'],
        lastOwner?: string,
        indexedDB = new IDBFactory()
    ) {
        const channels: Array<string | undefined> = [];
        const test = createTestStore(
            {},
            {
                autoSave: true,
                indexedDB,
                openChannel: (name) => {
                    channels.push(name);

                    return { onmessage: null, postMessage: () => {}, close: () => {} };
                },
                accounts: { ...signedOut, session },
                lastOwner
            }
        );

        return { ...test, channels };
    }

    it('shares an account’s changes only with its own open copies', async () => {
        const { store, channels } = createCopy(async () => ada);

        await store.onInitialize();

        expect(channels).toEqual(['reactor-user-ada']);
    });

    it('opens the documents opened last without waiting for the account', async () => {
        const indexedDB = new IDBFactory();
        let signIn: () => void = () => {};
        const signedIn = new Promise<void>((resolve) => (signIn = resolve));

        // Ada's documents, as this device keeps them from a start before.
        await start(indexedDB, { signedIn: ada });

        const { store, channels, effects } = createCopy(
            () => signedIn.then(() => ada),
            'user-ada',
            indexedDB
        );
        const starting = store.onInitialize();

        await vi.waitFor(() => expect(channels).toEqual(['reactor-user-ada']));
        signIn();
        await starting;

        expect(store.state.account).toMatchObject({ kind: 'signedIn', id: 'user-ada' });
        expect(effects.reloadPage).not.toHaveBeenCalled();
    });

    it('keeps the documents opened last while the account cannot be read', async () => {
        const { store, channels, effects } = createCopy(async () => {
            throw new Error('Offline');
        }, 'user-ada');

        await store.onInitialize();

        expect(channels).toEqual(['reactor-user-ada']);
        expect(store.state.account).toEqual({ kind: 'unavailable' });
        expect(effects.shareOwner).toHaveBeenCalledWith('user-ada', expect.any(Function));
        expect(effects.reloadPage).not.toHaveBeenCalled();
    });

    it('loads again when the account read is not the one whose documents opened', async () => {
        const { store, channels, effects } = createCopy(async () => ada, '');

        await store.onInitialize();

        expect(channels).toEqual([undefined]);
        expect(effects.shareOwner).toHaveBeenCalledWith('user-ada', expect.any(Function));
        expect(effects.reloadPage).toHaveBeenCalledOnce();
    });

    it('keeps no record of an account once the browser signed out of it', async () => {
        const { store, storage, effects } = createCopy(async () => ada, 'user-ada');
        const { viewKey } = accountCopy('user-ada');

        await store.onInitialize();
        store.actions.addDocument({ id: 'second' });
        store.actions.openDocument('second');
        await vi.waitFor(() => expect(storage.has(viewKey)).toBe(true));

        storage.delete(viewKey);
        effects.lastOwner.mockReturnValue('');
        store.actions.openDocument(Object.keys(store.state.documents)[0]);
        await new Promise((resolve) => setTimeout(resolve, 600));

        expect(storage.has(viewKey)).toBe(false);
    });
});

it('does not treat a document received from another account tab as locally owned before checking its permissions', async () => {
    const hub = new Hub();
    const indexedDB = new IDBFactory();
    const first = await start(indexedDB, { hub, signedIn: ada });
    const second = await start(indexedDB, { hub, signedIn: ada });
    const id = 'new-shared-document';
    first.store.actions.addDocument({ id, name: 'Shared drawing' });
    await new Promise((resolve) => setTimeout(resolve));
    hub.deliver();
    await vi.waitFor(() => expect(second.store.state.documents[id]?.name).toBe('Shared drawing'));
    expect(second.store.state.documentAccess[id]?.role).toBe('unknown');
    second.store.actions.updateDocument({ id, name: 'Must not write' });
    expect(second.store.state.documents[id].name).toBe('Shared drawing');
});
