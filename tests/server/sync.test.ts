import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { sql } from 'kysely';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { ORIGIN, serve, type DocumentSummary } from './support';

type Served = Awaited<ReturnType<typeof serve>>;

/** How a connection to a document ended up. */
type Outcome = 'synced' | 'refused';

/**
 * Opens a document as a browser signed in with `cookie` would: over a WebSocket
 * that sends the cookie and the editor's origin.
 */
function open({ syncURL }: Served, cookie: string, documentId: string) {
    const document = new Y.Doc();
    const closed = vi.fn();
    let settle: (outcome: Outcome) => void = () => {};
    const outcome = new Promise<Outcome>((resolve) => {
        settle = resolve;
    });

    class BrowserSocket extends WebSocket {
        constructor(address: string, protocols?: string | string[]) {
            super(address, protocols, { headers: { cookie, origin: ORIGIN } });
        }
    }

    const socket = new HocuspocusProviderWebsocket({
        url: syncURL,
        WebSocketPolyfill: BrowserSocket
    });
    const provider = new HocuspocusProvider({
        websocketProvider: socket,
        name: documentId,
        document,
        onSynced: () => settle('synced'),
        onAuthenticationFailed: () => settle('refused'),
        onClose: closed
    });

    provider.attach();
    onTestFinished(() => {
        provider.destroy();
        socket.destroy();
    });

    /** Leaves the document, as closing the tab would. */
    const close = () => {
        provider.destroy();
        socket.destroy();
    };

    return { document, provider, outcome, closed, close };
}

/** The text a document's `notes` holds. */
const notes = (document: Y.Doc) => document.getText('notes').toString();

/** What the server answers a WebSocket upgrade with `headers`. */
const upgrade = ({ syncURL }: Served, headers: Record<string, string>) =>
    new Promise<number>((resolve) => {
        const socket = new WebSocket(syncURL, { headers });

        socket.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0));
        socket.on('open', () => {
            socket.close();
            resolve(101);
        });
    });

/** Ada with a document in her workspace, and Grace, who has no access to it yet. */
async function start(options?: Parameters<typeof serve>[0]) {
    const served = await serve(options);
    const ada = await served.user('ada@example.com');
    const grace = await served.user('grace@example.com');
    const plan = await served.json<DocumentSummary>(
        served.call('POST', `/workspaces/${ada.personal.id}/documents`, {
            cookie: ada.cookie,
            body: { name: 'Plan' }
        })
    );

    /** Makes Grace a member of Ada's workspace with `role`. */
    const joinAs = async (role: string) => {
        const { rows } = await sql<{ id: string }>`
            select id from auth.user where email = 'grace@example.com'`.execute(served.db);

        await sql`insert into workspace_members (workspace_id, user_id, role)
            values (${ada.personal.id}, ${rows[0].id}, ${role})`.execute(served.db);
    };

    return { served, ada, grace, plan, joinAs };
}

describe('document sync', () => {
    it('refuses a connection without a session, or from another site', async () => {
        const { served, ada } = await start();

        expect(await upgrade(served, { origin: ORIGIN })).toBe(401);
        expect(
            await upgrade(served, { origin: 'https://attacker.example', cookie: ada.cookie })
        ).toBe(403);
    });

    it('shares changes between copies and keeps them in the database', async () => {
        const { served, ada, plan } = await start();
        const first = open(served, ada.cookie, plan.id);
        const second = open(served, ada.cookie, plan.id);

        expect(await first.outcome).toBe('synced');
        expect(await second.outcome).toBe('synced');

        first.document.getText('notes').insert(0, 'Ship it');
        await vi.waitFor(() => expect(notes(second.document)).toBe('Ship it'));

        first.close();
        second.close();
        await vi.waitFor(async () => {
            const { rows } = await sql`
                select 1 from document_states where document_id = ${plan.id}`.execute(served.db);

            expect(rows).toHaveLength(1);
        });

        const later = open(served, ada.cookie, plan.id);

        expect(await later.outcome).toBe('synced');
        expect(notes(later.document)).toBe('Ship it');
    });

    it('drops version marks newer than its editor, as a rolled-back release leaves', async () => {
        const { served, ada, plan } = await start({ editorVersion: 31 });
        const versions = (document: Y.Doc) => [...document.getMap('versions').keys()].sort();

        // A copy of a release newer than the one served, and a bogus key.
        const newer = open(served, ada.cookie, plan.id);
        const other = open(served, ada.cookie, plan.id);

        expect(await newer.outcome).toBe('synced');
        expect(await other.outcome).toBe('synced');
        newer.document.transact(() => {
            newer.document.getMap('versions').set('31', true);
            newer.document.getMap('versions').set('32', true);
            newer.document.getMap('versions').set('many', true);
            newer.document.getText('notes').insert(0, 'Kept');
        });

        await vi.waitFor(() => expect(notes(other.document)).toBe('Kept'));
        await vi.waitFor(() => expect(versions(other.document)).toEqual(['31']));
        await vi.waitFor(() => expect(versions(newer.document)).toEqual(['31']));
    });

    it('drops newer version marks a saved document holds when it loads', async () => {
        const { served, ada, plan } = await start({ editorVersion: 31 });
        const saved = new Y.Doc();

        saved.getMap('versions').set('31', true);
        saved.getMap('versions').set('40', true);
        await sql`insert into document_states (document_id, state, updated_at)
            values (${plan.id}, ${Buffer.from(Y.encodeStateAsUpdate(saved))}, now())`.execute(
            served.db
        );

        const copy = open(served, ada.cookie, plan.id);

        expect(await copy.outcome).toBe('synced');
        expect([...copy.document.getMap('versions').keys()]).toEqual(['31']);
    });

    it('turns away an editor older than the one it serves, saying which format it needs', async () => {
        const { served, ada } = await start({ editorVersion: 32 });
        const closed = (url: string) =>
            new Promise<[number, string]>((resolve) => {
                const socket = new WebSocket(url, {
                    headers: { origin: ORIGIN, cookie: ada.cookie }
                });

                socket.on('close', (code, reason) => resolve([code, reason.toString()]));
            });
        const base = served.syncURL.replace(/\?.*/, '');

        expect(await closed(`${base}?editor=31`)).toEqual([4426, '32']);
        // Builds from before the check name no format.
        expect(await closed(base)).toEqual([4426, '32']);

        const current = new WebSocket(`${base}?editor=32`, {
            headers: { origin: ORIGIN, cookie: ada.cookie }
        });
        onTestFinished(() => current.close());
        await new Promise((resolve) => current.on('open', resolve));
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(current.readyState).toBe(WebSocket.OPEN);
    });

    it('refuses a document to someone who may not read it', async () => {
        const { served, grace, plan } = await start();

        expect(await open(served, grace.cookie, plan.id).outcome).toBe('refused');
    });

    it('shows a viewer the changes and drops the ones they send', async () => {
        const { served, ada, grace, plan, joinAs } = await start();

        await joinAs('viewer');

        const editor = open(served, ada.cookie, plan.id);
        const viewer = open(served, grace.cookie, plan.id);

        expect(await editor.outcome).toBe('synced');
        expect(await viewer.outcome).toBe('synced');

        editor.document.getText('notes').insert(0, 'Draft');
        await vi.waitFor(() => expect(notes(viewer.document)).toBe('Draft'));

        viewer.document.getText('notes').insert(0, 'Vandalized ');
        editor.document.getText('notes').insert(5, ' two');
        await vi.waitFor(() => expect(notes(viewer.document)).toContain(' two'));

        expect(notes(editor.document)).toBe('Draft two');
    });

    it('disconnects everyone from a document once it is deleted', async () => {
        const { served, ada, plan } = await start();
        const copy = open(served, ada.cookie, plan.id);

        expect(await copy.outcome).toBe('synced');
        expect(
            (await served.call('DELETE', `/documents/${plan.id}`, { cookie: ada.cookie })).status
        ).toBe(204);
        await vi.waitFor(() => expect(copy.closed).toHaveBeenCalled());
    });

    it('lets a user open only so many sockets, even all at once', async () => {
        const { served, ada } = await start();
        const opened = await Promise.all(
            Array.from(
                { length: 24 },
                () =>
                    new Promise<boolean>((resolve) => {
                        const socket = new WebSocket(served.syncURL, {
                            headers: { origin: ORIGIN, cookie: ada.cookie }
                        });

                        socket.on('open', () => {
                            onTestFinished(() => socket.close());
                            resolve(true);
                        });
                        socket.on('unexpected-response', () => resolve(false));
                    })
            )
        );

        expect(opened.filter(Boolean)).toHaveLength(16);
    });

    it('disconnects a socket once its session has ended', async () => {
        const { served, ada, plan } = await start({ sessionCheck: 50 });
        const copy = open(served, ada.cookie, plan.id);

        expect(await copy.outcome).toBe('synced');

        await sql`delete from auth.session`.execute(served.db);
        await vi.waitFor(() => expect(copy.closed).toHaveBeenCalled());
        expect(await upgrade(served, { origin: ORIGIN, cookie: ada.cookie })).toBe(401);
    });
});

it('disconnects only the changed member, rejects writes after downgrade, and revokes reads after removal', async () => {
    const { served, ada, grace, plan, joinAs } = await start();
    await joinAs('editor');
    const editor = open(served, ada.cookie, plan.id);
    const member = open(served, grace.cookie, plan.id);
    expect(await editor.outcome).toBe('synced');
    expect(await member.outcome).toBe('synced');
    const rows = await sql<{
        id: string;
    }>`select id from auth."user" where email = 'grace@example.com'`.execute(served.db);
    const path = `/workspaces/${ada.personal.id}/members/${rows.rows[0].id}`;
    expect(
        (await served.call('PATCH', path, { cookie: ada.cookie, body: { role: 'viewer' } })).status
    ).toBe(204);
    await vi.waitFor(() => expect(member.closed).toHaveBeenCalled());
    expect(editor.closed).not.toHaveBeenCalled();
    const viewer = open(served, grace.cookie, plan.id);
    expect(await viewer.outcome).toBe('synced');
    viewer.document.getText('notes').insert(0, 'Rejected');
    editor.document.getText('notes').insert(0, 'Allowed');
    await vi.waitFor(() => expect(notes(viewer.document)).toContain('Allowed'));
    expect(notes(editor.document)).toBe('Allowed');
    expect((await served.call('DELETE', path, { cookie: ada.cookie })).status).toBe(204);
    await vi.waitFor(() => expect(viewer.closed).toHaveBeenCalled());
    expect(await open(served, grace.cookie, plan.id).outcome).toBe('refused');
});

it('rechecks idle connections when membership changes outside this server', async () => {
    const { served, ada, grace, plan, joinAs } = await start({ sessionCheck: 50 });
    await joinAs('editor');
    const owner = open(served, ada.cookie, plan.id);
    const member = open(served, grace.cookie, plan.id);
    expect(await owner.outcome).toBe('synced');
    expect(await member.outcome).toBe('synced');
    await sql`update workspace_members set role = 'viewer' where workspace_id = ${ada.personal.id} and user_id in (select id from auth."user" where email = 'grace@example.com')`.execute(
        served.db
    );
    await vi.waitFor(() => expect(member.closed).toHaveBeenCalled());
    const viewer = open(served, grace.cookie, plan.id);
    expect(await viewer.outcome).toBe('synced');
    await sql`delete from workspace_members where workspace_id = ${ada.personal.id} and user_id in (select id from auth."user" where email = 'grace@example.com')`.execute(
        served.db
    );
    await vi.waitFor(() => expect(viewer.closed).toHaveBeenCalled());
    expect(owner.closed).not.toHaveBeenCalled();
});

it('closes active sockets and persists open documents cleanly on sync.close()', async () => {
    const { served, ada, plan } = await start();
    const copy = open(served, ada.cookie, plan.id);
    expect(await copy.outcome).toBe('synced');

    copy.document.getText('notes').insert(0, 'Saved on shutdown');
    await vi.waitFor(async () => {
        const current = await served.sync.currentState(plan.id);
        const probe = new Y.Doc();
        Y.applyUpdate(probe, current);
        expect(notes(probe)).toBe('Saved on shutdown');
    });

    await Promise.all([served.sync.close(), served.sync.close()]);
    await vi.waitFor(() => expect(copy.closed).toHaveBeenCalled());

    const saved = await served.db
        .selectFrom('document_states')
        .select('state')
        .where('document_id', '=', plan.id)
        .executeTakeFirstOrThrow();
    const restored = new Y.Doc();
    Y.applyUpdate(restored, new Uint8Array(saved.state));
    expect(notes(restored)).toBe('Saved on shutdown');
});

it('does not leak socket slots when upgrades abort mid-flight', async () => {
    const { served, ada } = await start();

    // Start and immediately destroy more than MAX_SOCKETS_PER_USER (16) raw upgrades.
    for (let i = 0; i < 20; i++) {
        const socket = new WebSocket(served.syncURL, {
            headers: { origin: ORIGIN, cookie: ada.cookie }
        });
        socket.on('error', () => {});
        socket.terminate();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));

    // The user must still be able to connect cleanly without hitting 429.
    expect(await upgrade(served, { origin: ORIGIN, cookie: ada.cookie })).toBe(101);
});

it('refuses new sync sockets once the sync is closing', async () => {
    const { served, ada } = await start();

    await served.sync.close();

    expect(await upgrade(served, { origin: ORIGIN, cookie: ada.cookie })).toBe(503);
});
