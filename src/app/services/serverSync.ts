import type { DocumentAccess } from '../documentAccess';
import * as Yjs from 'yjs';
import * as Hocuspocus from '@hocuspocus/provider';
import type { Api, ServerRecord, SyncStatus, Transport } from './api';
import type { Document } from '../types';
import type { Collaboration } from './collaboration';
import { createAssetSync, type AssetSync, type AssetSyncSource } from './assetSync';
import { SCHEMA_VERSION } from '../../shared/schemaVersion';
import { TERMS_REQUIRED } from '../../shared/legal';
import { askForTerms } from '../termsCheck';
import { readPeers, type LocalPresence, type Peer } from './presence';
import {
    MAX_UPLOAD_BYTES,
    measureDocument,
    tooLargeMessage,
    type DocumentSizeConfiguration
} from './documentSize';

export { followPresence, presence } from './presence';

/** The close code and query parameter of the server's check of the editor's format. */
const EDITOR_OUTDATED = 4426;

/** The WebSocket close code for a message over the server's limit. */
const MESSAGE_TOO_BIG = 1009;

export interface ServerEvents {
    /** The documents this copy holds. */
    documentIds(): string[];
    /** A document this copy holds, by id. */
    document(documentId: string): Document | undefined;
    /** A document on the server this copy lacks, with its whole state; false when it cannot be read. */
    opened(documentId: string, update: Uint8Array, replace?: boolean): boolean;
    /** A document this copy holds was deleted on the server. */
    deleted(documentId: string): void;
    /** A change the server sent to a document this copy holds. */
    received(documentId: string, update: Uint8Array): void;
    /** `status` may have changed. */
    changed(): void;
    /** Current workspace permissions, before opening or refreshing documents. */
    access?(documents: Record<string, DocumentAccess>): void;
    /**
     * The server serves a newer editor, whose format is `version`, and refuses this
     * copy: it stops syncing until reloaded.
     */
    outdated?(version: number): void;
    /** Who else has a document open changed: their pointers and selections. */
    presence?(documentId: string, peers: Peer[]): void;
    /** Without `bytes`, a document held back as too large is sent again. */
    tooLarge?(documentId: string, bytes?: number, message?: string): void;
}

export interface ServerSyncOptions {
    collaboration: Pick<Collaboration, 'receive' | 'state'>;
    api: Api;
    transport: Transport;
    events: ServerEvents;
    /** The record, or `undefined` before this device first synced the account. */
    record: { load(): ServerRecord | undefined; save(record: ServerRecord): void };
    /**
     * Whether the account whose documents these are is still the one signed in;
     * throws when that cannot be told, as offline.
     */
    signedIn(): Promise<boolean>;
    /** The documents' images, shared with the server as each document changes or links. */
    images?: Omit<AssetSyncSource, 'document'>;
    /** The signed-in account, whose other copies are not shown as other people. */
    self?: string;
    /** `uploadBytes` is capped at what the server takes, `MAX_UPLOAD_BYTES`. */
    sizes: DocumentSizeConfiguration;
}

const union = (ids: string[], more: string[]) => [...new Set([...ids, ...more])];

interface Link {
    doc: Yjs.Doc;
    provider: Hocuspocus.HocuspocusProvider;
    /** Whether this copy holds the document, rather than waiting for its state. */
    held: boolean;
    replace: boolean;
    /** Ends the wait for the document to sync, as when it is closed first. */
    settle(): void;
    synced: boolean;
}

/** How long to wait before trying an unreachable server again, at first and at most. */
const RETRY_FIRST = 1000;
const RETRY_MOST = 30_000;

/** How long changes may go unanswered before the server counts as out of reach. */
const SILENCE_MS = 3000;

/** Changes this copy passes to the server, which the link must not pass back. */
const OUTGOING = Symbol('outgoing');

/**
 * Syncs the documents this copy holds with the server; loaded only when signed
 * in, as is the Hocuspocus provider. Each document syncs over one shared socket
 * through a Yjs document of its own that mirrors the shared one, so changes from
 * the server reach the store through `Collaboration.receive`, merged with this
 * copy's as any other copy's are. The server's document list decides which
 * documents exist: documents made here are created on it, those deleted here are
 * deleted on it, and those it lacks that were not made here were deleted
 * elsewhere. A document made or deleted while the server cannot be reached is
 * sent later. Once another account is signed in, it stops.
 */
export class ServerSync {
    private readonly links = new Map<string, Link>();
    private readonly creations = new Map<string, Promise<void>>();
    /** Documents deleted on this device that the server may still hold. */
    private readonly deletions = new Set<string>();
    /**
     * Documents the server refused or closed, and when to try each again, so one
     * it keeps refusing is asked again ever more rarely rather than at once.
     */
    private readonly refused = new Map<string, number>();
    /** Documents held back as too large to send, with their size. */
    private readonly oversized = new Map<string, number>();
    /** Documents the server does not take, so only this browser has them. */
    private readonly unaccepted = new Set<string>();
    private readonly remeasure = new Map<string, ReturnType<typeof setTimeout>>();
    /** Documents this copy created on the server that have not synced since. */
    private readonly uploading = new Set<string>();
    private socket?: Hocuspocus.HocuspocusProviderWebsocket;
    private connected = false;
    private reachable = true;
    /** Whether the connection was lost and has not come back, though it may be trying. */
    private lost = false;
    private silenceTimer?: ReturnType<typeof setTimeout>;
    /** The changes unanswered when last counted. */
    private unanswered = 0;
    private workspaceId?: string;
    private access: Record<string, DocumentAccess> = {};
    private refreshing?: Promise<void>;
    private refreshAgain = false;
    private retryTimer?: ReturnType<typeof setTimeout>;
    private retryDelay = RETRY_FIRST;
    private stopped = false;
    /**
     * The server serves a newer editor and refused this copy: nothing is sent, but
     * documents made or deleted here are still recorded, for the build that reloads.
     */
    private outdated = false;

    private readonly images?: AssetSync;
    /** What this copy shares of the document it shows, through that document's awareness. */
    private shown: { documentId?: string; local: LocalPresence } = { local: {} };

    constructor(private readonly options: ServerSyncOptions) {
        if (options.images) {
            this.images = createAssetSync(
                { ...options.images, document: options.events.document },
                options.images.server
            );
            options.images.use(this.images);
        }

        const changed = () => this.options.events.changed();
        globalThis.window?.addEventListener('online', changed);
        globalThis.window?.addEventListener('offline', changed);
        this.onDispose(() => {
            globalThis.window?.removeEventListener('online', changed);
            globalThis.window?.removeEventListener('offline', changed);
        });

        // Documents this device held before it first synced the account were made here.
        if (!options.record.load()) {
            options.record.save({ unsent: options.events.documentIds(), deleting: [] });
        }
    }

    get status(): SyncStatus {
        const { Disconnected, Connecting } = Hocuspocus.WebSocketStatus;

        if (
            this.stopped ||
            !this.reachable ||
            this.lost ||
            this.socket?.status === Disconnected ||
            globalThis.navigator?.onLine === false
        ) {
            return 'offline';
        }

        const unsynced = this.unsynced > 0;

        return this.refreshing ||
            unsynced ||
            this.creations.size > 0 ||
            this.deletions.size > 0 ||
            this.socket?.status === Connecting
            ? 'syncing'
            : 'synced';
    }

    /** Documents the person may think are on the server, though it takes none of them. */
    get onlyHere(): string[] {
        const held = new Set(this.options.events.documentIds());

        return [...this.unaccepted].filter((id) => held.has(id));
    }

    /** How many changes the server has not answered yet. */
    private get unsynced() {
        return [...this.links.values()].reduce(
            (count, { provider }) => count + provider.unsyncedChanges,
            0
        );
    }

    /** A cut connection shows only as silence, so changes unanswered for a while mean offline. */
    private listen() {
        const { unsynced } = this;

        // Fewer left means that the server answered, even while new changes keep coming.
        if (unsynced === 0 || unsynced < this.unanswered) {
            clearTimeout(this.silenceTimer);
            this.silenceTimer = undefined;

            if (this.socket?.status === Hocuspocus.WebSocketStatus.Connected) {
                this.lost = false;
            }
        }

        this.unanswered = unsynced;

        if (unsynced > 0) {
            this.silenceTimer ??= setTimeout(() => {
                this.silenceTimer = undefined;
                this.lost = this.unsynced > 0;
                this.options.events.changed();
            }, SILENCE_MS);
        }

        this.options.events.changed();
    }

    /**
     * Follows the server's document list: opens the documents this copy lacks,
     * removes those deleted there, and sends what this copy made or deleted.
     * Resolves once the documents it opens have arrived.
     */
    refresh(): Promise<void> {
        if (this.stopped) {
            return Promise.resolve();
        }

        if (this.refreshing) {
            this.refreshAgain = true;

            return this.refreshing;
        }

        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        this.refreshing = this.follow().finally(() => {
            this.refreshing = undefined;
            this.options.events.changed();

            const held = new Set(this.options.events.documentIds());

            [...this.refused.keys()]
                .filter((documentId) => !held.has(documentId))
                .forEach((documentId) => this.refused.delete(documentId));

            if (!this.reachable || this.refused.size > 0) {
                this.retryLater();
            } else {
                this.retryDelay = RETRY_FIRST;
            }

            if (this.refreshAgain) {
                this.refreshAgain = false;
                void this.refresh();
            }
        });
        this.options.events.changed();

        return this.refreshing;
    }

    /** Creates a document this copy made on the server, then syncs it. */
    created(documentId: string): void {
        if (this.stopped && !this.outdated) {
            return;
        }

        this.change(({ unsent, deleting }) => ({ unsent: union(unsent, [documentId]), deleting }));

        if (!this.outdated) {
            void this.create(documentId);
        }
    }

    /** Deletes a document this copy deleted from the server, which may have it. */
    deleted(documentId: string): void {
        this.unlink(documentId);
        this.fits(documentId);

        if (this.stopped && !this.outdated) {
            return;
        }

        this.change(({ unsent, deleting }) => ({
            unsent: unsent.filter((id) => id !== documentId),
            deleting: union(deleting, [documentId])
        }));

        if (!this.outdated) {
            this.deletions.add(documentId);
            void this.sendDeletion(documentId);
        }
    }

    /** Stops syncing a document another copy on this device deleted. */
    forget(documentId: string): void {
        this.unlink(documentId);
        this.fits(documentId);
    }

    /** Passes a change to the server: this copy's own, or another copy's on this device. */
    send(documentId: string, update: Uint8Array): void {
        if (this.stopped) {
            return;
        }
        const link = this.links.get(documentId);

        // Images go only with a document the server has; one it lacks would refuse them.
        if (link) {
            this.images?.changed(documentId);
        }
        // The server would close the socket every document shares, and again on each reconnect.
        if (link?.held && update.byteLength > this.uploadBytes && this.tooLarge(documentId)) {
            return;
        }

        if (link?.held) {
            Yjs.applyUpdate(link.doc, update, OUTGOING);
        }

        if (this.oversized.has(documentId) && !this.remeasure.has(documentId)) {
            this.remeasure.set(
                documentId,
                setTimeout(() => {
                    this.remeasure.delete(documentId);

                    if (!this.tooLarge(documentId)) {
                        void this.refresh();
                    }
                }, this.options.sizes.remeasureHeldBackMs)
            );
        }
    }

    /**
     * Shares where this copy's pointer is and what it has selected in `documentId`,
     * the document it shows, and nothing in the others it syncs. The server passes on
     * no cleared states, so leaving a document first shares an empty state, which
     * shows nothing; clearing it then stops this copy renewing it every 15 seconds,
     * and the others drop it once it is 30 seconds old.
     */
    present(documentId: string | undefined, local: LocalPresence): void {
        const previous = this.shown.documentId;

        this.shown = { documentId, local };

        if (previous !== documentId && previous !== undefined) {
            const awareness = this.links.get(previous)?.provider.awareness;

            awareness?.setLocalState({});
            awareness?.setLocalState(null);
        }

        if (documentId !== undefined) {
            this.links.get(documentId)?.provider.awareness?.setLocalState(local);
        }
    }

    private cleanups: Array<() => void> = [];

    onDispose(cleanup: () => void): void {
        if (this.stopped) {
            cleanup();

            return;
        }
        this.cleanups.push(cleanup);
    }

    dispose(): void {
        this.stopped = true;
        clearTimeout(this.retryTimer);
        this.retryTimer = undefined;
        clearTimeout(this.silenceTimer);
        this.remeasure.forEach((timer) => clearTimeout(timer));
        this.remeasure.clear();
        this.oversized.clear();
        this.images?.dispose?.();
        this.cleanups.splice(0).forEach((cleanup) => cleanup());
        [...this.links.keys()].forEach((documentId) => this.unlink(documentId));
        this.socket?.destroy();
    }

    /**
     * Refreshes again after a while, waiting longer each time the server still
     * cannot be reached or refuses a document, as while it restarts: its documents
     * close before its socket does, so nothing else would reconnect them.
     */
    private retryLater() {
        if (this.stopped || this.retryTimer || this.refreshing) {
            return;
        }

        this.retryTimer = setTimeout(() => void this.refresh(), this.retryDelay);
        this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MOST);
    }

    private record(): ServerRecord {
        return this.options.record.load() ?? { unsent: [], deleting: [] };
    }

    /** Stops syncing, as the account these documents belong to is no longer signed in. */
    private stop() {
        this.stopped = true;
        this.dispose();
        this.options.events.changed();
    }

    /** Changes the record as the device holds it now, as other copies change it too. */
    private change(update: (record: ServerRecord) => ServerRecord) {
        this.options.record.save(update(this.record()));
    }

    private async follow() {
        const { api, events } = this.options;
        // Taken before the list, so what changes meanwhile waits for the next refresh.
        const held = events.documentIds();
        const { unsent, deleting } = this.record();
        let listed: Set<string>;

        try {
            if (!(await this.options.signedIn())) {
                this.stop();

                return;
            }

            const workspaces = await api.workspaces();
            const lists = await Promise.all(workspaces.map(({ id }) => api.documents(id)));

            listed = new Set(lists.flat().map(({ id }) => id));
            this.workspaceId = workspaces.find(({ kind }) => kind === 'personal')?.id;
            const access = Object.fromEntries(
                workspaces.flatMap((workspace, index) =>
                    lists[index].map(({ id }) => [
                        id,
                        { workspaceId: workspace.id, role: workspace.role, aiOff: !workspace.ai }
                    ])
                )
            );
            events.access?.(access);
            for (const id of this.links.keys()) {
                if (this.access[id] && access[id] && this.access[id].role !== access[id].role)
                    this.unlink(id);
            }
            this.access = access;
            this.reachable = true;
        } catch {
            this.reachable = false;

            return;
        }

        deleting.forEach((documentId) => this.deletions.add(documentId));
        await Promise.all(deleting.map((documentId) => this.sendDeletion(documentId)));

        const current = new Set(events.documentIds());
        const kept = held.filter((id) => current.has(id));
        const gone = kept.filter(
            (id) => !listed.has(id) && !unsent.includes(id) && !this.creations.has(id)
        );

        this.change((record) => ({
            unsent: record.unsent.filter((id) => !listed.has(id)),
            deleting: record.deleting
        }));
        gone.forEach((documentId) => {
            this.unlink(documentId);
            events.deleted(documentId);
        });

        const deletedHere = new Set(this.record().deleting);

        await Promise.all([
            ...kept
                .filter((id) => !gone.includes(id) && !this.oversized.has(id))
                .map((id) => (listed.has(id) ? this.link(id, true) : this.create(id))),
            ...[...listed]
                .filter((id) => !current.has(id) && !deletedHere.has(id))
                .map((id) => this.link(id, false))
        ]);
    }

    private create(documentId: string): Promise<void> {
        const workspaceId = this.workspaceId;
        const pending = this.creations.get(documentId);

        if (pending) {
            return pending;
        }

        // Before the first refresh, which creates what this copy holds.
        if (this.stopped || !workspaceId || this.tooLarge(documentId)) {
            return Promise.resolve();
        }

        const creation = this.options.api
            .createDocument(workspaceId, {
                id: documentId,
                name: this.options.events.document(documentId)?.name ?? ''
            })
            .then(
                (created) => {
                    if (this.stopped) {
                        return;
                    }
                    this.reachable = true;

                    if (!created) {
                        console.warn(`Document ${documentId} is kept only in this browser`);
                        this.unaccepted.add(documentId);

                        return;
                    }

                    this.unaccepted.delete(documentId);
                    this.change(({ unsent, deleting }) => ({
                        unsent: unsent.filter((id) => id !== documentId),
                        deleting
                    }));

                    if (this.options.events.documentIds().includes(documentId)) {
                        this.uploading.add(documentId);

                        return this.link(documentId, true);
                    }
                },
                () => {
                    if (this.stopped) {
                        return;
                    }
                    this.reachable = false;
                    this.retryLater();
                }
            )
            .finally(() => {
                this.creations.delete(documentId);
                this.options.events.changed();
            });

        this.creations.set(documentId, creation);
        this.options.events.changed();

        return creation;
    }

    private async sendDeletion(documentId: string) {
        // A creation still on its way would bring the document back.
        await this.creations.get(documentId);
        if (this.stopped) {
            return;
        }

        try {
            await this.options.api.deleteDocument(documentId);
            if (this.stopped) {
                return;
            }
            this.reachable = true;
            this.deletions.delete(documentId);
            this.change(({ unsent, deleting }) => ({
                unsent,
                deleting: deleting.filter((id) => id !== documentId)
            }));
        } catch {
            if (this.stopped) {
                return;
            }
            this.reachable = false;
            this.retryLater();
        }

        this.options.events.changed();
    }

    /**
     * Syncs a document: one this copy `held` from its whole state, or one it lacks
     * once the server has sent it. Resolves once it syncs or is refused.
     */
    private link(documentId: string, held: boolean): Promise<void> {
        if (
            this.stopped ||
            this.links.has(documentId) ||
            (this.refused.get(documentId) ?? 0) > Date.now()
        ) {
            return Promise.resolve();
        }

        const { collaboration, events } = this.options;
        const replace = this.access[documentId]?.role === 'viewer';
        if (replace) held = false;
        const doc = new Yjs.Doc();

        if (held) {
            Yjs.applyUpdate(doc, collaboration.state(documentId), OUTGOING);
        }

        return new Promise((settle) => {
            const provider = new Hocuspocus.HocuspocusProvider({
                websocketProvider: this.connect(),
                name: documentId,
                document: doc,
                onSynced: () => {
                    link.synced = true;
                    this.uploading.delete(documentId);
                    this.refused.delete(documentId);
                    this.images?.changed(documentId);

                    if (!link.held) {
                        this.arrived(link, documentId);
                    }

                    settle();
                },
                onUnsyncedChanges: () => this.listen(),
                onClose: () => {
                    // The server closed this document alone, as when it was deleted.
                    if (
                        this.links.get(documentId) === link &&
                        this.socket?.status === Hocuspocus.WebSocketStatus.Connected
                    ) {
                        this.leave(documentId);
                    }
                },
                // It may have been deleted, or not be created yet.
                onAuthenticationFailed: () => this.leave(documentId)
            });
            const link: Link = { doc, provider, held, replace, settle, synced: false };
            const { awareness } = provider;

            if (awareness) {
                // Documents this copy does not show share nothing, and are not renewed.
                awareness.setLocalState(
                    this.shown.documentId === documentId ? this.shown.local : null
                );
                awareness.on('change', (changes: Record<string, number[]>) => {
                    const others = Object.values(changes)
                        .flat()
                        .some((clientId) => clientId !== doc.clientID);

                    if (others && this.links.get(documentId) === link) {
                        events.presence?.(
                            documentId,
                            readPeers(awareness.getStates(), doc.clientID, this.options.self ?? '')
                        );
                    }
                });
            }

            doc.on('update', (update: Uint8Array, origin: unknown) => {
                if (origin !== OUTGOING && link.held) {
                    collaboration.receive(documentId, update);
                    events.received(documentId, update);
                }
            });
            this.links.set(documentId, link);
            provider.attach();
        });
    }

    /** Stops syncing a document the server refused or closed, and finds out why. */
    private leave(documentId: string) {
        this.unlink(documentId, true);
        this.refused.set(documentId, Date.now() + this.retryDelay);
        void this.refresh();
    }

    /** Opens a document the server sent, which this copy lacked. */
    private arrived(link: Link, documentId: string) {
        link.held = this.options.events.opened(
            documentId,
            Yjs.encodeStateAsUpdate(link.doc),
            link.replace
        );

        if (!link.held) {
            this.unlink(documentId);
        }
    }

    /**
     * Stops syncing a document. One the server `closed` is not told to close: it
     * would keep that message as the start of a new connection and close the next.
     */
    private unlink(documentId: string, closed = false) {
        const link = this.links.get(documentId);

        if (!link) {
            return;
        }

        this.links.delete(documentId);
        this.uploading.delete(documentId);
        link.settle();
        this.options.events.presence?.(documentId, []);

        if (closed) {
            this.socket?.configuration.providerMap.delete(documentId);
        }

        link.provider.destroy();
        link.doc.destroy();
        this.options.events.changed();
    }

    /** Holds a document back while it is too large to send whole; one not open here fits. */
    private tooLarge(documentId: string): boolean {
        const uploadBytes = this.uploadBytes;
        const bytes =
            measureDocument(() => this.options.collaboration.state(documentId), Yjs, uploadBytes) ??
            0;

        if (bytes <= uploadBytes) {
            this.fits(documentId);

            return false;
        }

        const first = !this.oversized.has(documentId);

        if (this.oversized.get(documentId) !== bytes) {
            this.oversized.set(documentId, bytes);
            this.unlink(documentId);
            this.options.events.tooLarge?.(
                documentId,
                bytes,
                first
                    ? tooLargeMessage(this.options.events.document(documentId)?.name, bytes)
                    : undefined
            );
        }

        return true;
    }

    private get uploadBytes() {
        return Math.min(this.options.sizes.uploadBytes, MAX_UPLOAD_BYTES);
    }

    private fits(documentId: string) {
        clearTimeout(this.remeasure.get(documentId));
        this.remeasure.delete(documentId);

        if (this.oversized.delete(documentId)) {
            this.options.events.tooLarge?.(documentId);
        }
    }

    /**
     * The message the server refused synced a document with something unconfirmed.
     * First uploads are the likely cause; only when none is too large are the others
     * held back, though one the server already holds syncs only what it lacks.
     */
    private holdBackOversized() {
        const pending = [...this.links.entries()]
            .filter(
                ([, { held, synced, provider }]) => held && (!synced || provider.hasUnsyncedChanges)
            )
            .map(([documentId]) => documentId);
        const uploads = pending.filter((documentId) => this.uploading.has(documentId));
        const heldBack = uploads.filter((documentId) => this.tooLarge(documentId));

        if (heldBack.length === 0) {
            pending.forEach((documentId) => this.tooLarge(documentId));
        }
    }

    /** The socket documents share, opened with the first. */
    private connect(): Hocuspocus.HocuspocusProviderWebsocket {
        const url = new URL(this.options.transport.url);

        url.searchParams.set('editor', `${SCHEMA_VERSION}`);
        this.socket ??= new Hocuspocus.HocuspocusProviderWebsocket({
            ...this.options.transport,
            url: url.href,
            onStatus: ({ status }) => {
                if (status === Hocuspocus.WebSocketStatus.Disconnected) {
                    this.lost = true;
                }

                if (status === Hocuspocus.WebSocketStatus.Connected) {
                    this.lost = false;
                }

                this.options.events.changed();
            },
            onClose: ({ event }) => {
                if (event.code === MESSAGE_TOO_BIG) {
                    this.holdBackOversized();
                }

                // The terms changed while this page was open, as when a new version was deployed.
                if (event.code === TERMS_REQUIRED) {
                    askForTerms();
                }

                if (event.code === EDITOR_OUTDATED && !this.stopped) {
                    this.outdated = true;
                    this.stop();
                    this.options.events.outdated?.(Number(event.reason) || SCHEMA_VERSION + 1);
                }
            },
            onConnect: () => {
                // Once connected again, what changed meanwhile is picked up.
                if (this.connected) {
                    void this.refresh();
                }

                this.connected = true;
            }
        });

        return this.socket;
    }
}

/** A cached permission only controls local UI; the server always checks current membership. */
function readDocumentAccess(value: unknown): Record<string, DocumentAccess> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(
        Object.entries(value).filter(([, entry]: [string, unknown]) => {
            if (!entry || typeof entry !== 'object') return false;
            const { role, workspaceId } = entry as Partial<DocumentAccess>;
            return (
                ['viewer', 'editor', 'admin', 'unknown'].includes(role ?? '') &&
                (workspaceId === undefined || typeof workspaceId === 'string')
            );
        })
    );
}

/** Cached server documents remain read-only until their permissions are known. */
export function initialDocumentAccess(
    ids: string[],
    record: ServerRecord | undefined,
    cached: unknown
): Record<string, DocumentAccess> {
    const access = readDocumentAccess(cached);
    return Object.fromEntries(
        ids.map((id) => [
            id,
            access[id] ??
                (!record || record.unsent.includes(id) ? { role: 'admin' } : { role: 'unknown' })
        ])
    );
}
