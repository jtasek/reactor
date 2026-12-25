import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readPreview, PREVIEW_PROTOCOL_VERSION } from '../../src/shared/previewProtocol.ts';
import { noMetrics, type Metrics } from '../metrics.ts';
import type { Db, Log } from '../schema.ts';
import * as repository from '../repositories/prototypeLinks.ts';

const LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const WORKSPACE_SHARE_BYTES = 64 * 1024 * 1024;
const MAX_DOCUMENT_LINKS = 20;
/** A reported start older than this is no first run's, and would skew the measure. */
const OLDEST_START_MS = 365 * 24 * 60 * 60 * 1000;
/** From a minute to a week: a first prototype may be shared in minutes or after days. */
const FIRST_LINK_BUCKETS = [60, 300, 600, 1800, 3600, 7200, 21600, 86400, 604800];
/** Distinct players counted per link; anyone with the link can claim to be a new one. */
const MAX_PLAYERS_PER_LINK = 10_000;
/** Browsers remembered as belonging to one author. */
const MAX_AUTHOR_PLAYERS = 50;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PLAYER = /^[A-Za-z0-9_-]{16,64}$/;

/** How R7's beta measures count prototype sessions and new people. */
export const BETA_MEASURES = {
    /** A player's opens of one link this far apart start a new session. */
    sessionGapMs: 30 * 60 * 1000,
    /** New people count as activated by sharing two screens or more this soon after sign-up. */
    activationMs: 24 * 60 * 60 * 1000,
    /** Weeks `/metrics/beta` reports. */
    weeks: 12
};
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export type ShareProblem = 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID_SNAPSHOT' | 'SHARE_LIMIT';
type Failure = { ok: false; problem: ShareProblem };
const failed = (problem: ShareProblem): Failure => ({ ok: false, problem });

/** Public snapshots are validated render DTOs, never editable document records. */
export function createPrototypeLinkService(
    db: Db,
    {
        metrics = noMetrics,
        log = console,
        now: clock = () => new Date()
    }: { metrics?: Metrics; log?: Pick<Log, 'warn'>; now?: () => Date } = {}
) {
    const published = (result: string) =>
        metrics.count(
            'reactor_prototype_publishes_total',
            'Prototype snapshots published as links, by result.',
            { result }
        );

    /** Locking keeps quota checks and revocations in order with membership changes. */
    async function access(database: Db, actorId: string, documentId: string, lock = true) {
        const document = await repository.documentWorkspace(database, documentId);
        if (!document) {
            return failed('NOT_FOUND');
        }
        if (lock) {
            await repository.lockWorkspace(database, document.workspace_id);
        }
        const role = await repository.workspaceRole(database, actorId, document.workspace_id);
        if (!role) {
            return failed('NOT_FOUND');
        }
        if (role !== 'admin') {
            return failed('FORBIDDEN');
        }
        if (
            !(await (lock
                ? repository.lockDocument(database, documentId)
                : repository.documentExists(database, documentId)))
        ) {
            return failed('NOT_FOUND');
        }

        return { ok: true as const, workspaceId: document.workspace_id };
    }

    async function countPlayer(linkId: string, player: string, byAuthor: boolean, now: Date) {
        if (!(await repository.recordPlayer(db, linkId, player, MAX_PLAYERS_PER_LINK, now))) {
            return;
        }
        const since = new Date(now.getTime() - BETA_MEASURES.sessionGapMs);
        if (await repository.recordSession(db, { linkId, player, byAuthor }, since, now)) {
            metrics.count(
                'reactor_prototype_sessions_total',
                'Sessions of shared prototypes, by who ran them.',
                { by: byAuthor ? 'author' : 'others' }
            );
        }
    }

    async function isAuthorOpen(
        link: { id: string; created_by: string | null; author_claim_hash: string | null },
        player: string | undefined,
        author: unknown
    ) {
        if (!link.created_by) {
            return false;
        }

        const playerHash = player ? tokenHash(`${link.created_by}:${player}`) : undefined;
        if (typeof author === 'string' && TOKEN.test(author) && link.author_claim_hash) {
            const claimed = await repository.consumeAuthorClaim(db, link.id, tokenHash(author));
            if (claimed) {
                if (playerHash) {
                    await repository.recordAuthorPlayer(
                        db,
                        link.created_by,
                        playerHash,
                        MAX_AUTHOR_PLAYERS
                    );
                }

                return true;
            }
        }

        if (!playerHash) {
            return false;
        }

        return repository.isAuthorPlayer(db, link.created_by, playerHash);
    }

    /** Snapshots from another protocol can't be drawn by the deployed runtime. */
    const described = <T extends { version: number }>({ version, ...link }: T) => ({
        ...link,
        outdated: version !== PREVIEW_PROTOCOL_VERSION
    });

    return {
        /** A quick check before the snapshot body is read; `create` checks again. */
        authorize: (actorId: string, documentId: string) => access(db, actorId, documentId, false),
        list: async (actorId: string, documentId: string) => {
            const permitted = await access(db, actorId, documentId, false);
            if (!permitted.ok) {
                return permitted;
            }
            const links = await repository.listLinks(db, documentId, clock());

            return { ok: true as const, links: links.map(described) };
        },
        create: async (actorId: string, documentId: string, body: unknown) => {
            // Check access and validate/serialize the snapshot before acquiring row locks.
            const pre = await access(db, actorId, documentId, false);
            if (!pre.ok) {
                return pre;
            }
            if (
                !body ||
                typeof body !== 'object' ||
                !('name' in body) ||
                typeof body.name !== 'string' ||
                !body.name.trim() ||
                body.name.trim().length > 200 ||
                !('application' in body)
            ) {
                published('invalid');

                return failed('INVALID_SNAPSHOT');
            }
            const id = randomUUID();
            const read = () => {
                try {
                    const application = readPreview(body.application);

                    return application.documentId === documentId && application.screens.length
                        ? application
                        : null;
                } catch {
                    return null;
                }
            };
            const application = read();
            if (!application) {
                published('invalid');

                return failed('INVALID_SNAPSHOT');
            }
            const name = body.name.trim();
            const snapshot = JSON.stringify({
                version: PREVIEW_PROTOCOL_VERSION,
                application: { ...application, documentId: id }
            });
            const size = Buffer.byteLength(snapshot);
            const rawStarted =
                'started' in body && typeof body.started === 'string'
                    ? new Date(body.started)
                    : null;

            return db.transaction().execute(async (tx) => {
                const permitted = await access(tx, actorId, documentId);
                if (!permitted.ok) {
                    return permitted;
                }
                const now = clock();
                await repository.removeExpired(tx, permitted.workspaceId, now);
                const links = await repository.workspaceLinks(tx, permitted.workspaceId);
                if (
                    links.filter((link) => link.document_id === documentId).length >=
                        MAX_DOCUMENT_LINKS ||
                    links.reduce((total, link) => total + link.size, size) > WORKSPACE_SHARE_BYTES
                ) {
                    published('limit');

                    return failed('SHARE_LIMIT');
                }
                const token = randomBytes(32).toString('base64url');
                const authorClaim = randomBytes(32).toString('base64url');
                const link = await repository.insertLink(tx, {
                    id,
                    document_id: documentId,
                    workspace_id: permitted.workspaceId,
                    name,
                    token_hash: tokenHash(token),
                    author_claim_hash: tokenHash(authorClaim),
                    snapshot,
                    version: PREVIEW_PROTOCOL_VERSION,
                    size,
                    expires_at: new Date(now.getTime() + LINK_LIFETIME_MS)
                });
                const startedAt =
                    rawStarted &&
                    rawStarted <= now &&
                    now.getTime() - rawStarted.getTime() <= OLDEST_START_MS
                        ? rawStarted
                        : null;
                await repository.recordShare(tx, {
                    link_id: id,
                    workspace_id: permitted.workspaceId,
                    document_id: documentId,
                    created_by: actorId,
                    screens: application.screens.length,
                    started_at: startedAt
                });
                published('created');
                const person = await repository.sharer(tx, actorId);
                if (person?.shares === 1) {
                    const start = Math.min(
                        person.accountCreatedAt.getTime(),
                        startedAt?.getTime() ?? Infinity
                    );
                    metrics.observe(
                        'reactor_first_shared_link_seconds',
                        "Seconds from a person's start, the earlier of their account's creation and the shared document's, to their first shared link.",
                        Math.max(0, (now.getTime() - start) / 1000),
                        {},
                        FIRST_LINK_BUCKETS
                    );
                }

                return { ok: true as const, link: described(link), token, authorClaim };
            });
        },
        revoke: (actorId: string, documentId: string, id: string) =>
            db.transaction().execute(async (tx) => {
                const permitted = await access(tx, actorId, documentId);
                if (!permitted.ok) {
                    return permitted;
                }
                const removed = await repository.deleteLink(tx, documentId, id);

                return removed ? { ok: true as const } : failed('NOT_FOUND');
            }),
        /** `player` is the id the player's browser keeps, to count distinct players. */
        open: async (
            token: unknown,
            player?: unknown,
            author?: unknown
        ): Promise<{ snapshot: string } | 'OUTDATED' | null> => {
            const opened = (result: string) =>
                metrics.count(
                    'reactor_prototype_opens_total',
                    'Prototype links opened, by result.',
                    { result }
                );
            if (typeof token !== 'string' || !TOKEN.test(token)) {
                opened('missing');

                return null;
            }
            const now = clock();
            const link = await repository.snapshotForToken(db, tokenHash(token), now);
            if (!link) {
                opened('missing');

                return null;
            }
            if (link.version !== PREVIEW_PROTOCOL_VERSION) {
                opened('outdated');

                return 'OUTDATED';
            }
            opened('shown');
            const validPlayer =
                typeof player === 'string' && PLAYER.test(player) ? player : undefined;
            if (validPlayer) {
                const hashed = tokenHash(`${link.id}:${validPlayer}`);
                // Counting must never keep the prototype from opening.
                await isAuthorOpen(link, validPlayer, author)
                    .then((byAuthor) => countPlayer(link.id, hashed, byAuthor, now))
                    .catch((error: unknown) => log.warn(error, 'A player was not counted'));
            }

            return { snapshot: link.snapshot };
        }
    };
}
