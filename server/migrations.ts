import { sql } from 'kysely';
import { Migrator, type Migration } from 'kysely/migration';
import type { Db } from './schema.ts';

const ROLES = sql`('viewer', 'editor', 'admin')`;

/** The app's tables, next to Better Auth's in the `auth` schema; in order, never edited once released. */
const migrations: Record<string, Migration> = {
    '0001_workspaces': {
        async up(db) {
            await db.schema
                .createTable('workspaces')
                .addColumn('id', 'text', (column) => column.primaryKey())
                .addColumn('kind', 'text', (column) =>
                    column.notNull().check(sql`kind in ('personal', 'team', 'organization')`)
                )
                .addColumn('name', 'text', (column) => column.notNull())
                .addColumn('owner_id', 'text', (column) =>
                    column.references('auth.user.id').onDelete('cascade')
                )
                .addColumn('default_role', 'text', (column) =>
                    column.notNull().check(sql`default_role in ${ROLES}`)
                )
                .addColumn('created_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .execute();
            await db.schema
                .createIndex('workspaces_personal_owner')
                .on('workspaces')
                .column('owner_id')
                .unique()
                .where(sql.ref('kind'), '=', 'personal')
                .execute();
            await db.schema
                .createTable('workspace_members')
                .addColumn('workspace_id', 'text', (column) =>
                    column.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('user_id', 'text', (column) =>
                    column.notNull().references('auth.user.id').onDelete('cascade')
                )
                // Without one, the member has the workspace's default role.
                .addColumn('role', 'text', (column) => column.check(sql`role in ${ROLES}`))
                .addPrimaryKeyConstraint('workspace_members_pkey', ['workspace_id', 'user_id'])
                .execute();
            await db.schema
                .createIndex('workspace_members_user')
                .on('workspace_members')
                .column('user_id')
                .execute();
            await db.schema
                .createTable('documents')
                .addColumn('id', 'text', (column) => column.primaryKey())
                .addColumn('workspace_id', 'text', (column) =>
                    column.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('name', 'text', (column) => column.notNull())
                .addColumn('created_by', 'text', (column) =>
                    column.references('auth.user.id').onDelete('set null')
                )
                .addColumn('created_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .addColumn('updated_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .execute();
            await db.schema
                .createIndex('documents_workspace')
                .on('documents')
                .column('workspace_id')
                .execute();
        }
    },
    '0002_document_states': {
        async up(db) {
            // Each document's shared content, as one Yjs update holding all of it.
            await db.schema
                .createTable('document_states')
                .addColumn('document_id', 'text', (column) =>
                    column.primaryKey().references('documents.id').onDelete('cascade')
                )
                .addColumn('state', 'bytea', (column) => column.notNull())
                .addColumn('updated_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .execute();
        }
    },
    '0003_assets': {
        async up(db) {
            // An image, named by the SHA-256 of its bytes, which are kept apart.
            await db.schema
                .createTable('assets')
                .addColumn('hash', 'text', (column) => column.primaryKey())
                .addColumn('type', 'text', (column) => column.notNull())
                .addColumn('size', 'integer', (column) => column.notNull())
                .addColumn('created_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .execute();
            await db.schema
                .createTable('asset_blobs')
                .addColumn('hash', 'text', (column) => column.primaryKey())
                .addColumn('bytes', 'bytea', (column) => column.notNull())
                .execute();
            // The documents using an image: it is read and counted through them.
            await db.schema
                .createTable('document_assets')
                .addColumn('document_id', 'text', (column) =>
                    column.notNull().references('documents.id').onDelete('cascade')
                )
                .addColumn('hash', 'text', (column) => column.notNull().references('assets.hash'))
                .addPrimaryKeyConstraint('document_assets_pkey', ['document_id', 'hash'])
                .execute();
            await db.schema
                .createIndex('document_assets_hash')
                .on('document_assets')
                .column('hash')
                .execute();
        }
    },
    '0004_asset_blob_times': {
        async up(db) {
            // When bytes were last stored, so a cleanup spares those an upload is linking.
            await db.schema
                .alterTable('asset_blobs')
                .addColumn('created_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .execute();
        }
    },
    '0005_ai_requests': {
        async up(db) {
            // One row per AI request and the tokens it used, counted against each day's limits.
            await db.schema
                .createTable('ai_requests')
                .addColumn('id', 'text', (column) => column.primaryKey())
                .addColumn('workspace_id', 'text', (column) =>
                    column.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('user_id', 'text', (column) =>
                    column.notNull().references('auth.user.id').onDelete('cascade')
                )
                // Kept when the document is deleted, as its requests still count.
                .addColumn('document_id', 'text', (column) =>
                    column.references('documents.id').onDelete('set null')
                )
                .addColumn('task', 'text', (column) => column.notNull())
                .addColumn('model', 'text', (column) => column.notNull())
                .addColumn('input_tokens', 'integer', (column) => column.notNull().defaultTo(0))
                .addColumn('output_tokens', 'integer', (column) => column.notNull().defaultTo(0))
                .addColumn('created_at', 'timestamptz', (column) =>
                    column.notNull().defaultTo(sql`now()`)
                )
                .execute();
            await db.schema
                .createIndex('ai_requests_workspace_time')
                .on('ai_requests')
                .columns(['workspace_id', 'created_at'])
                .execute();
            await db.schema
                .createIndex('ai_requests_user_time')
                .on('ai_requests')
                .columns(['user_id', 'created_at'])
                .execute();
        }
    },
    '0006_workspace_invitations': {
        async up(db) {
            await db.schema
                .createTable('workspace_invitations')
                .addColumn('id', 'text', (c) => c.primaryKey())
                .addColumn('workspace_id', 'text', (c) =>
                    c.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('email', 'text', (c) => c.notNull())
                .addColumn('role', 'text', (c) =>
                    c.notNull().check(sql`role in ('viewer', 'editor')`)
                )
                .addColumn('token_hash', 'text', (c) => c.notNull().unique())
                .addColumn('created_by', 'text', (c) =>
                    c.notNull().references('auth.user.id').onDelete('cascade')
                )
                .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
                .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
                .addColumn('accepted_at', 'timestamptz')
                .addColumn('accepted_by', 'text', (c) =>
                    c.references('auth.user.id').onDelete('set null')
                )
                .execute();
            await db.schema
                .createIndex('workspace_invitations_workspace')
                .on('workspace_invitations')
                .column('workspace_id')
                .execute();
        }
    },
    '0007_prototype_links': {
        async up(db) {
            await db.schema
                .createTable('prototype_links')
                .addColumn('id', 'text', (c) => c.primaryKey())
                .addColumn('workspace_id', 'text', (c) =>
                    c.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('document_id', 'text', (c) =>
                    c.notNull().references('documents.id').onDelete('cascade')
                )
                .addColumn('name', 'text', (c) => c.notNull())
                .addColumn('token_hash', 'text', (c) => c.notNull().unique())
                .addColumn('snapshot', 'text', (c) => c.notNull())
                .addColumn('version', 'integer', (c) => c.notNull())
                .addColumn('size', 'integer', (c) => c.notNull())
                .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
                .addColumn('expires_at', 'timestamptz', (c) => c.notNull())
                .execute();
            await db.schema
                .createIndex('prototype_links_workspace')
                .on('prototype_links')
                .column('workspace_id')
                .execute();
            await db.schema
                .createIndex('prototype_links_document')
                .on('prototype_links')
                .column('document_id')
                .execute();
        }
    },
    '0008_document_snapshots': {
        async up(db) {
            // Earlier states of a document, kept past its deletion, until pruned.
            await db.schema
                .createTable('document_snapshots')
                .addColumn('id', 'text', (c) => c.primaryKey())
                // Not a reference: a deleted document's snapshots are how it is restored.
                .addColumn('document_id', 'text', (c) => c.notNull())
                .addColumn('workspace_id', 'text', (c) =>
                    c.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('name', 'text', (c) => c.notNull())
                .addColumn('state', 'bytea', (c) => c.notNull())
                .addColumn('size', 'integer', (c) => c.notNull())
                .addColumn('version', 'integer', (c) => c.notNull())
                .addColumn('reason', 'text', (c) =>
                    c.notNull().check(sql`reason in ('scheduled', 'before-restore', 'deleted')`)
                )
                .addColumn('created_by', 'text', (c) =>
                    c.references('auth.user.id').onDelete('set null')
                )
                .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
                .execute();
            await db.schema
                .createIndex('document_snapshots_document_time')
                .on('document_snapshots')
                .columns(['document_id', 'created_at'])
                .execute();
            await db.schema
                .createIndex('document_snapshots_workspace')
                .on('document_snapshots')
                .column('workspace_id')
                .execute();
            // The images a deleted document used, spared by the cleanup until it is restored or pruned.
            await db.schema
                .createTable('snapshot_assets')
                .addColumn('snapshot_id', 'text', (c) =>
                    c.notNull().references('document_snapshots.id').onDelete('cascade')
                )
                .addColumn('hash', 'text', (c) => c.notNull().references('assets.hash'))
                .addPrimaryKeyConstraint('snapshot_assets_pkey', ['snapshot_id', 'hash'])
                .execute();
            await db.schema
                .createIndex('snapshot_assets_hash')
                .on('snapshot_assets')
                .column('hash')
                .execute();
        }
    },
    '0009_workspace_ai': {
        async up(db) {
            // Admins may turn AI off for a workspace; it is on until they do.
            await db.schema
                .alterTable('workspaces')
                .addColumn('ai_enabled', 'boolean', (c) => c.notNull().defaultTo(true))
                .execute();
        }
    },
    '0010_prototype_measures': {
        async up(db) {
            // Each link shared, kept after it is revoked or expires, so it is still counted.
            await db.schema
                .createTable('shared_prototypes')
                .addColumn('link_id', 'text', (c) => c.primaryKey())
                .addColumn('workspace_id', 'text', (c) =>
                    c.notNull().references('workspaces.id').onDelete('cascade')
                )
                .addColumn('document_id', 'text', (c) => c.notNull())
                .addColumn('created_by', 'text', (c) =>
                    c.references('auth.user.id').onDelete('set null')
                )
                .addColumn('screens', 'integer', (c) => c.notNull())
                .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
                .execute();
            await db.schema
                .createIndex('shared_prototypes_workspace')
                .on('shared_prototypes')
                .column('workspace_id')
                .execute();
            // Who opened it: a hash of the link and a random id the player's browser keeps.
            await db.schema
                .createTable('prototype_players')
                .addColumn('link_id', 'text', (c) =>
                    c.notNull().references('shared_prototypes.link_id').onDelete('cascade')
                )
                .addColumn('player', 'text', (c) => c.notNull())
                .addColumn('opens', 'integer', (c) => c.notNull().defaultTo(1))
                .addColumn('first_opened_at', 'timestamptz', (c) =>
                    c.notNull().defaultTo(sql`now()`)
                )
                .addColumn('last_opened_at', 'timestamptz', (c) =>
                    c.notNull().defaultTo(sql`now()`)
                )
                .addPrimaryKeyConstraint('prototype_players_pkey', ['link_id', 'player'])
                .execute();
        }
    },
    '0011_first_shared_link': {
        async up(db) {
            // When the shared document was started, as the editor reports it, to measure
            // how long people take to their first shared link.
            await db.schema
                .alterTable('shared_prototypes')
                .addColumn('started_at', 'timestamptz')
                .execute();
        }
    },
    '0012_prototype_sessions': {
        async up(db) {
            // Each run of a shared prototype by one browser, for the weekly beta measures.
            await db.schema
                .createTable('prototype_sessions')
                .addColumn('link_id', 'text', (c) =>
                    c.notNull().references('shared_prototypes.link_id').onDelete('cascade')
                )
                .addColumn('player', 'text', (c) => c.notNull())
                .addColumn('started_at', 'timestamptz', (c) => c.notNull())
                .addColumn('last_opened_at', 'timestamptz', (c) => c.notNull())
                .addColumn('by_author', 'boolean', (c) => c.notNull().defaultTo(false))
                .addPrimaryKeyConstraint('prototype_sessions_pkey', [
                    'link_id',
                    'player',
                    'started_at'
                ])
                .execute();
            await db.schema
                .createIndex('prototype_sessions_started')
                .on('prototype_sessions')
                .column('started_at')
                .execute();
        }
    },
    '0013_feedback': {
        async up(db) {
            // What people send from the editor's Send feedback; deleted with their account.
            await db.schema
                .createTable('feedback')
                .addColumn('id', 'text', (c) => c.primaryKey())
                .addColumn('user_id', 'text', (c) =>
                    c.notNull().references('auth.user.id').onDelete('cascade')
                )
                .addColumn('message', 'text', (c) => c.notNull())
                .addColumn('page', 'text', (c) => c.notNull())
                .addColumn('release', 'text', (c) => c.notNull())
                .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
                .execute();
            await db.schema
                .createIndex('feedback_user_time')
                .on('feedback')
                .columns(['user_id', 'created_at'])
                .execute();
        }
    },
    '0014_performance_indexes': {
        async up(db) {
            await db.schema
                .createIndex('shared_prototypes_creator_time')
                .on('shared_prototypes')
                .columns(['created_by', 'created_at'])
                .execute();
            await db.schema
                .createIndex('prototype_links_expires')
                .on('prototype_links')
                .column('expires_at')
                .execute();
            await db.schema
                .createIndex('document_snapshots_created')
                .on('document_snapshots')
                .column('created_at')
                .execute();
            await db.schema
                .createIndex('document_snapshots_deleted_workspace')
                .on('document_snapshots')
                .columns(['workspace_id', 'document_id', 'created_at'])
                .where(sql.ref('reason'), '=', 'deleted')
                .execute();
            await db.schema
                .createIndex('assets_created')
                .on('assets')
                .column('created_at')
                .execute();
            await db.schema
                .createIndex('asset_blobs_created')
                .on('asset_blobs')
                .column('created_at')
                .execute();
            await db.schema
                .createIndex('workspace_invitations_email')
                .on('workspace_invitations')
                .column('email')
                .execute();
            await db.schema
                .createIndex('feedback_created')
                .on('feedback')
                .column('created_at')
                .execute();
        }
    },
    '0015_prototype_authors': {
        async up(db) {
            // Single-use claim on a link + per-user hashed browser ids so an author's own
            // preview opens are told apart from other people's without cookies on /share.
            await db.schema
                .alterTable('prototype_links')
                .addColumn('author_claim_hash', 'text')
                .execute();
            await db.schema
                .createTable('prototype_authors')
                .addColumn('user_id', 'text', (c) =>
                    c.notNull().references('auth.user.id').onDelete('cascade')
                )
                .addColumn('player_hash', 'text', (c) => c.notNull())
                .addColumn('created_at', 'timestamptz', (c) => c.notNull().defaultTo(sql`now()`))
                .addPrimaryKeyConstraint('prototype_authors_pkey', ['user_id', 'player_hash'])
                .execute();
        }
    }
};

/** Creates or updates the app's tables. */
export async function migrateApp(db: Db) {
    const migrator = new Migrator({ db, provider: { getMigrations: async () => migrations } });
    const { error } = await migrator.migrateToLatest();

    if (error) {
        throw error;
    }
}
