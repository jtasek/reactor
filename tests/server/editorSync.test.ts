import { IDBFactory } from 'fake-indexeddb';
import WebSocket from 'ws';
import type { AccountUser, Accounts } from 'src/app/services/accounts';
import type { Api } from 'src/app/services/api';
import type { AssetServer } from 'src/app/services/assetSync';
import { DocumentDatabase } from 'src/app/services/documentDatabase';
import { isReadOnly } from 'src/app/documentAccess';
import { termsAsked } from 'src/app/termsCheck';
import { LEGAL_VERSION } from 'src/shared/legal';
import { sql } from 'kysely';
import { SCHEMA_VERSION } from 'src/shared/schemaVersion';
import {
    DEFAULT_DOCUMENT_SIZE,
    type DocumentSizeConfiguration
} from 'src/app/services/documentSize';
import { presence, type Peer } from 'src/app/services/presence';
import { createTestStore } from '../support/store';
import { ORIGIN, serve, type DocumentSummary } from './support';

type Served = Awaited<ReturnType<typeof serve>>;

const rectangle = {
    type: 'rectangle' as const,
    position: { x: 10, y: 20 },
    size: { width: 30, height: 40 }
};

const ada = { id: 'user-ada', name: 'Ada', email: 'ada@example.com' };

/** Accounts on a server where `user` is signed in. */
const signedInAs = (user: AccountUser): Accounts => ({
    session: async () => user,
    signIn: async () => ({ ok: true }),
    signUp: async () => ({ ok: true }),
    sendSignInLink: async () => ({ ok: true }),
    signOut: async () => ({ ok: true })
});

/**
 * The API as a browser holding `cookie` calls it; `online` says whether the server
 * can be reached, and document lists wait for `listing`.
 */
function apiFor(
    { call }: Served,
    cookie: string,
    online = () => true,
    listing = () => Promise.resolve()
): Api {
    const send = async (method: string, path: string, body?: object) => {
        if (!online()) {
            throw new Error('The server cannot be reached');
        }

        return call(method, path, { cookie, body });
    };
    const read = async <T>(path: string) => {
        const response = await send('GET', path);

        if (!response.ok) {
            throw new Error(`GET ${path} failed: ${response.status}`);
        }

        return (await response.json()) as T;
    };

    return {
        workspaces: () => read('/workspaces'),
        documents: async (workspaceId) => {
            await listing();

            return read(`/workspaces/${workspaceId}/documents`);
        },
        createDocument: async (workspaceId, document) =>
            (await send('POST', `/workspaces/${workspaceId}/documents`, document)).ok,
        deleteDocument: async (documentId) => {
            await send('DELETE', `/documents/${documentId}`);
        },
        aiAvailable: async () => false
    };
}

/** The images of documents as a browser holding `cookie` uploads and reads them. */
function assetServerFor({ call }: Served, cookie: string, online = () => true): AssetServer {
    const send = async (method: string, path: string, body?: Uint8Array) => {
        if (!online()) {
            throw new Error('The server cannot be reached');
        }

        return call(method, path, { cookie, body });
    };

    return {
        assetHashes: async (documentId) => {
            const response = await send('GET', `/documents/${documentId}/assets`);

            if (!response.ok) {
                throw new Error(`The images could not be listed: ${response.status}`);
            }

            return (await response.json()) as string[];
        },
        uploadAsset: async (documentId, hash, { bytes }) => {
            const response = await send('PUT', `/documents/${documentId}/assets/${hash}`, bytes);

            if (response.status === 404) {
                throw new Error('No such document yet');
            }

            return response.ok ? 'kept' : response.status === 413 ? 'noRoom' : 'refused';
        },
        asset: async (documentId, hash) => {
            const response = await send('GET', `/documents/${documentId}/assets/${hash}`);

            return response.ok
                ? {
                      type: response.headers.get('content-type') ?? '',
                      bytes: new Uint8Array(await response.arrayBuffer())
                  }
                : undefined;
        }
    };
}

/**
 * A copy of the editor holding `cookie`, which last showed Ada's documents, on a
 * browser whose database is `indexedDB` and local storage `storage`.
 */
async function device(
    served: Served,
    cookie: string,
    {
        indexedDB = new IDBFactory(),
        online = () => true,
        storage = new Map<string, string>(),
        user = ada,
        listing,
        documentSize,
        cut = () => false,
        lag = 0,
        accepts = true
    }: {
        indexedDB?: IDBFactory;
        online?: () => boolean;
        storage?: Map<string, string>;
        user?: AccountUser;
        listing?: () => Promise<void>;
        documentSize?: Partial<DocumentSizeConfiguration>;
        /** Whether the connection is cut: what is sent goes nowhere, and nothing says so. */
        cut?: () => boolean;
        /** How long what is sent takes to reach the server. */
        lag?: number;
        /** Whether the server takes the documents made here. */
        accepts?: boolean;
    } = {}
) {
    class BrowserSocket extends WebSocket {
        constructor(address: string, protocols?: string | string[]) {
            super(address, protocols, { headers: { cookie, origin: ORIGIN } });
            // As in a browser, closing a socket that is still connecting only fails it.
            this.on('error', () => {});
        }

        override send(data: Parameters<WebSocket['send']>[0]) {
            if (lag > 0) {
                setTimeout(() => this.readyState === WebSocket.OPEN && super.send(data), lag);
            } else if (!cut()) {
                super.send(data);
            }
        }
    }

    const test = createTestStore(
        {},
        {
            autoSave: true,
            indexedDB,
            storage,
            accounts: signedInAs(user),
            lastOwner: ada.id,
            api: {
                ...apiFor(served, cookie, online, listing),
                ...(accepts ? {} : { createDocument: async () => false })
            },
            assetServer: assetServerFor(served, cookie, online),
            serverTransport: { url: served.syncURL, WebSocketPolyfill: BrowserSocket },
            documentSize
        }
    );

    await test.store.onInitialize();
    onTestFinished(() => test.effects.collaboration.dispose());

    return { ...test, indexedDB };
}

/** The same browser started again, with what it saved. */
function restart(
    served: Served,
    cookie: string,
    { indexedDB, storage }: Device,
    online = () => true,
    user = ada,
    listing?: () => Promise<void>
) {
    return device(served, cookie, { indexedDB, storage, online, user, listing });
}

type Device = Awaited<ReturnType<typeof device>>;

const documentIds = ({ store }: Device) => Object.keys(store.state.documents);

const shapeCount = ({ store }: Device, documentId: string) =>
    Object.keys(store.state.documents[documentId]?.shapes ?? {}).length;

const serverDocuments = ({ call }: Served, cookie: string, workspaceId: string) =>
    call('GET', `/workspaces/${workspaceId}/documents`, { cookie }).then(
        (response) => response.json() as Promise<DocumentSummary[]>
    );

const { uploadBytes } = DEFAULT_DOCUMENT_SIZE;

describe('editor sync', () => {
    it('goes view only with Reload when the server serves a newer editor', async () => {
        const served = await serve({ editorVersion: SCHEMA_VERSION + 1 });
        const { cookie } = await served.user('ada@example.com');
        const older = await device(served, cookie);
        const [documentId] = documentIds(older);

        await vi.waitFor(() =>
            expect(older.store.state.outdatedDocuments).toEqual({
                [documentId]: SCHEMA_VERSION + 1
            })
        );
        expect(isReadOnly(older.store.state, documentId)).toBe(true);
    });

    it('asks for the terms again and keeps its documents once the account must agree to new ones', async () => {
        const served = await serve({ sessionCheck: 50 });
        const { cookie, personal } = await served.user('ada@example.com');
        const editor = await device(served, cookie);
        const [documentId] = documentIds(editor);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(1)
        );

        const asked = termsAsked();

        await sql`update auth."user" set "legalVersion" = '1999-01-01'`.execute(served.db);

        await vi.waitFor(() => expect(termsAsked()).toBeGreaterThan(asked));
        expect(documentIds(editor)).toEqual([documentId]);

        // Once the account agrees, the editor connects again and its changes reach others.
        await sql`update auth."user" set "legalVersion" = ${LEGAL_VERSION}`.execute(served.db);
        const other = await device(served, cookie);

        editor.store.actions.addShape(rectangle);
        await vi.waitFor(() => expect(shapeCount(other, documentId)).toBe(1), { timeout: 10_000 });
    });

    it('keeps a document made after the server turned it away, for the build that reloads', async () => {
        let served = SCHEMA_VERSION + 1;
        const server = await serve({ editorVersion: () => served });
        const { cookie, personal } = await server.user('ada@example.com');
        const older = await device(server, cookie);
        const [refused] = documentIds(older);

        await vi.waitFor(() => expect(isReadOnly(older.store.state, refused)).toBe(true));
        older.store.actions.addDocument({ name: 'Made after' });
        const madeAfter = documentIds(older).find((id) => id !== refused)!;
        older.effects.collaboration.flush();

        // A release this build can edit is deployed again, and the browser reloads.
        served = SCHEMA_VERSION;
        older.effects.collaboration.dispose();
        const reloaded = await restart(server, cookie, older);

        await vi.waitFor(async () =>
            expect(
                (await serverDocuments(server, cookie, personal.id)).map(({ id }) => id)
            ).toContain(madeAfter)
        );
        expect(documentIds(reloaded)).toContain(madeAfter);
    });

    it('shows an account’s documents on each device and syncs changes both ways', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toEqual([
                expect.objectContaining({ id: documentId })
            ])
        );
        expect(first.store.state.documentAccess[documentId]?.role).toBe('admin');
        first.store.actions.addShape(rectangle);
        const frameId = first.store.actions.editFrame({
            kind: 'add',
            position: { x: 0, y: 0 },
            size: { width: 390, height: 844 }
        })!;

        const second = await device(served, cookie);

        // Rather than a new document of its own.
        expect(documentIds(second)).toEqual([documentId]);
        await vi.waitFor(() => expect(shapeCount(second, documentId)).toBe(1));
        await vi.waitFor(() =>
            expect(second.store.state.documents[documentId].frames[frameId]).toMatchObject({
                size: { width: 390, height: 844 }
            })
        );
        expect(second.store.state.documents[documentId].selectedFrameId).toBeUndefined();
        second.store.actions.editFrame({
            kind: 'update',
            id: frameId,
            changes: { name: 'Shared screen' }
        });
        await vi.waitFor(() =>
            expect(first.store.state.documents[documentId].frames[frameId].name).toBe(
                'Shared screen'
            )
        );

        second.store.actions.addShape({ ...rectangle, position: { x: 50, y: 60 } });
        await vi.waitFor(() => expect(shapeCount(first, documentId)).toBe(2));
        await vi.waitFor(() => expect(first.store.state.saveStatus).toEqual({ kind: 'saved' }));
    });

    it('sends a document made while the server could not be reached once it can', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const offline = await device(served, cookie, { online: () => false });
        const [documentId] = documentIds(offline);

        offline.store.actions.addShape(rectangle);

        await vi.waitFor(() => expect(offline.store.state.saveStatus).toEqual({ kind: 'offline' }));
        expect(await serverDocuments(served, cookie, personal.id)).toEqual([]);

        await restart(served, cookie, offline);
        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toEqual([
                expect.objectContaining({ id: documentId })
            ])
        );

        const other = await device(served, cookie);

        await vi.waitFor(() => expect(shapeCount(other, documentId)).toBe(1));
    });

    it('keeps a document too large for its first upload in this browser, says why, and sends it once smaller', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const offline = await device(served, cookie, { online: () => false });
        const [large] = documentIds(offline);

        offline.store.actions.addShape({ ...rectangle, name: 'x'.repeat(uploadBytes) });
        offline.effects.collaboration.flush();

        const online = await restart(served, cookie, offline);

        await vi.waitFor(() =>
            expect(online.store.state.tooLargeToSync[large]).toBeGreaterThan(uploadBytes)
        );
        expect(online.store.state.notifications.map(({ message }) => message).join('\n')).toContain(
            'more than the server takes at once'
        );

        online.store.actions.addDocument({ name: 'Small' });
        const small = documentIds(online).find((id) => id !== large)!;
        await vi.waitFor(async () =>
            expect(
                (await serverDocuments(served, cookie, personal.id)).map(({ id }) => id)
            ).toEqual([small])
        );

        online.store.actions.openDocument(large);
        const [shapeId] = Object.keys(online.store.state.documents[large].shapes);
        online.store.actions.updateShape({ id: shapeId, name: 'short' });

        await vi.waitFor(
            async () =>
                expect(
                    (await serverDocuments(served, cookie, personal.id)).map(({ id }) => id).sort()
                ).toEqual([large, small].sort()),
            { timeout: 10_000 }
        );
        expect(online.store.state.tooLargeToSync).toEqual({});

        const other = await device(served, cookie);
        await vi.waitFor(() =>
            expect(
                Object.values(other.store.state.documents[large]?.shapes ?? {}).map(
                    ({ name }) => name
                )
            ).toEqual(['short'])
        );
    });

    it('holds back a listed document whose first sync the server closes the socket for', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const offline = await device(served, cookie, { online: () => false });
        const [large] = documentIds(offline);

        // Over the server's largest message, not only over the editor's limit.
        offline.store.actions.addShape({ ...rectangle, name: 'x'.repeat(4 * 1024 * 1024) });
        offline.effects.collaboration.flush();
        // Created on the server, empty, as by a build that then failed to send it.
        await served.call('POST', `/workspaces/${personal.id}/documents`, {
            cookie,
            body: { id: large, name: 'Large' }
        });

        const online = await restart(served, cookie, offline);

        await vi.waitFor(
            () => expect(online.store.state.tooLargeToSync[large]).toBeGreaterThan(uploadBytes),
            { timeout: 10_000 }
        );

        online.store.actions.addDocument({ name: 'Small' });
        const small = documentIds(online).find((id) => id !== large)!;
        online.store.actions.openDocument(small);
        online.store.actions.addShape(rectangle);
        const other = await device(served, cookie);

        await vi.waitFor(() => expect(shapeCount(other, small)).toBe(1));
    });

    it('holds back documents over a configured upload limit', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const documentSize = { uploadBytes: 64 * 1024 };
        const offline = await device(served, cookie, { online: () => false, documentSize });
        const [documentId] = documentIds(offline);

        offline.store.actions.addShape({ ...rectangle, name: 'x'.repeat(100 * 1024) });
        offline.effects.collaboration.flush();

        const online = await device(served, cookie, {
            indexedDB: offline.indexedDB,
            storage: offline.storage,
            documentSize
        });

        await vi.waitFor(() =>
            expect(online.store.state.tooLargeToSync[documentId]).toBeGreaterThan(64 * 1024)
        );
        expect(await serverDocuments(served, cookie, personal.id)).toEqual([]);
    });

    it('says once that a document is held back, however often it is measured again', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const documentSize = { uploadBytes: 64 * 1024, remeasureHeldBackMs: 100 };
        const offline = await device(served, cookie, { online: () => false, documentSize });
        const [documentId] = documentIds(offline);

        offline.store.actions.addShape({ ...rectangle, name: 'x'.repeat(100 * 1024) });
        offline.effects.collaboration.flush();

        const online = await device(served, cookie, {
            indexedDB: offline.indexedDB,
            storage: offline.storage,
            documentSize
        });
        const errors = () =>
            online.store.state.notifications.filter(({ type }) => type === 'error').length;

        await vi.waitFor(() => expect(online.store.state.tooLargeToSync[documentId]).toBeDefined());
        const first = online.store.state.tooLargeToSync[documentId];
        online.store.actions.openDocument(documentId);

        for (let edit = 0; edit < 3; edit++) {
            online.store.actions.addShape({ ...rectangle, name: `more ${edit}` });
            online.effects.collaboration.flush();
            await new Promise((resolve) => setTimeout(resolve, 300));
        }

        expect(online.store.state.tooLargeToSync[documentId]).toBeGreaterThan(first);
        expect(errors()).toBe(1);
    });

    it('never sends more than the server takes, whatever the configured limit', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const documentSize = { uploadBytes: 64 * 1024 * 1024 };
        const offline = await device(served, cookie, { online: () => false, documentSize });
        const [documentId] = documentIds(offline);

        offline.store.actions.addShape({ ...rectangle, name: 'x'.repeat(4 * 1024 * 1024) });
        offline.effects.collaboration.flush();

        const online = await device(served, cookie, {
            indexedDB: offline.indexedDB,
            storage: offline.storage,
            documentSize
        });

        await vi.waitFor(() => expect(online.store.state.tooLargeToSync[documentId]).toBeDefined());
        expect(await serverDocuments(served, cookie, personal.id)).toEqual([]);
    });

    it('holds back a synced document whose change is too large to send at once', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);

        await vi.waitFor(() => expect(first.store.state.saveStatus).toEqual({ kind: 'saved' }));
        first.store.actions.addShape({ ...rectangle, name: 'x'.repeat(uploadBytes) });

        await vi.waitFor(() =>
            expect(first.store.state.tooLargeToSync[documentId]).toBeGreaterThan(uploadBytes)
        );

        first.store.actions.addDocument({ name: 'Small' });
        const small = documentIds(first).find((id) => id !== documentId)!;
        first.store.actions.openDocument(small);
        first.store.actions.addShape(rectangle);
        const second = await device(served, cookie);

        await vi.waitFor(() => expect(shapeCount(second, small)).toBe(1));
        expect(shapeCount(second, documentId)).toBe(0);
    });

    it('removes a document deleted on another device, here and from the browser database', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(1)
        );

        const second = await device(served, cookie);

        second.store.actions.newDocument();
        second.store.actions.removeDocument(documentId);
        await vi.waitFor(async () =>
            expect(
                (await serverDocuments(served, cookie, personal.id)).map(({ id }) => id)
            ).not.toContain(documentId)
        );

        await vi.waitFor(() => expect(documentIds(first)).not.toContain(documentId));
        await vi.waitFor(async () =>
            expect(
                await (
                    await DocumentDatabase.open(first.indexedDB, 'reactor-user-ada')
                ).documentIds()
            ).not.toContain(documentId)
        );
    });

    it('deletes a document deleted while the server could not be reached once it can', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        let online = true;
        const first = await device(served, cookie, { online: () => online });
        const [documentId] = documentIds(first);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(1)
        );

        online = false;
        first.store.actions.newDocument();
        first.store.actions.removeDocument(documentId);
        await vi.waitFor(() => expect(first.store.state.saveStatus).toEqual({ kind: 'offline' }));

        online = true;
        await restart(served, cookie, first);
        await vi.waitFor(async () =>
            expect(
                (await serverDocuments(served, cookie, personal.id)).map(({ id }) => id)
            ).not.toContain(documentId)
        );
    });

    it('says offline soon after the connection is cut, though nothing reports it', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        let cut = false;
        const { store } = await device(served, cookie, { cut: () => cut });
        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'saved' }));

        cut = true;
        store.actions.addShape(rectangle);

        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'offline' }), {
            timeout: 4000
        });
    });

    it('does not say offline while changes keep coming and the server keeps answering', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const { store } = await device(served, cookie, { lag: 200 });
        await vi.waitFor(() => expect(store.state.saveStatus).toEqual({ kind: 'saved' }), {
            timeout: 4000
        });

        // Each change is sent before the one before it is answered, so some always wait.
        const seen = new Set<string>();
        for (let step = 0; step < 90; step += 1) {
            store.actions.addShape(rectangle);
            await new Promise((resolve) => setTimeout(resolve, 40));
            seen.add(store.state.saveStatus.kind);
        }

        expect(seen).not.toContain('offline');
    });

    it('says which documents only this browser has, once the server refuses them', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const refused = await device(served, cookie, { accepts: false });

        await vi.waitFor(() =>
            expect(refused.store.state.saveStatus).toEqual({
                kind: 'onlyHere',
                documentIds: documentIds(refused)
            })
        );
    });

    it('connects a document again after the server closes it, as when it restarts', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(1)
        );

        const second = await device(served, cookie);

        served.sync.closeDocument(documentId);
        second.store.actions.addShape(rectangle);

        await vi.waitFor(() => expect(shapeCount(first, documentId)).toBe(1), { timeout: 10_000 });
        expect(documentIds(first)).toEqual([documentId]);
    });

    it('leaves one account’s documents alone once another is signed in', async () => {
        const served = await serve();
        const adaCookie = (await served.user('ada@example.com')).cookie;
        const grace = await served.user('grace@example.com');
        const offline = await device(served, adaCookie, { online: () => false });
        const [documentId] = documentIds(offline);

        // Grace signs in with an emailed link, where Ada's documents were shown last.
        const later = await restart(served, grace.cookie, offline, () => true, {
            id: 'user-grace',
            name: 'Grace',
            email: 'grace@example.com'
        });

        await vi.waitFor(() => expect(later.store.state.saveStatus).toEqual({ kind: 'offline' }));
        expect(await serverDocuments(served, grace.cookie, grace.personal.id)).toEqual([]);
        expect(documentIds(later)).toEqual([documentId]);
    });

    it('keeps a document made while the server’s list was on its way', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const first = await device(served, cookie);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(1)
        );

        let holding = false;
        let list: () => void = () => {};
        const listed = new Promise<void>((resolve) => (list = resolve));
        const later = await restart(
            served,
            cookie,
            first,
            () => true,
            ada,
            () => (holding ? listed : Promise.resolve())
        );
        const [documentId] = documentIds(later);

        await vi.waitFor(() => expect(later.store.state.saveStatus).toEqual({ kind: 'saved' }));

        // The server closing the document makes the copy ask for the list again.
        holding = true;
        served.sync.closeDocument(documentId);
        await vi.waitFor(() => expect(later.store.state.saveStatus).toEqual({ kind: 'syncing' }));
        later.store.actions.newDocument();

        const made = later.store.state.currentDocumentId;

        await vi.waitFor(async () =>
            expect(
                (await serverDocuments(served, cookie, personal.id)).map(({ id }) => id)
            ).toContain(made)
        );
        list();
        await vi.waitFor(() => expect(later.store.state.saveStatus).toEqual({ kind: 'saved' }));

        expect(documentIds(later)).toContain(made);
    });

    it('never brings back a document deleted elsewhere that two tabs hold', async () => {
        const served = await serve();
        const { cookie, personal } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);

        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(1)
        );

        const second = await restart(served, cookie, first);

        first.store.actions.newDocument();
        await vi.waitFor(async () =>
            expect(await serverDocuments(served, cookie, personal.id)).toHaveLength(2)
        );
        await served.call('DELETE', `/documents/${documentId}`, { cookie });

        await vi.waitFor(() => expect(documentIds(first)).not.toContain(documentId));
        await vi.waitFor(() => expect(documentIds(second)).not.toContain(documentId));
        await vi.waitFor(() => expect(second.store.state.saveStatus).toEqual({ kind: 'saved' }));
        expect(
            (await serverDocuments(served, cookie, personal.id)).map(({ id }) => id)
        ).not.toContain(documentId);
    });
});

/**
 * How long a test waits for images to be shared. A change's images wait a second before
 * they are looked over, which a busy machine stretches.
 */
const SHARING_MS = 10_000;

/** Above the default, as an image another device has not uploaded yet is asked for again after seconds. */
const IMAGE_TEST_MS = 30_000;

describe('images when signed in', { timeout: IMAGE_TEST_MS }, () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const assetPath = (documentId: string, source: string) =>
        `/documents/${documentId}/assets/${source.slice('asset:'.length)}`;
    /** Waits for the server to keep `source` for a document. */
    const uploaded = (served: Served, cookie: string, documentId: string, source: string) =>
        vi.waitFor(
            async () =>
                expect(
                    (await served.call('HEAD', assetPath(documentId, source), { cookie })).status
                ).toBe(200),
            { timeout: SHARING_MS }
        );

    /** Adds an image shape showing `png` to the device's document. */
    async function addImage({ store, effects }: Device) {
        const { source } = await effects.assets.add(new Blob([png]));

        store.actions.addShape({
            type: 'image',
            position: { x: 0, y: 0 },
            size: { width: 20, height: 10 },
            source
        });

        return source;
    }

    it('uploads an image for its document and shows it on another device', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);
        const source = await addImage(first);

        await uploaded(served, cookie, documentId, source);

        const second = await device(served, cookie);

        expect(await second.effects.assets.url(source)).toBeUndefined();
        expect(await second.effects.assets.url(source, documentId)).toMatch(/^blob:/);

        // Kept on the second device, it shows without the server.
        const offline = await restart(served, cookie, second, () => false);

        expect(await offline.effects.assets.url(source)).toMatch(/^blob:/);
    });

    it('waits for an image another device has not uploaded yet', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const second = await device(served, cookie);
        const [documentId] = documentIds(first);
        const { source } = await first.effects.assets.add(new Blob([png]));
        const shown = second.effects.assets.url(source, documentId);

        first.store.actions.addShape({
            type: 'image',
            position: { x: 0, y: 0 },
            size: { width: 20, height: 10 },
            source
        });

        expect(await shown).toMatch(/^blob:/);
    });

    it('uploads an image again for a document it is cloned into', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const [documentId] = documentIds(first);
        const source = await addImage(first);

        // The server takes only UUIDs as document ids.
        first.effects.newId.mockImplementation(() => crypto.randomUUID());
        first.store.actions.cloneDocument(documentId);
        const cloneId = documentIds(first).find((id) => id !== documentId)!;

        await uploaded(served, cookie, cloneId, source);
    });

    it('uploads an image added to another document for that document too', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const source = await addImage(first);

        // The server takes only UUIDs as document ids.
        first.effects.newId.mockImplementation(() => crypto.randomUUID());
        first.store.actions.newDocument();
        const otherId = first.store.state.currentDocumentId;

        first.store.actions.addShape({
            type: 'image',
            position: { x: 0, y: 0 },
            size: { width: 20, height: 10 },
            source
        });

        await uploaded(served, cookie, otherId, source);
    });

    it('says once that the workspace has no room for more images', async () => {
        const served = await serve({ assetQuota: 4 });
        const { cookie } = await served.user('ada@example.com');
        const first = await device(served, cookie);
        const notices = () =>
            first.store.state.notifications.filter(({ type }) => type === 'error').length;

        await addImage(first);
        await vi.waitFor(() => expect(notices()).toBe(1), { timeout: SHARING_MS });

        const { source } = await first.effects.assets.add(new Blob([new Uint8Array([...png, 4])]));

        first.store.actions.addShape({
            type: 'image',
            position: { x: 40, y: 0 },
            size: { width: 20, height: 10 },
            source
        });
        await new Promise((resolve) => setTimeout(resolve, 1500));
        expect(notices()).toBe(1);
    });

    it('uploads an image again with the next change once the server can be reached', async () => {
        const served = await serve();
        const { cookie } = await served.user('ada@example.com');
        let online = true;
        const first = await device(served, cookie, { online: () => online });
        const [documentId] = documentIds(first);
        const server = first.effects.assetServer()!;

        online = false;
        const source = await addImage(first);
        const tries = [vi.spyOn(server, 'assetHashes'), vi.spyOn(server, 'uploadAsset')];

        // The image's first try fails while the server cannot be reached.
        await vi.waitFor(() => expect(tries.some(({ mock }) => mock.calls.length)).toBe(true), {
            timeout: SHARING_MS
        });
        online = true;
        first.store.actions.addShape(rectangle);

        await uploaded(served, cookie, documentId, source);
    });
});

it('loads invited viewer permissions, receives live edits and preserves read-only access offline', async () => {
    const served = await serve();
    const owner = await served.user('owner@example.com');
    const recipient = await served.user('recipient@example.com');
    const editor = await device(served, owner.cookie);
    const [id] = documentIds(editor);
    editor.store.actions.addShape(rectangle);
    await vi.waitFor(async () =>
        expect(await serverDocuments(served, owner.cookie, owner.personal.id)).toHaveLength(1)
    );
    const invitation = await served.json<{ token: string }>(
        served.call('POST', `/workspaces/${owner.personal.id}/invitations`, {
            cookie: owner.cookie,
            body: { email: 'recipient@example.com', role: 'viewer' }
        })
    );
    expect(
        (
            await served.call('POST', '/invitations/accept', {
                cookie: recipient.cookie,
                body: { token: invitation.token }
            })
        ).status
    ).toBe(200);
    const viewer = await device(served, recipient.cookie);
    await vi.waitFor(() => expect(shapeCount(viewer, id)).toBe(1));
    expect(viewer.store.state.documentAccess[id]).toEqual({
        workspaceId: owner.personal.id,
        role: 'viewer',
        aiOff: false
    });
    viewer.store.actions.updateDocument({ id, name: 'Refused' });
    expect(viewer.store.state.documents[id].name).toBe(editor.store.state.documents[id].name);
    editor.store.actions.addShape({ ...rectangle, position: { x: 200, y: 300 } });
    await vi.waitFor(() => expect(shapeCount(viewer, id)).toBe(2));
    const offline = await restart(served, recipient.cookie, viewer, () => false);
    expect(offline.store.state.documentAccess[id].role).toBe('viewer');
});

it('downgrades an active editor, discards rejected offline edits from memory and disk, and removes revoked documents', async () => {
    const served = await serve();
    const owner = await served.user('owner@example.com');
    const recipient = await served.user('recipient@example.com');
    const editor = await device(served, owner.cookie);
    const [id] = documentIds(editor);
    editor.store.actions.addShape(rectangle);
    await vi.waitFor(async () =>
        expect(await serverDocuments(served, owner.cookie, owner.personal.id)).toHaveLength(1)
    );
    const invitation = await served.json<{ token: string }>(
        served.call('POST', `/workspaces/${owner.personal.id}/invitations`, {
            cookie: owner.cookie,
            body: { email: 'recipient@example.com', role: 'editor' }
        })
    );
    await served.call('POST', '/invitations/accept', {
        cookie: recipient.cookie,
        body: { token: invitation.token }
    });
    const member = await device(served, recipient.cookie);
    await vi.waitFor(() => expect(shapeCount(member, id)).toBe(1));
    member.store.actions.addShape({ ...rectangle, position: { x: 200, y: 300 } });
    await vi.waitFor(() => expect(shapeCount(editor, id)).toBe(2));
    await vi.waitFor(() => expect(member.store.state.saveStatus).toEqual({ kind: 'saved' }));
    const offline = await restart(served, recipient.cookie, member, () => false);
    expect(offline.store.state.documentAccess[id].role).toBe('editor');
    const people = await served.json<{ id: string; email: string }[]>(
        served.call('GET', `/workspaces/${owner.personal.id}/members`, { cookie: owner.cookie })
    );
    const memberId = people.find(({ email }) => email === 'recipient@example.com')!.id;
    const path = `/workspaces/${owner.personal.id}/members/${memberId}`;
    expect(
        (await served.call('PATCH', path, { cookie: owner.cookie, body: { role: 'viewer' } }))
            .status
    ).toBe(204);
    await vi.waitFor(() => expect(member.store.state.documentAccess[id].role).toBe('viewer'));
    await vi.waitFor(() => expect(member.store.state.saveStatus).toEqual({ kind: 'saved' }));
    offline.store.actions.addShape({ ...rectangle, position: { x: 400, y: 500 } });
    expect(shapeCount(offline, id)).toBe(3);
    await vi.waitFor(() => expect(offline.store.state.saveStatus).toEqual({ kind: 'offline' }));
    const reconnected = await restart(served, recipient.cookie, offline);
    await vi.waitFor(() => expect(shapeCount(reconnected, id)).toBe(2));
    await vi.waitFor(() => expect(reconnected.store.state.saveStatus).toEqual({ kind: 'saved' }));
    expect(shapeCount(editor, id)).toBe(2);
    const cached = await restart(served, recipient.cookie, reconnected, () => false);
    expect(shapeCount(cached, id)).toBe(2);
    expect((await served.call('DELETE', path, { cookie: owner.cookie })).status).toBe(204);
    await vi.waitFor(() => expect(documentIds(reconnected)).not.toContain(id));
    expect(documentIds(editor)).toContain(id);
});

it('shows each person the pointers and selections of others with the document open', async () => {
    const shown = vi.spyOn(presence, 'set');
    onTestFinished(() => {
        shown.mockRestore();
    });
    const served = await serve();
    const owner = await served.user('owner@example.com');
    const recipient = await served.user('recipient@example.com');
    const editor = await device(served, owner.cookie);
    const [id] = documentIds(editor);
    editor.store.actions.addShape(rectangle);
    await vi.waitFor(async () =>
        expect(await serverDocuments(served, owner.cookie, owner.personal.id)).toHaveLength(1)
    );
    const invitation = await served.json<{ token: string }>(
        served.call('POST', `/workspaces/${owner.personal.id}/invitations`, {
            cookie: owner.cookie,
            body: { email: 'recipient@example.com', role: 'viewer' }
        })
    );
    await served.call('POST', '/invitations/accept', {
        cookie: recipient.cookie,
        body: { token: invitation.token }
    });
    const viewer = await device(served, recipient.cookie);
    await vi.waitFor(() => expect(shapeCount(viewer, id)).toBe(1));
    viewer.store.actions.openDocument(id);

    const [shapeId] = editor.store.state.documents[id].shapesIds;
    editor.store.actions.selectShape(shapeId);
    editor.store.actions.events.movePointer({ pointerId: 1, position: { x: 40, y: 50 } });

    /** The last people shown in the document with someone's pointer at `position`. */
    const seenAt = (position: { x: number; y: number }) =>
        shown.mock.calls
            .filter(([documentId]) => documentId === id)
            .flatMap(([, peers]: [string, Peer[]]) => peers)
            .findLast(({ pointer }) => pointer?.x === position.x && pointer.y === position.y);

    await vi.waitFor(() =>
        expect(seenAt({ x: 40, y: 50 })).toMatchObject({ selection: [shapeId] })
    );
    // Viewers cannot change the document, but they are there too.
    viewer.store.actions.events.movePointer({ pointerId: 1, position: { x: 7, y: 8 } });
    await vi.waitFor(() => expect(seenAt({ x: 7, y: 8 })).toMatchObject({ selection: [] }));
    expect(seenAt({ x: 40, y: 50 })!.userId).not.toBe(seenAt({ x: 7, y: 8 })!.userId);
});
