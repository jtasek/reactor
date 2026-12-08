import { fromNodeHeaders } from 'better-auth/node';
import { Hocuspocus } from '@hocuspocus/server';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import type { Auth } from './auth.ts';
import { dropNewerVersions } from './documentVersions.ts';
import { insertSnapshot, snapshotDue } from './history.ts';
import { agreedToTerms } from './legal.ts';
import { TERMS_REQUIRED } from '../src/shared/legal.ts';
import { stampPresence, type PresenceUser } from './presence.ts';
import { restoreContent } from './restoreContent.ts';
import { SCHEMA_VERSION } from '../src/shared/schemaVersion.ts';
import { noMetrics, type Metrics } from './metrics.ts';
import type { Db, Log } from './schema.ts';
import { allows, documentRole } from './workspaces.ts';

/** Where the editor connects to share documents. */
export const SYNC_PATH = '/sync';

/** The largest message a client may send, as the whole document when it first syncs. */
export const MAX_MESSAGE = 4 * 1024 * 1024;

/** How many sockets one user may have open at once, across tabs and devices. */
const MAX_SOCKETS_PER_USER = 16;

/**
 * Closes a socket from an editor older than the one served here, with the format it
 * needs as the reason, so the editor offers Reload rather than writing what it may
 * misread. The editor names its format in the `editor` query parameter.
 */
export const EDITOR_OUTDATED = 4426;

/** How often an open socket's session is checked again, in milliseconds. */
const SESSION_CHECK = 60 * 1000;

const refuseUpgrade = (socket: Duplex, status: number, reason: string) => {
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\n\r\n`);
};

/** Hocuspocus non-mutating frame types (Awareness, QueryAwareness, Ping, Pong). */
const PASSIVE_MESSAGE_TYPES = new Set([1, 3, 9, 10]);

/** Reads the Hocuspocus MessageType from a raw multiplexed frame, or -1 if unreadable. */
function messageTypeOf(update: Uint8Array): number {
    let offset = 0;
    const readVarUint = () => {
        let value = 0;
        let shift = 0;
        while (offset < update.length) {
            const byte = update[offset++];
            value += (byte & 0x7f) * 2 ** shift;
            if ((byte & 0x80) === 0) {
                return value;
            }
            shift += 7;
            if (shift > 49) {
                return -1;
            }
        }

        return -1;
    };
    const nameLength = readVarUint();
    if (nameLength < 0 || offset + nameLength >= update.length) {
        return -1;
    }
    offset += nameLength;

    return readVarUint();
}

/** Reads a document's saved content into `document`. */
async function loadState(db: Db, documentId: string, document: Y.Doc) {
    const saved = await db
        .selectFrom('document_states')
        .select('state')
        .where('document_id', '=', documentId)
        .executeTakeFirst();

    if (saved) {
        Y.applyUpdate(document, new Uint8Array(saved.state));
    }
}

/**
 * Saves a document's whole content, unless it was deleted meanwhile. When the
 * document is due a snapshot, the content saved before is kept as one first, so
 * each snapshot holds the document as it was before a stretch of changes.
 */
async function saveEncodedState(db: Db, documentId: string, state: Buffer, now: Date) {
    await db.transaction().execute(async (trx) => {
        const updated = await trx
            .updateTable('documents')
            .set({ updated_at: now })
            .where('id', '=', documentId)
            .returning(['workspace_id', 'name'])
            .executeTakeFirst();

        if (!updated) {
            return;
        }

        if (await snapshotDue(trx, documentId, now)) {
            const previous = await trx
                .selectFrom('document_states')
                .select('state')
                .where('document_id', '=', documentId)
                .executeTakeFirst();

            if (previous) {
                await insertSnapshot(trx, {
                    documentId,
                    workspaceId: updated.workspace_id,
                    name: updated.name,
                    state: new Uint8Array(previous.state),
                    reason: 'scheduled',
                    now
                });
            }
        }

        await trx
            .insertInto('document_states')
            .values({ document_id: documentId, state, updated_at: now })
            .onConflict((conflict) =>
                conflict.column('document_id').doUpdateSet({ state, updated_at: now })
            )
            .execute();
    });
}

async function saveState(db: Db, documentId: string, document: Y.Doc, now: Date) {
    await saveEncodedState(db, documentId, Buffer.from(Y.encodeStateAsUpdate(document)), now);
}

/**
 * Shares documents between the copies of the editor that have them open, through
 * a WebSocket at `SYNC_PATH`, and saves them in the database. The upgrade needs
 * the session cookie and the editor's own `origin`; each document then needs the
 * viewer role, and without editor its connection is read-only, so the server
 * drops the changes it sends. A document is named by its id and exists only once
 * created through the API. Each open socket's session is checked again every
 * `sessionCheck` milliseconds, without extending it, and the socket closes once
 * the session has ended.
 */
export function createSync({
    db,
    auth,
    origin,
    log,
    sessionCheck = SESSION_CHECK,
    editorVersion,
    metrics = noMetrics,
    now = () => new Date()
}: {
    db: Db;
    auth: Auth;
    metrics?: Metrics;
    origin: string;
    log: Pick<Log, 'warn' | 'error'>;
    sessionCheck?: number;
    /**
     * The document format of the editor served here, read on each connection; the
     * build's own unless a test sets it, as to deploy a newer release.
     */
    editorVersion?: number | (() => number);
    /** The time snapshots and saves are dated with; a test may move it on. */
    now?: () => Date;
}) {
    const sockets = new Map<string, number>();
    const inFlightStores = new Set<Promise<void>>();
    const savedOnClose = new Set<string>();
    let closed = false;
    let closing: Promise<void> | undefined;
    const served = () =>
        typeof editorVersion === 'function' ? editorVersion() : (editorVersion ?? SCHEMA_VERSION);
    const saved = (result: string) =>
        metrics.count('reactor_document_saves_total', 'Documents saved by the sync, by result.', {
            result
        });
    const refused = (reason: string) =>
        metrics.count(
            'reactor_sync_refused_total',
            'Sync connections refused before they opened, by reason.',
            { reason }
        );
    const hocuspocus = new Hocuspocus<PresenceUser>({
        quiet: true,
        // Pointers and selections are shared under the session's own name.
        async beforeHandleAwareness(payload) {
            stampPresence(payload);
        },
        async onConnect({ context, documentName, connectionConfig }) {
            const role = await documentRole(db, context.userId, documentName);

            if (!allows(role, 'viewer')) {
                throw new Error('Not found');
            }

            connectionConfig.readOnly = !allows(role, 'editor');
        },
        async beforeHandleMessage({ context, documentName, connection, update }) {
            // Presence and keepalive frames do not mutate document state; skip per-frame DB hits.
            // Access changes are still enforced by closeMember, sessionCheck and all sync frames.
            if (PASSIVE_MESSAGE_TYPES.has(messageTypeOf(update))) {
                return;
            }
            const role = await documentRole(db, context.userId, documentName);
            if (!role || connection.readOnly !== !allows(role, 'editor')) {
                connection.readOnly = true;
                connection.close({ code: 4403, reason: 'Access changed' });
                throw new Error('Not found');
            }
            connection.readOnly = !allows(role, 'editor');
        },
        async onLoadDocument({ documentName, document }) {
            await loadState(db, documentName, document);
            // A rolled-back release's marks would otherwise keep the document view only.
            dropNewerVersions(document, served());
        },
        // Every client's change is checked, and the removal is shared like any change.
        async onChange({ document }) {
            dropNewerVersions(document, served());
        },
        async onStoreDocument({ documentName, document }) {
            const run = (async () => {
                try {
                    await saveState(db, documentName, document, now());
                    if (closed) {
                        savedOnClose.add(documentName);
                    }
                    saved('ok');
                } catch (error) {
                    saved('failed');
                    log.error(error, `Document ${documentName} could not be saved`);
                    throw error;
                }
            })();
            inFlightStores.add(run);
            try {
                await run;
            } finally {
                inFlightStores.delete(run);
            }
        }
    });
    let open = 0;
    metrics.gauge('reactor_sync_connections', 'Sync sockets open now.', () => open);
    metrics.gauge(
        'reactor_sync_documents',
        'Documents open in this process now.',
        () => hocuspocus.documents.size
    );
    const server = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });

    const count = (userId: string, change: number) => {
        const open = (sockets.get(userId) ?? 0) + change;

        if (open > 0) {
            sockets.set(userId, open);
        } else {
            sockets.delete(userId);
        }
    };

    async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
        if (closed) {
            refuseUpgrade(socket, 503, 'Service Unavailable');

            return;
        }
        const url = new URL(req.url ?? '/', origin);

        if (url.pathname !== SYNC_PATH) {
            socket.destroy();

            return;
        }

        if (req.headers.origin !== origin) {
            refused('origin');
            refuseUpgrade(socket, 403, 'Forbidden');

            return;
        }

        const headers = fromNodeHeaders(req.headers);
        const session = await auth.api.getSession({ headers });

        if (!session) {
            refused('session');
            refuseUpgrade(socket, 401, 'Unauthorized');

            return;
        }

        const userId = session.user.id;
        const editor = Number(url.searchParams.get('editor'));
        const version = served();

        // Builds from before the parameter send none, and are older than any that check.
        if (!(editor >= version)) {
            refused('outdated');
            server.handleUpgrade(req, socket, head, (websocket) =>
                websocket.close(EDITOR_OUTDATED, `${version}`)
            );

            return;
        }

        if (!(await agreedToTerms(db, userId))) {
            refused('terms');
            server.handleUpgrade(req, socket, head, (websocket) =>
                websocket.close(TERMS_REQUIRED, 'Terms required')
            );

            return;
        }

        if (socket.destroyed || closed) {
            return;
        }

        if ((sockets.get(userId) ?? 0) >= MAX_SOCKETS_PER_USER) {
            refused('too-many');
            refuseUpgrade(socket, 429, 'Too Many Requests');

            return;
        }

        // Counted with the check, before anything else can run, and given back
        // once the socket closes, whether or not the upgrade succeeded.
        count(userId, 1);
        let released = false;
        const release = () => {
            if (released) {
                return;
            }
            released = true;
            count(userId, -1);
        };
        socket.once('close', release);

        try {
            server.handleUpgrade(req, socket, head, (websocket) => {
                open++;
                metrics.count('reactor_sync_connections_opened_total', 'Sync sockets opened.');
                websocket.once('close', () => open--);
                const request = new Request(url, { headers });
                const connection = hocuspocus.handleConnection(websocket, request, {
                    userId,
                    name: session.user.name
                });
                const checking = setInterval(async () => {
                    let current;

                    try {
                        current = await auth.api.getSession({
                            headers,
                            query: { disableRefresh: true }
                        });
                    } catch {
                        // A check that fails says nothing about the session; the next one decides.
                        return;
                    }

                    if (current?.user.id !== userId) {
                        websocket.close(4401, 'Session ended');
                        return;
                    }

                    if (!(await agreedToTerms(db, userId).catch(() => true))) {
                        websocket.close(TERMS_REQUIRED, 'Terms required');
                        return;
                    }
                    try {
                        for (const document of hocuspocus.documents.values()) {
                            for (const client of document.getConnections()) {
                                if (client.webSocket !== websocket) continue;
                                const role = await documentRole(db, userId, document.name);
                                if (!role || client.readOnly !== !allows(role, 'editor')) {
                                    client.readOnly = true;
                                    client.close({ code: 4403, reason: 'Access changed' });
                                }
                            }
                        }
                    } catch {
                        /* A failed check is retried on the next interval and incoming message. */
                    }
                }, sessionCheck);

                websocket.on('message', (data: Buffer) =>
                    connection.handleMessage(new Uint8Array(data))
                );
                websocket.on('close', (code, reason) => {
                    clearInterval(checking);
                    connection.handleClose({ code, reason: reason.toString() });
                });
                websocket.on('error', (error) => {
                    metrics.count('reactor_sync_errors_total', 'Sync sockets that failed.');
                    log.warn(error, 'A sync connection failed');
                });
            });
        } catch (error) {
            release();
            throw error;
        }
    }

    return {
        /** Takes the WebSocket upgrades of `httpServer`. */
        attach(httpServer: Server) {
            httpServer.on('upgrade', (req, socket, head) => {
                upgrade(req, socket, head).catch((error) => {
                    log.error(error, 'A sync connection could not be opened');
                    socket.destroy();
                });
            });
        },
        /** The document format of the editor served here. */
        version: served,
        /** A document's whole content: as open here, or else as saved. */
        async currentState(documentId: string): Promise<Uint8Array> {
            const open = hocuspocus.documents.get(documentId);

            if (open) {
                return Y.encodeStateAsUpdate(open);
            }

            const document = new Y.Doc();
            await loadState(db, documentId, document);

            return Y.encodeStateAsUpdate(document);
        },
        /**
         * Restores a document's content to `snapshot`, a whole Yjs state, as a change
         * everyone with it open receives. The content it replaces is kept as a
         * snapshot first, so the restore can itself be undone by restoring that one.
         */
        async restore(documentId: string, snapshot: Uint8Array, userId: string) {
            const restored = new Y.Doc();
            Y.applyUpdate(restored, snapshot);

            const connection = await hocuspocus.openDirectConnection(documentId, { userId });

            try {
                const document = connection.document;
                const owner = await db
                    .selectFrom('documents')
                    .select(['workspace_id', 'name'])
                    .where('id', '=', documentId)
                    .executeTakeFirst();

                if (!document || !owner) {
                    return false;
                }

                await insertSnapshot(db, {
                    documentId,
                    workspaceId: owner.workspace_id,
                    name: owner.name,
                    state: Y.encodeStateAsUpdate(document),
                    reason: 'before-restore',
                    createdBy: userId,
                    now: now()
                });
                // A snapshot from before a deleted document was restored names its old id.
                const id = document.getMap('document').get('id');
                if (id !== undefined) restored.getMap('document').set('id', id);
                await connection.transact((live) => restoreContent(live, restored, now()));

                return true;
            } finally {
                await connection.disconnect();
            }
        },
        /** Disconnects everyone from a document, as when it is deleted. */
        closeDocument(documentId: string) {
            hocuspocus.closeConnections(documentId);
        },
        /** Reconnects only this member, so the client refreshes its permissions and document list. */
        async closeMember(workspaceId: string, userId: string) {
            const openIds = [...hocuspocus.documents.keys()];
            if (openIds.length === 0) {
                return;
            }
            const documents = await db
                .selectFrom('documents')
                .select('id')
                .where('workspace_id', '=', workspaceId)
                .where('id', 'in', openIds)
                .execute();
            for (const { id } of documents) {
                for (const connection of hocuspocus.documents.get(id)?.getConnections() ?? []) {
                    if (connection.context.userId !== userId) continue;
                    connection.readOnly = true;
                    connection.close({ code: 4403, reason: 'Access changed' });
                }
            }
        },
        /** Saves every document open here and disconnects everyone. */
        async close() {
            if (closing) {
                return closing;
            }
            closed = true;
            closing = (async () => {
                // Capture states before closing connections may trigger unloads.
                const openDocs = new Map(
                    [...hocuspocus.documents.values()].map((document) => [
                        document.name,
                        Buffer.from(Y.encodeStateAsUpdate(document))
                    ])
                );
                hocuspocus.closeConnections();
                hocuspocus.flushPendingStores();
                for (const client of server.clients) {
                    client.close(1001, 'Server shutting down');
                    setTimeout(() => {
                        if (client.readyState !== client.CLOSED) {
                            client.terminate();
                        }
                    }, 200).unref();
                }
                server.close();
                // Drain in-flight Hocuspocus stores so they neither race nor outlive DB shutdown.
                while (inFlightStores.size > 0) {
                    await Promise.allSettled([...inFlightStores]);
                }
                await Promise.all(
                    [...openDocs.entries()]
                        .filter(([name]) => !savedOnClose.has(name))
                        .map(([name, state]) => saveEncodedState(db, name, state, now()))
                );
            })();

            return closing;
        }
    };
}
