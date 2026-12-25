import type { Generated, Kysely } from 'kysely';

/** Roles on a workspace or document, weakest first. */
export const ROLES = ['viewer', 'editor', 'admin'] as const;

export type Role = (typeof ROLES)[number];

/**
 * Why a snapshot was taken: on the hourly schedule, just before a Restore replaced
 * the content, or as the document was deleted.
 */
export type SnapshotReason = 'scheduled' | 'before-restore' | 'deleted';

/** The app's tables, as `migrations.ts` creates them. */
export interface Database {
    workspaces: {
        id: string;
        kind: 'personal' | 'team' | 'organization';
        name: string;
        owner_id: string | null;
        default_role: Role;
        /** Whether its members may use AI; admins turn it off. */
        ai_enabled: Generated<boolean>;
        created_at: Generated<Date>;
    };
    workspace_members: {
        workspace_id: string;
        user_id: string;
        role: Role | null;
    };
    workspace_invitations: {
        id: string;
        workspace_id: string;
        email: string;
        role: 'viewer' | 'editor';
        token_hash: string;
        created_by: string;
        expires_at: Date;
        created_at: Generated<Date>;
        accepted_at: Date | null;
        accepted_by: string | null;
    };
    documents: {
        id: string;
        workspace_id: string;
        name: string;
        created_by: string | null;
        created_at: Generated<Date>;
        updated_at: Generated<Date>;
    };
    document_states: {
        document_id: string;
        state: Buffer;
        updated_at: Generated<Date>;
    };
    assets: {
        hash: string;
        type: string;
        size: number;
        created_at: Generated<Date>;
    };
    asset_blobs: {
        hash: string;
        bytes: Buffer;
        created_at: Generated<Date>;
    };
    document_assets: {
        document_id: string;
        hash: string;
    };
    prototype_links: {
        id: string;
        workspace_id: string;
        document_id: string;
        name: string;
        token_hash: string;
        /** Single-use hash proving the browser that opens the link belongs to its author. */
        author_claim_hash: string | null;
        snapshot: string;
        /** The preview protocol the snapshot was written for. */
        version: number;
        size: number;
        created_at: Generated<Date>;
        expires_at: Date;
    };
    document_snapshots: {
        id: string;
        /** The document's id, which may no longer exist once it is deleted. */
        document_id: string;
        workspace_id: string;
        /** The document's name when the snapshot was taken. */
        name: string;
        /** The document's whole content, as one Yjs update. */
        state: Buffer;
        size: number;
        /** The newest document format that wrote to it. */
        version: number;
        reason: SnapshotReason;
        created_by: string | null;
        created_at: Generated<Date>;
    };
    snapshot_assets: {
        snapshot_id: string;
        hash: string;
    };
    shared_prototypes: {
        /** The link's id, which outlives the link. */
        link_id: string;
        workspace_id: string;
        document_id: string;
        created_by: string | null;
        screens: number;
        /** When the shared document was started, as the editor reports it. */
        started_at: Date | null;
        created_at: Generated<Date>;
    };
    prototype_players: {
        link_id: string;
        /** A hash of the link's id and the id the player's browser keeps. */
        player: string;
        opens: Generated<number>;
        first_opened_at: Generated<Date>;
        last_opened_at: Generated<Date>;
    };
    prototype_sessions: {
        link_id: string;
        /** The same hash as `prototype_players.player`. */
        player: string;
        started_at: Date;
        last_opened_at: Date;
        /** Opened by the person who shared the link. */
        by_author: Generated<boolean>;
    };
    prototype_authors: {
        user_id: string;
        /** Hash of `user_id` and the player id kept by the author's browser. */
        player_hash: string;
        created_at: Generated<Date>;
    };
    ai_requests: {
        id: string;
        workspace_id: string;
        user_id: string;
        document_id: string | null;
        task: string;
        model: string;
        input_tokens: Generated<number>;
        output_tokens: Generated<number>;
        created_at: Generated<Date>;
    };
    feedback: {
        id: string;
        user_id: string;
        message: string;
        /** The editor page's path it was sent from. */
        page: string;
        release: string;
        created_at: Generated<Date>;
    };
}

export type Db = Kysely<Database>;

/** Where the server logs, as `console` or a pino logger. */
export type Log = Pick<Console, 'info' | 'warn' | 'error'>;
