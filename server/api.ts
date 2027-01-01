import {
    prototypeLinks,
    publicPrototypeLinks,
    sendsPrototypeSnapshot,
    type PrototypeOpenLimits
} from './prototypeLinks.ts';
import { createMembers, type AccessChanged } from './members.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import {
    MAX_ASSET_BYTES,
    WORKSPACE_ASSET_BYTES,
    addDocumentAsset,
    assetHash,
    documentAsset,
    documentAssetHashes,
    imageType,
    isAssetHash,
    postgresBlobs,
    type BlobStorage
} from './assets.ts';
import {
    allows,
    createDocument,
    listDocuments,
    ensurePersonalWorkspace,
    MAX_NAME,
    workspaceRole,
    documentAccess,
    documentRole,
    listWorkspaces
} from './workspaces.ts';
import { createAi, sendsAiRequest, type AiLimits } from './ai.ts';
import { createMcp, sendsMcpResponse, type McpOptions } from './mcp.ts';
import { createInvitations } from './invitations.ts';
import { legalAgreement, requireTerms } from './legal.ts';
import { feedbackRoutes } from './feedback.ts';
import {
    deleteDocumentKeepingHistory,
    listDeletedDocuments,
    listSnapshots,
    readSnapshot,
    restoreDeletedDocument
} from './history.ts';
import type { AiProvider } from './aiTasks.ts';
import type { Auth } from './auth.ts';
import { noMetrics, type Metrics } from './metrics.ts';
import type { Db, Log } from './schema.ts';

declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            /** Who is signed in, set once the session is read. */
            userId: string;
            userEmail: string;
            emailVerified: boolean;
            /** The request's logger, where the server logs requests. */
            log?: Log;
        }
    }
}

const refuse = (res: Response, status: number, code: string) => {
    res.status(status).json({ code });
};

/** A document name as given, or undefined when it is not one. */
function parseName(body: { name?: unknown } | undefined) {
    const name = typeof body?.name === 'string' ? body.name.trim() : '';

    return name.length > 0 && name.length <= MAX_NAME ? name : undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

const ASSET = '/documents/:documentId/assets/:hash';

const BYTES = 'application/octet-stream';

/** What the API needs of the document sync to keep and restore documents' history. */
export interface HistorySync {
    /** The document format of the editor served. */
    version(): number;
    /** A document's whole content, including changes not saved yet. */
    currentState(documentId: string): Promise<Uint8Array>;
    /** Restores a document to a whole state, as a new change; false when it is gone. */
    restore(documentId: string, state: Uint8Array, userId: string): Promise<boolean>;
}

/** Whether the request uploads an asset, the one that sends bytes. */
const uploadsAsset = (req: Request) =>
    req.method === 'PUT' && /^\/documents\/[^/]+\/assets\/[^/]+\/?$/i.test(req.path);

/**
 * The app's API, for signed-in users only. A request that changes anything must
 * come from `origin` and send JSON, or an image as bytes, so another site cannot
 * make one with the user's cookie. Workspaces and documents the user may not read are answered as
 * missing, so their existence is not revealed.
 */
export function createApi({
    db,
    auth,
    origin,
    onDeleted = () => {},
    onAccessChanged = async () => {},
    log = console,
    blobs = postgresBlobs(db),
    assetQuota = WORKSPACE_ASSET_BYTES,
    ai,
    mcp,
    previewOrigin,
    prototypeOpenLimits,
    history,
    metrics = noMetrics,
    now = () => new Date()
}: {
    db: Db;
    history: HistorySync;
    metrics?: Metrics;
    /** The time deletions are dated with; a test may move it on. */
    now?: () => Date;
    previewOrigin?: string;
    prototypeOpenLimits?: PrototypeOpenLimits;
    auth: Auth;
    origin: string;
    onDeleted?: (documentId: string) => void;
    onAccessChanged?: AccessChanged;
    log?: Pick<Log, 'warn'>;
    blobs?: BlobStorage;
    /** The bytes of images a workspace's documents may use together. */
    assetQuota?: number;
    /** The provider AI requests go to and the limits on them; without it, AI is off. */
    ai?: { provider: AiProvider; limits?: AiLimits };
    /** Timing overrides for the paired Streamable HTTP MCP server. */
    mcp?: McpOptions;
}) {
    const api = express.Router();
    const mcpServer = createMcp({ db, origin, now, ...mcp });
    api.use(
        publicPrototypeLinks(db, previewOrigin, {
            metrics,
            log,
            now,
            openLimits: prototypeOpenLimits
        })
    );
    api.use(mcpServer.publicRoutes);

    // Only public provider names, so signed-out people see the configured sign-in choices.
    api.get('/sign-in/providers', (_req, res) => {
        res.set('Cache-Control', 'no-store');
        res.json(Object.keys(auth.options.socialProviders ?? {}));
    });

    api.use((req, res, next) => {
        if (req.method === 'GET' || req.method === 'HEAD') {
            return next();
        }

        if (req.headers.origin !== origin) {
            return refuse(res, 403, 'INVALID_ORIGIN');
        }

        const hasBody =
            Number(req.headers['content-length'] ?? 0) > 0 ||
            req.headers['transfer-encoding'] !== undefined;

        if (uploadsAsset(req)) {
            return hasBody && !req.is(BYTES) ? refuse(res, 415, 'BYTES_REQUIRED') : next();
        }

        if (hasBody && !req.is('application/json')) {
            return refuse(res, 415, 'JSON_REQUIRED');
        }

        return next();
    });
    const readJson = express.json({ limit: '16kb' });

    /** The user's role on a document and its workspace, when they may read it. */
    const readableDocument = async (userId: string, documentId: string) => {
        const access = await documentAccess(db, userId, documentId);
        const role = access?.role;
        const workspaceId = allows(role, 'viewer') ? access?.workspaceId : undefined;

        return { role, workspaceId };
    };

    // An AI request, prototype snapshot or MCP tab snapshot reads its larger body once authorized.
    api.use((req, res, next) =>
        sendsAiRequest(req) || sendsPrototypeSnapshot(req) || sendsMcpResponse(req)
            ? next()
            : readJson(req, res, next)
    );
    api.use(async (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });

        if (!session) {
            return refuse(res, 401, 'UNAUTHORIZED');
        }

        req.userId = session.user.id;
        req.userEmail = session.user.email.trim().toLowerCase();
        req.emailVerified = session.user.emailVerified;

        return next();
    });

    api.use(legalAgreement(db));
    api.use(requireTerms(db));
    api.use(prototypeLinks(db, previewOrigin, { metrics, log, now }));
    api.use(feedbackRoutes(db, { metrics, now }));
    api.use(createInvitations(db));
    api.use(
        createMembers(
            db,
            async (workspaceId, userId) => {
                await onAccessChanged(workspaceId, userId);
                await mcpServer.onMemberAccessChanged(workspaceId, userId);
            },
            log
        )
    );
    api.use(mcpServer.tabRoutes);

    api.get('/workspaces', async (req, res) => {
        await ensurePersonalWorkspace(db, req.userId);
        res.json(await listWorkspaces(db, req.userId));
    });

    api.put('/workspaces/:workspaceId/name', async (req, res) => {
        const role = await workspaceRole(db, req.userId, req.params.workspaceId);
        const name = parseName(req.body);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'admin')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        if (!name) {
            return refuse(res, 400, 'INVALID_NAME');
        }

        await db
            .updateTable('workspaces')
            .set({ name })
            .where('id', '=', req.params.workspaceId)
            .execute();
        res.status(204).end();
    });

    // Admins turn AI on or off for everyone in the workspace; the gateway checks it on every request.
    api.put('/workspaces/:workspaceId/ai', async (req, res) => {
        const role = await workspaceRole(db, req.userId, req.params.workspaceId);
        const enabled: unknown = req.body?.enabled;

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'admin')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        if (typeof enabled !== 'boolean') {
            return refuse(res, 400, 'INVALID_BODY');
        }

        await db
            .updateTable('workspaces')
            .set({ ai_enabled: enabled })
            .where('id', '=', req.params.workspaceId)
            .execute();
        mcpServer.onWorkspaceAiChanged(req.params.workspaceId, enabled);
        res.status(204).end();
    });

    api.get('/workspaces/:workspaceId/documents', async (req, res) => {
        const role = await workspaceRole(db, req.userId, req.params.workspaceId);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        res.json(await listDocuments(db, req.params.workspaceId));
    });

    api.post('/workspaces/:workspaceId/documents', async (req, res) => {
        const role = await workspaceRole(db, req.userId, req.params.workspaceId);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'editor')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        const name = parseName(req.body);
        // Chosen by the client, so a document created offline keeps its id.
        const id = req.body?.id;

        if (!name) {
            return refuse(res, 400, 'INVALID_NAME');
        }

        if (id !== undefined && !isUuid(id)) {
            return refuse(res, 400, 'INVALID_ID');
        }

        const result = await createDocument(db, {
            id,
            workspaceId: req.params.workspaceId,
            name,
            userId: req.userId
        });

        if ('conflict' in result) {
            return refuse(res, 409, 'ID_TAKEN');
        }

        res.status(result.created ? 201 : 200).json(result.document);
    });

    api.delete('/documents/:documentId', async (req, res) => {
        const role = await documentRole(db, req.userId, req.params.documentId);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'admin')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        const state = await history.currentState(req.params.documentId);

        await deleteDocumentKeepingHistory(db, {
            documentId: req.params.documentId,
            state,
            userId: req.userId,
            now: now()
        });
        mcpServer.onDocumentDeleted(req.params.documentId);
        onDeleted(req.params.documentId);

        res.status(204).end();
    });

    // The document's earlier states, for anyone who can read it.
    api.get('/documents/:documentId/history', async (req, res) => {
        const { workspaceId } = await readableDocument(req.userId, req.params.documentId);

        if (!workspaceId) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        const version = history.version();
        const snapshots = await listSnapshots(db, req.params.documentId, workspaceId);

        res.set('Cache-Control', 'no-store');
        res.json(
            snapshots.map((snapshot) => ({ ...snapshot, restorable: snapshot.version <= version }))
        );
    });

    // A snapshot's content, as one Yjs update, to show before restoring it.
    api.get('/documents/:documentId/history/:snapshotId', async (req, res) => {
        const { workspaceId } = await readableDocument(req.userId, req.params.documentId);
        const snapshot =
            workspaceId &&
            (await readSnapshot(db, req.params.documentId, workspaceId, req.params.snapshotId));

        if (!snapshot) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        res.set({ 'Content-Type': BYTES, 'Cache-Control': 'private, no-store' });
        res.end(snapshot.state);
    });

    // Restores the document to a snapshot, as a change everyone with it open receives.
    api.post('/documents/:documentId/history/:snapshotId/restore', async (req, res) => {
        const { role, workspaceId } = await readableDocument(req.userId, req.params.documentId);

        if (!workspaceId) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'editor')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        const snapshot = await readSnapshot(
            db,
            req.params.documentId,
            workspaceId,
            req.params.snapshotId
        );

        if (!snapshot) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        // Written by a newer release than the one served, as after a rollback.
        if (snapshot.version > history.version()) {
            return refuse(res, 409, 'NEWER_FORMAT');
        }

        const restored = await history.restore(
            req.params.documentId,
            new Uint8Array(snapshot.state),
            req.userId
        );

        if (!restored) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        res.status(204).end();
    });

    // Deleted documents, which only admins could delete, so only they see and restore them.
    api.get('/workspaces/:workspaceId/deleted-documents', async (req, res) => {
        const role = await workspaceRole(db, req.userId, req.params.workspaceId);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'admin')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        res.set('Cache-Control', 'no-store');
        res.json(await listDeletedDocuments(db, req.params.workspaceId));
    });

    api.post('/workspaces/:workspaceId/deleted-documents/:documentId/restore', async (req, res) => {
        const role = await workspaceRole(db, req.userId, req.params.workspaceId);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        if (!allows(role, 'admin')) {
            return refuse(res, 403, 'FORBIDDEN');
        }

        const document = await restoreDeletedDocument(db, {
            workspaceId: req.params.workspaceId,
            documentId: req.params.documentId,
            userId: req.userId
        });

        if (!document) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        res.status(201).json(document);
    });

    api.put(
        ASSET,
        async (req, res, next) => {
            const role = isAssetHash(req.params.hash)
                ? await documentRole(db, req.userId, req.params.documentId)
                : undefined;

            if (!allows(role, 'viewer')) {
                return refuse(res, 404, 'NOT_FOUND');
            }

            if (!allows(role, 'editor')) {
                return refuse(res, 403, 'FORBIDDEN');
            }

            return next();
        },
        // Read only once the user may upload, so nobody else makes the server hold bytes.
        express.raw({ type: BYTES, limit: MAX_ASSET_BYTES }),
        async (req, res) => {
            const bytes: unknown = req.body;
            const type = Buffer.isBuffer(bytes) ? imageType(bytes) : null;

            if (!Buffer.isBuffer(bytes) || !type) {
                return refuse(res, 400, 'INVALID_IMAGE');
            }

            if (assetHash(bytes) !== req.params.hash) {
                return refuse(res, 400, 'HASH_MISMATCH');
            }

            const added = await addDocumentAsset(db, blobs, {
                documentId: req.params.documentId,
                hash: req.params.hash,
                type,
                bytes,
                quota: assetQuota
            });

            switch (added) {
                case 'added':
                    return res.status(201).end();
                case 'alreadyThere':
                    return res.status(200).end();
                case 'overQuota':
                    return refuse(res, 413, 'QUOTA_EXCEEDED');
                case 'noDocument':
                    return refuse(res, 404, 'NOT_FOUND');
            }
        }
    );

    api.get('/documents/:documentId/assets', async (req, res) => {
        const role = await documentRole(db, req.userId, req.params.documentId);

        if (!allows(role, 'viewer')) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        res.json(await documentAssetHashes(db, req.params.documentId));
    });

    api.get(ASSET, async (req, res) => {
        // Asked only whether the image is kept, the server does not read its bytes.
        const head = req.method === 'HEAD';
        const role = await documentRole(db, req.userId, req.params.documentId);
        const asset = allows(role, 'viewer')
            ? await documentAsset(db, blobs, req.params.documentId, req.params.hash, !head)
            : undefined;

        if (!asset) {
            return refuse(res, 404, 'NOT_FOUND');
        }

        // Named by its content, an image never changes; it is shown as an image only.
        res.set({
            'Content-Type': asset.type,
            'Cache-Control': 'private, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff'
        });
        res.end(head ? undefined : asset.bytes);
    });

    if (ai) {
        api.use('/ai', createAi({ db, metrics, ...ai }));
    }

    api.use(
        (error: Error & { status?: number }, req: Request, res: Response, next: NextFunction) => {
            if (res.headersSent) {
                (req.log ?? console).error(error);
                next(error);

                return;
            }
            const status = error.status ?? 500;

            // The body parser marks a request at fault with its 4xx status.
            if (status >= 400 && status < 500) {
                return refuse(res, status, 'INVALID_BODY');
            }

            (req.log ?? console).error(error);

            refuse(res, 500, 'INTERNAL');
        }
    );

    return api;
}
