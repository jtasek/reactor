import { snapshot as json } from 'src/store';
import type * as Yjs from 'yjs';
import type { Document, UndoHistory } from '../types';
import type { Provenance } from '../operations';
import {
    COLLECTIONS,
    RUNTIME_FIELDS,
    readDocumentFields,
    orUndefined,
    readEntity,
    SCHEMA_VERSION,
    withoutDanglingReferences,
    type Collection,
    type DocumentFields,
    type Exists,
    type SavedEntities
} from './documentStorage';

/** A view of an entity or of the document's fields, and which of its fields the store lacks. */
export interface ViewChange<T> {
    view: T;
    changed: string[];
    /** What the store held before, when it held the entity. */
    previous?: T;
}

/** Each collection's entities that change, by id; `null` removes an entity. */
export type EntityChanges = {
    [C in Collection]: Record<string, ViewChange<SavedEntities[C]> | null>;
};

/** Changes that bring the store in line with the shared document. */
export interface RemoteChanges {
    documentId: string;
    fields?: ViewChange<DocumentFields>;
    entities: EntityChanges;
    /**
     * Other copies' changes to entities this copy changed and has not shared yet, as
     * they were before merging with this copy's changes, which may override them.
     */
    unwritten?: Partial<EntityChanges>;
    /** Whether they come from this copy's own undo or redo. */
    own?: boolean;
}

interface Mutation {
    path: string;
    delimiter: string;
    hasChangedValue: boolean;
}

export interface CollaborationOptions {
    /** The store's document, whose changes are shared. */
    getDocument(documentId: string): Document | undefined;
    /** Applies changes from the shared document, as one action. */
    applyRemoteChanges(changes: RemoteChanges): void;
    /** Reports every store mutation, to find the changes this copy makes. */
    addMutationListener(listener: (mutation: Mutation) => void): () => void;
    /** Records a local edit once its durable content changes, before that change is shared. */
    documentChanged?(documentId: string): void;
    /** Sends this copy's changes to the other copies. */
    sendUpdate?(documentId: string, update: Uint8Array): void;
    /** Reports what this copy can undo and redo of a document, whenever that changes. */
    historyChanged?(documentId: string, history: UndoHistory): void;
    /**
     * The document format this copy reads and writes; `SCHEMA_VERSION` unless a test
     * stands in for an older or newer editor.
     */
    version?: number;
    /**
     * Reports that a newer editor changed a document, which this copy may only read
     * from now on: `editableFrom` is the lowest version that may edit it. Without it,
     * the newer marks are gone and this copy may edit again.
     */
    outdated?(documentId: string, editableFrom?: number): void;
}

type YEntity = Yjs.Map<unknown>;
type Views = { [C in Collection]: Map<string, SavedEntities[C]> };
type Reads = { [C in Collection]: Map<string, SavedEntities[C] | null> };

/** An entity, or one of its fields, restored when a held edit is canceled. */
export type RestoredEntity = [collection: Collection, id: string, field?: string];

interface Changes {
    fields: boolean;
    entities: Map<Collection, Set<string>>;
    /** Shapes and components that appeared, disappeared or changed validity. */
    referenced: Set<string>;
    /** Whether this copy's own undo or redo made them. */
    own?: boolean;
}

interface Binding {
    doc: Yjs.Doc;
    fields: Yjs.Map<unknown>;
    /** The document formats of the editors that wrote to it, as keys; outside undo. */
    versions: Yjs.Map<unknown>;
    /** The lowest version that may edit the document, once it is above this copy's. */
    outdated?: number;
    tables: Record<Collection, Yjs.Map<unknown>>;
    /** Store changes not yet written to the shared document. */
    local: Changes;
    /** Shared changes not yet applied to the store. */
    remote: Changes;
    /**
     * What the store holds of each shared entity and of the document's fields, in
     * durable form: writes send only what differs from it, and reads apply only what
     * differs from it.
     */
    views: Views;
    fieldsView?: DocumentFields;
    /** Entities left out of the store because they failed validation. */
    invalid: Record<Collection, Set<string>>;
    /** Changes to entities this copy has not shared, from the update being received. */
    unwritten?: Partial<EntityChanges>;
    /** Edits written to merge an update during a hold, which are dated only on commit. */
    deferred: Array<[collection: Collection | 'document', id: string, path: string[]]>;
    /** Undoes and redoes this copy's changes to the entities, never other copies'. */
    history?: Yjs.UndoManager;
    /** Who made the batch the next write holds, which is an undo step of its own. */
    batch?: Provenance;
}

const LOCAL = Symbol('local change');
/** Moves Light/Dark colors into a Theme dimension: shared, but never undone. */
const MIGRATION = Symbol('migration');
const PERSON: Provenance = { kind: 'person' };
/** This copy's changes this close together, as typing into a field, undo as one. */
const UNDO_MERGE_MS = 500;
const MEMBERS = 'shapesIds';
/**
 * The shared map whose keys are the document formats of the editors that wrote to the
 * document. The newest is the lowest that may edit it; an older copy only reads. Each
 * format has a key of its own, so an older copy writing at the same time never hides it.
 */
const VERSIONS = 'versions';
/** Where the server marks a restore of the document (see server/restoreContent.ts). */
const RESTORES = 'restores';
const isLocalOnly = (field: string) =>
    RUNTIME_FIELDS.has(field) || field === 'camera' || field === 'shapesIds';
/** Document fields whose changes are shared and saved but do not date the document. */
const UNDATED_FIELDS = new Set(['tagTones', 'deleted']);
/** Collections whose shared form can differ from what this copy wrote, as by members it hides. */
const REFERRING = new Set<Collection>(['groups', 'components']);
/** Collections other entities refer to. */
const REFERABLE = new Set<Collection>(['shapes', 'components', 'variables', 'frames', 'layers']);

const isCollection = (value: string): value is Collection =>
    COLLECTIONS.some((collection) => collection === value);

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isEmpty = (value: object | undefined) => !value || Object.keys(value).length === 0;

const perCollection = <T>(create: (collection: Collection) => T) =>
    Object.fromEntries(COLLECTIONS.map((collection) => [collection, create(collection)])) as Record<
        Collection,
        T
    >;

const noChanges = (): Changes => ({ fields: false, entities: new Map(), referenced: new Set() });

const touch = (changes: Changes, collection: Collection, id: string) => {
    const ids = changes.entities.get(collection) ?? new Set<string>();

    ids.add(id);
    changes.entities.set(collection, ids);
};

export const sameJsonValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The fields that differ between two durable values. */
const changedFields = (previous: object, next: object) =>
    [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(
        (key) => !sameJsonValue(Reflect.get(previous, key), Reflect.get(next, key))
    );

/** Tracks the nested fields that merge independently, such as position.x and position.y. */
const changedFieldPaths = (previous: object, next: object): string[][] =>
    changedFields(previous, next).flatMap((key) => {
        const before: unknown = Reflect.get(previous, key);
        const after: unknown = Reflect.get(next, key);

        if (isRecord(before) && isRecord(after)) {
            return changedFieldPaths(before, after).map((path) => [key, ...path]);
        }

        return [[key]];
    });

const valueAtPath = (value: unknown, path: string[]) =>
    path.reduce<unknown>((current, key) => (isRecord(current) ? current[key] : undefined), value);

/** Whether a table holds an entity, as reading a document sees it: a Screen view is no frame. */
function existsIn(yjs: typeof Yjs, table: Yjs.Map<unknown>, collection: Collection, id: string) {
    const entity = table.get(id);

    if (entity === undefined) {
        return false;
    }

    return collection !== 'frames' || !(entity instanceof yjs.Map && entity.get('kind') === 'view');
}

/** Removes the members `previous` has and `next` lacks, wherever they are, and appends new ones. */
function writeMembers(members: Yjs.Array<unknown>, next: string[], previous: unknown[]) {
    const items = members.toArray();
    const known = new Set(previous);
    const kept = new Set<unknown>(next);

    for (let index = items.length - 1; index >= 0; index--) {
        if (known.has(items[index]) && !kept.has(items[index])) {
            members.delete(index);
        }
    }

    const present = new Set(items);
    const added = next.filter((id) => !known.has(id) && !present.has(id));

    if (added.length > 0) {
        members.push(added);
    }
}

/**
 * Shares documents between copies of the editor through Yjs, which it loads on
 * `initialize`. The store stays the app's state: this copy's changes are written to
 * the Yjs document once the task's actions end, and the shared document's changes
 * reach the store through `applyRemoteChanges`. Every copy shows the same merged
 * content: entities that fail validation are left out, and references to missing
 * shapes and components are dropped as deleting them would, without writing these
 * repairs back. Objects merge field by field and member lists member by member.
 */
export class Collaboration {
    private yjs?: typeof Yjs;
    private migrateDocument?: typeof import('./collaborationMigration').migrateDocument;
    private options?: CollaborationOptions;
    private stopListening?: () => void;
    private readonly bindings = new Map<string, Binding>();
    private applyingRemote = false;
    private writing = false;
    private flushQueued = false;
    private paused = false;
    /** The document format this copy writes. */
    private version = SCHEMA_VERSION;
    /** Who made each undo step that holds a batch; the person made the others. */
    private readonly authors = new WeakMap<object, Provenance>();

    /** `undoMergeMs`: how close together this copy's changes are to undo as one. */
    constructor(private readonly undoMergeMs = UNDO_MERGE_MS) {}

    async initialize(options: CollaborationOptions): Promise<void> {
        const [yjs, migration] = await Promise.all([
            import('yjs'),
            import('./collaborationMigration')
        ]);
        this.yjs = yjs;
        this.migrateDocument = migration.migrateDocument;
        this.options = options;
        this.version = options.version ?? SCHEMA_VERSION;
        this.stopListening = options.addMutationListener((mutation) => this.record(mutation));
    }

    /**
     * Starts sharing a document the store holds. With `update`, a state saved or
     * sent by another copy, the store's document is brought in line with it;
     * without, the store's document is the starting state. A document already
     * shared keeps its Yjs document, and `update` is merged into it.
     */
    open(documentId: string, update?: Uint8Array): void {
        const { yjs, options } = this.ready();

        if (!options.getDocument(documentId)) {
            throw new Error(`Document ${documentId} is not in the store`);
        }

        if (this.bindings.has(documentId)) {
            if (update) {
                this.receive(documentId, update);
            }

            return;
        }

        const doc = new yjs.Doc();
        const binding: Binding = {
            doc,
            fields: doc.getMap('document'),
            versions: doc.getMap(VERSIONS),
            tables: perCollection((collection) => doc.getMap(collection)),
            local: noChanges(),
            remote: noChanges(),
            deferred: [],
            views: perCollection(() => new Map()),
            invalid: perCollection(() => new Set())
        };

        this.bindings.set(documentId, binding);

        if (update) {
            yjs.applyUpdate(doc, update);
            const beforeMigration = yjs.encodeStateVector(doc);
            const migrated = !this.outdated(documentId, binding) && this.migrate(binding);
            this.observe(documentId, binding);
            this.everything(documentId, binding, binding.remote);
            this.applyRemote(documentId, binding);
            this.track(documentId, binding);
            if (migrated) {
                options.sendUpdate?.(documentId, yjs.encodeStateAsUpdate(doc, beforeMigration));
            }

            return;
        }

        this.observe(documentId, binding);
        this.everything(documentId, binding, binding.local);
        this.write(documentId, binding, false);
        this.track(documentId, binding);
    }

    /**
     * Applies an update another copy sent. This copy's pending changes are written
     * first, even when paused, so the update merges with them; while paused, what
     * the update changes of them before that merge is passed on too.
     */
    receive(documentId: string, update: Uint8Array): void {
        const binding = this.bindings.get(documentId);

        if (!binding) {
            return;
        }

        const unwritten = this.paused ? this.unwrittenChanges(binding, update) : undefined;

        this.write(documentId, binding);
        binding.unwritten = unwritten;
        this.ready().yjs.applyUpdate(binding.doc, update);
        binding.unwritten = undefined;
        // A copy from before dimensions, or the server, can still send Light/Dark colors.
        void (this.outdated(documentId, binding) || this.migrate(binding));
    }

    /**
     * Whether a newer editor changed the document, so this copy, which may drop or
     * misread what it wrote, must not write to it. Reported when that changes: the
     * server drops marks newer than the release it serves, as after a rollback.
     */
    private outdated(documentId: string, binding: Binding): boolean {
        const newest = Math.max(...[...binding.versions.keys()].map((key) => +key || 0));
        const outdated = newest > this.version ? newest : undefined;

        if (outdated !== binding.outdated) {
            binding.outdated = outdated;
            // Nothing this copy did may be undone over the newer copy's changes.
            binding.history?.clear();
            this.options?.outdated?.(documentId, outdated);
        }

        return !!outdated;
    }

    /** Migrations load with Yjs, before any document is opened. */
    private migrate(binding: Binding): boolean {
        const { yjs, migrate } = this.ready();

        return migrate(binding, yjs, MIGRATION, (entity, value) => this.writeValues(entity, value));
    }

    /** Ids of the documents shared here. */
    documentIds(): string[] {
        return [...this.bindings.keys()];
    }

    /** What this copy has seen of a document, so another copy can send what it lacks. */
    stateVector(documentId: string): Uint8Array {
        return this.ready().yjs.encodeStateVector(this.bindingOf(documentId).doc);
    }

    /**
     * What a copy that has seen `stateVector` lacks of a document. Changes held by
     * `pause` are left out until `resume`.
     */
    missing(documentId: string, stateVector: Uint8Array): Uint8Array {
        const binding = this.bindingOf(documentId);

        this.flush();

        return this.ready().yjs.encodeStateAsUpdate(binding.doc, stateVector);
    }

    /**
     * The document's whole state, to start another copy or to save. Changes held
     * by `pause` are left out until `resume`.
     */
    state(documentId: string): Uint8Array {
        const binding = this.bindingOf(documentId);

        this.flush();

        return this.ready().yjs.encodeStateAsUpdate(binding.doc);
    }

    /** One update holding everything `updates` hold, as saved updates are compacted. */
    merge(updates: Uint8Array[]): Uint8Array {
        return this.ready().yjs.mergeUpdates(updates);
    }

    /** Stops sharing a document, after writing its pending changes. */
    close(documentId: string): void {
        const binding = this.bindings.get(documentId);

        if (!binding) {
            return;
        }

        this.write(documentId, binding);
        binding.doc.destroy();
        this.bindings.delete(documentId);
    }

    dispose(): void {
        this.stopListening?.();
        [...this.bindings.keys()].forEach((documentId) => this.close(documentId));
    }

    /**
     * Holds this copy's changes, as during a drag, so its result is shared rather
     * than every step. An update received meanwhile still merges with them.
     */
    pause(): void {
        this.paused = true;
    }

    /** Shares held changes, excluding a canceled edit's restorations from its date. */
    resume(canceled?: { documentId: string; restored: RestoredEntity[] }): void {
        if (canceled) {
            const binding = this.bindings.get(canceled.documentId);

            if (binding) {
                this.write(canceled.documentId, binding);
                const restored = new Set(canceled.restored.map((entity) => JSON.stringify(entity)));

                binding.deferred = binding.deferred.filter(
                    ([collection, id, path]) =>
                        !restored.has(JSON.stringify([collection, id])) &&
                        !restored.has(JSON.stringify([collection, id, path[0]]))
                );
            }
        }

        this.paused = false;
        this.queueFlush();
    }

    /**
     * Undoes this copy's last change to a document, leaving other copies' changes as
     * they are. Pending changes are written first, so they are the change undone;
     * nothing is undone while changes are held.
     */
    undo(documentId: string): void {
        this.step(documentId, (history) => history.undo());
    }

    /** Redoes the change this copy last undid in a document, as `undo` undoes it. */
    redo(documentId: string): void {
        this.step(documentId, (history) => history.redo());
    }

    /**
     * Makes the changes written next to a document one undo step of their own, made
     * by `by`. While changes are held, they join the held step instead.
     */
    startBatch(documentId: string, by: Provenance): void {
        const binding = this.bindings.get(documentId);

        if (!binding?.history || this.paused) {
            return;
        }

        this.write(documentId, binding);
        binding.history.stopCapturing();
        binding.batch = by;
        this.queueFlush();
    }

    /** Who made each change this copy can undo in a document, oldest first. */
    undoAuthors(documentId: string): Provenance[] {
        const history = this.bindings.get(documentId)?.history;

        return history?.undoStack.map((step) => this.authors.get(step) ?? PERSON) ?? [];
    }

    /** Writes this copy's pending changes, one Yjs transaction per document, unless paused. */
    flush(): void {
        if (this.writing) {
            return;
        }
        this.flushQueued = false;

        if (this.paused) {
            return;
        }

        this.bindings.forEach((binding, documentId) => this.write(documentId, binding));
    }

    private ready() {
        const { yjs, options, migrateDocument: migrate } = this;

        if (!yjs || !options || !migrate) {
            throw new Error('Collaboration is not initialized');
        }

        return { yjs, options, migrate };
    }

    private bindingOf(documentId: string): Binding {
        const binding = this.bindings.get(documentId);

        if (!binding) {
            throw new Error(`Document ${documentId} is not shared`);
        }

        return binding;
    }

    /** Records this copy's changes to a document's entities from now on, to undo them. */
    private track(documentId: string, binding: Binding) {
        const { yjs, options } = this.ready();
        const history = new yjs.UndoManager(Object.values(binding.tables), {
            captureTimeout: this.undoMergeMs,
            trackedOrigins: new Set([LOCAL])
        });
        const report = () =>
            options.historyChanged?.(documentId, {
                canUndo: history.canUndo(),
                canRedo: history.canRedo()
            });

        history.on('stack-item-added', ({ stackItem, type }) => {
            if (type === 'undo' && binding.batch) {
                this.authors.set(stackItem, binding.batch);
            }
            report();
        });
        // Undoing a step adds a new one to redo it, and redoing adds one to undo it again.
        history.on('stack-item-popped', ({ stackItem, type }) => {
            const author = this.authors.get(stackItem);
            const added = (type === 'undo' ? history.redoStack : history.undoStack).at(-1);

            if (author && added) {
                this.authors.set(added, author);
            }
            report();
        });
        history.on('stack-cleared', report);
        binding.history = history;
    }

    /** Undoes or redoes a change, sharing and dating it as this copy's edit. */
    private step(documentId: string, apply: (history: Yjs.UndoManager) => unknown) {
        const binding = this.bindings.get(documentId);

        if (!binding?.history || this.paused) {
            return;
        }

        this.write(documentId, binding);

        if (!apply(binding.history)) {
            return;
        }

        this.ready().options.documentChanged?.(documentId);
        this.write(documentId, binding, false);
    }

    private record({ path, delimiter, hasChangedValue }: Mutation) {
        if (this.applyingRemote || !hasChangedValue) {
            return;
        }

        const [root, documentId, field, entityId, entityField] = path.split(delimiter);

        if (root !== 'documents' || documentId === undefined) {
            return;
        }

        const binding = this.bindings.get(documentId);

        if (binding && this.localChange(documentId, binding, field, entityId, entityField)) {
            this.queueFlush();
        }
    }

    private queueFlush() {
        if (!this.flushQueued) {
            this.flushQueued = true;
            queueMicrotask(() => this.flush());
        }
    }

    /** Notes a store change to share; without a field, the whole document changed. */
    private localChange(
        documentId: string,
        binding: Binding,
        field?: string,
        entityId?: string,
        entityField?: string
    ): boolean {
        if (field === undefined) {
            this.everything(documentId, binding, binding.local);

            return true;
        }

        if (!isCollection(field)) {
            if (isLocalOnly(field)) {
                return false;
            }

            binding.local.fields = true;

            return true;
        }

        if (entityId === undefined) {
            this.idsOf(documentId, binding, field).forEach((id) => touch(binding.local, field, id));

            return true;
        }

        if (entityField !== undefined && RUNTIME_FIELDS.has(entityField)) {
            return false;
        }

        touch(binding.local, field, entityId);

        return true;
    }

    /** Ids of a collection's entities in the store or in the Yjs document. */
    private idsOf(documentId: string, binding: Binding, collection: Collection): Set<string> {
        const document = this.ready().options.getDocument(documentId);

        return new Set([
            ...binding.tables[collection].keys(),
            ...Object.keys(document?.[collection] ?? {})
        ]);
    }

    private everything(documentId: string, binding: Binding, changes: Changes) {
        changes.fields = true;

        for (const collection of COLLECTIONS) {
            this.idsOf(documentId, binding, collection).forEach((id) =>
                touch(changes, collection, id)
            );
        }
    }

    /** Writes the store's pending changes to the shared document, in one transaction. */
    private write(documentId: string, binding: Binding, dateEdit = true) {
        if (this.writing) {
            return;
        }
        const { local } = binding;
        const heldEdit = binding.deferred.length > 0;

        if (!local.fields && local.entities.size === 0 && (this.paused || !heldEdit)) {
            if (!this.paused && binding.batch) {
                binding.batch = undefined;
            }

            return;
        }

        binding.local = noChanges();

        // What an older copy writes over a newer one's is never shared; reloading shows the newer.
        if (binding.outdated) {
            binding.batch = undefined;

            return;
        }

        const { options } = this.ready();
        const document = options.getDocument(documentId);

        if (!document) {
            binding.batch = undefined;

            return;
        }

        this.writing = true;
        try {
            binding.doc.transact(() => {
                const holding = this.paused && dateEdit;
                let edited = false;

                if (local.fields) {
                    const fields = readDocumentFields(document);
                    const changed = changedFieldPaths(binding.fieldsView ?? {}, fields).filter(
                        ([field]) => !UNDATED_FIELDS.has(field)
                    );

                    edited = changed.length > 0;
                    if (holding) {
                        changed.forEach((path) =>
                            binding.deferred.push(['document', documentId, path])
                        );
                    }

                    this.writeValues(binding.fields, fields, binding.fieldsView);
                    binding.fieldsView = fields;
                }

                local.entities.forEach((ids, collection) =>
                    ids.forEach((id) => {
                        const changed = this.writeEntity(binding, document, collection, id);

                        edited ||= changed.length > 0;
                        if (holding) {
                            changed.forEach((path) =>
                                binding.deferred.push([collection, id, path])
                            );
                        }
                    })
                );

                if (dateEdit && !this.paused && (edited || heldEdit) && options.documentChanged) {
                    // Dating `modified` belongs to this transaction, not a follow-up flush.
                    const wasApplying = this.applyingRemote;
                    this.applyingRemote = true;
                    try {
                        options.documentChanged(documentId);
                    } finally {
                        this.applyingRemote = wasApplying;
                    }

                    const fields = readDocumentFields(document);

                    this.writeValues(binding.fields, fields, binding.fieldsView);
                    binding.fieldsView = fields;
                }

                if (dateEdit && !this.paused) {
                    binding.deferred = [];
                }

                const version = `${this.version}`;

                if (!binding.versions.has(version)) {
                    binding.versions.set(version, true);
                }
            }, LOCAL);
        } finally {
            this.writing = false;
            if (binding.batch) {
                binding.batch = undefined;
                binding.history?.stopCapturing();
            }
        }
    }

    private writeEntity<C extends Collection>(
        binding: Binding,
        document: Document,
        collection: C,
        id: string
    ) {
        const table = binding.tables[collection];
        const views = binding.views[collection];
        const entities: Record<string, unknown> = document[collection];
        const previous = views.get(id);

        if (!Object.hasOwn(entities, id)) {
            // Entities the store leaves out, as invalid or referring to a missing shape, stay shared.
            if (previous) {
                table.delete(id);
                views.delete(id);
            }

            return previous ? Object.keys(previous).map((key) => [key]) : [];
        }

        const values = readEntity(collection, json(entities[id]));

        this.writeValues(this.entityOf(table, id), values, previous);
        views.set(id, values);

        if (binding.invalid[collection].delete(id)) {
            binding.remote.referenced.add(id);
        }

        if (REFERRING.has(collection)) {
            touch(binding.remote, collection, id);
        }

        return changedFieldPaths(previous ?? {}, values);
    }

    private entityOf(table: Yjs.Map<unknown>, id: string): YEntity {
        const { yjs } = this.ready();
        const existing = table.get(id);

        if (existing instanceof yjs.Map) {
            return existing;
        }

        const created = new yjs.Map<unknown>();

        table.set(id, created);

        return created;
    }

    /**
     * Writes the fields of `values` that differ from `previous`, the last state this
     * copy knew: objects field by field and member lists by the members added and
     * removed, so other copies' edits to other parts survive, as do members this
     * copy does not show.
     */
    private writeValues(
        target: Yjs.Map<unknown>,
        values: object,
        previous: object = target.toJSON()
    ) {
        const { yjs } = this.ready();

        for (const key of new Set([...Object.keys(previous), ...Object.keys(values)])) {
            const value: unknown = Reflect.get(values, key);
            const before: unknown = Reflect.get(previous, key);

            if (sameJsonValue(before, value)) {
                continue;
            }

            if (value === undefined) {
                target.delete(key);
                continue;
            }

            const current = target.get(key);

            if (key === MEMBERS && Array.isArray(value) && current instanceof yjs.Array) {
                writeMembers(current, value, Array.isArray(before) ? before : current.toArray());
                continue;
            }

            if (isRecord(value) && current instanceof yjs.Map) {
                this.writeValues(current, value, isRecord(before) ? before : current.toJSON());
                continue;
            }

            target.set(key, this.shared(key, value));
        }
    }

    /** A value as the shared document holds it: objects as maps and member lists as arrays. */
    private shared(key: string, value: unknown): unknown {
        const { yjs } = this.ready();

        if (key === MEMBERS && Array.isArray(value)) {
            return yjs.Array.from(value);
        }

        if (isRecord(value)) {
            return new yjs.Map(
                Object.entries(value).map(([field, item]) => [field, this.shared(field, item)])
            );
        }

        return value;
    }

    private observe(documentId: string, binding: Binding) {
        binding.fields.observeDeep((_events, transaction) => {
            binding.remote.fields ||= transaction.origin !== LOCAL;
            binding.remote.own = transaction.origin === binding.history;
        });

        for (const collection of COLLECTIONS) {
            const table = binding.tables[collection];
            const referable = REFERABLE.has(collection);

            table.observeDeep((events, transaction) => {
                const local = transaction.origin === LOCAL;
                binding.remote.own = transaction.origin === binding.history;

                for (const event of events) {
                    if (event.target !== table) {
                        if (!local) {
                            touch(binding.remote, collection, String(event.path[0]));
                        }

                        continue;
                    }

                    for (const [id, { action }] of event.changes.keys) {
                        // Nothing refers to a shape this copy just added.
                        if (referable && (!local || action !== 'add')) {
                            binding.remote.referenced.add(id);
                        }

                        if (!local) {
                            touch(binding.remote, collection, id);
                        }
                    }
                }
            });
        }

        // Restored on the server, the content this copy's undo steps were made over is gone.
        binding.doc.getMap(RESTORES).observe((_event, transaction) => {
            if (transaction.origin !== LOCAL) binding.history?.clear();
        });
        binding.doc.on('afterTransaction', () => this.applyRemote(documentId, binding));
        binding.doc.on('update', (update: Uint8Array, origin: unknown) => {
            // An undo's origin is the history that made it; other copies' changes have their own.
            if (origin === LOCAL || origin === MIGRATION || origin === binding.history) {
                this.ready().options.sendUpdate?.(documentId, update);
            }
        });
    }

    private applyRemote(documentId: string, binding: Binding) {
        const { remote, unwritten } = binding;

        if (
            !remote.fields &&
            remote.entities.size === 0 &&
            remote.referenced.size === 0 &&
            isEmpty(unwritten)
        ) {
            return;
        }

        const { options } = this.ready();
        const document = options.getDocument(documentId);

        if (!document) {
            return;
        }

        binding.remote = noChanges();
        binding.unwritten = undefined;

        const fields = remote.fields ? this.fieldsChange(documentId, binding, document) : undefined;
        const entities = this.entityChanges(binding, document, remote);

        binding.deferred = binding.deferred.filter(([collection, id, path]) => {
            const change = collection === 'document' ? fields : entities[collection][id];

            if (change === null) {
                return false;
            }

            return (
                !change ||
                sameJsonValue(valueAtPath(change.previous, path), valueAtPath(change.view, path))
            );
        });

        if (
            !fields &&
            isEmpty(unwritten) &&
            Object.values(entities).every((changes) => isEmpty(changes))
        ) {
            return;
        }

        this.applyingRemote = true;

        try {
            options.applyRemoteChanges({
                documentId,
                fields,
                entities,
                unwritten,
                own: remote.own
            });
        } finally {
            this.applyingRemote = false;
        }
    }

    private fieldsChange(
        documentId: string,
        binding: Binding,
        document: Document
    ): ViewChange<DocumentFields> | undefined {
        const view = orUndefined(() => readDocumentFields(binding.fields.toJSON()));

        if (!view || view.id !== documentId) {
            return undefined;
        }

        const previous = binding.fieldsView ?? readDocumentFields(document);
        const changed = changedFields(previous, view);

        binding.fieldsView = view;

        return changed.length > 0 ? { view, changed, previous } : undefined;
    }

    /** Changes for the entities read, and for every entity referring to one that came or went. */
    private entityChanges(binding: Binding, document: Document, remote: Changes): EntityChanges {
        const { yjs } = this.ready();
        const reads: Reads = perCollection(() => new Map());
        const referenced = new Set(remote.referenced);
        const read = <C extends Collection>(collection: C, id: string) => {
            if (reads[collection].has(id)) {
                return;
            }

            const entity = binding.tables[collection].get(id);
            const saved =
                entity instanceof yjs.Map
                    ? orUndefined(() => readEntity(collection, entity.toJSON()))
                    : undefined;
            const view = saved?.id === id ? saved : null;
            const invalid = binding.invalid[collection];
            const wasInvalid = invalid.has(id);

            if (entity !== undefined && view === null) {
                invalid.add(id);
            } else {
                invalid.delete(id);
            }

            if (invalid.has(id) !== wasInvalid && REFERABLE.has(collection)) {
                referenced.add(id);
            }

            reads[collection].set(id, view);
        };

        remote.entities.forEach((ids, collection) => ids.forEach((id) => read(collection, id)));
        this.referrers(binding, referenced).forEach(([collection, id]) => read(collection, id));

        const exists: Exists = (collection, id) =>
            !binding.invalid[collection].has(id) &&
            existsIn(yjs, binding.tables[collection], collection, id);

        return perCollection((collection) =>
            this.changesOf(binding, document, collection, reads[collection], exists)
        ) as EntityChanges;
    }

    /**
     * What `update` changes of the entities this copy changed and has not written, as
     * merged into a copy of the shared document without this copy's changes.
     */
    private unwrittenChanges(binding: Binding, update: Uint8Array) {
        if (binding.local.entities.size === 0) {
            return undefined;
        }

        const { yjs } = this.ready();
        const doc = new yjs.Doc();

        yjs.applyUpdate(doc, yjs.encodeStateAsUpdate(binding.doc));
        yjs.applyUpdate(doc, update);

        const exists: Exists = (collection, id) =>
            existsIn(yjs, doc.getMap(collection), collection, id);
        const changes: Partial<EntityChanges> = {};
        const collect = <C extends Collection>(collection: C, ids: Set<string>) => {
            const table = doc.getMap(collection);
            const collected: Record<string, ViewChange<SavedEntities[C]> | null> = {};

            for (const id of ids) {
                const previous = binding.views[collection].get(id);
                const entity = table.get(id);
                const saved =
                    entity instanceof yjs.Map
                        ? orUndefined(() => readEntity(collection, entity.toJSON()))
                        : undefined;
                const view =
                    saved?.id === id ? withoutDanglingReferences(collection, saved, exists) : null;

                if (!previous) {
                    continue;
                }

                if (!view) {
                    collected[id] = null;
                    continue;
                }

                const changed = changedFields(previous, view);

                if (changed.length > 0) {
                    collected[id] = { view, changed, previous };
                }
            }

            if (!isEmpty(collected)) {
                changes[collection] = collected as EntityChanges[C];
            }
        };

        binding.local.entities.forEach((ids, collection) => collect(collection, ids));
        doc.destroy();

        return changes;
    }

    /** Entities whose members or parent include one of `ids`. */
    private referrers(binding: Binding, ids: Set<string>): Array<[Collection, string]> {
        if (ids.size === 0) {
            return [];
        }

        const { yjs } = this.ready();
        const refers = (value: unknown) => typeof value === 'string' && ids.has(value);
        const members = (entity: YEntity) => {
            const list = entity.get(MEMBERS);

            if (list instanceof yjs.Array) {
                return list.toArray().some(refers);
            }

            return Array.isArray(list) && list.some(refers);
        };
        const tests: Partial<Record<Collection, (entity: YEntity) => boolean>> = {
            shapes: (entity) =>
                refers(entity.get('parentFrameId')) || refers(entity.get('layerId')),
            frames: (entity) => refers(entity.get('parentFrameId')),
            variables: (entity) => refers(entity.get('alias')),
            groups: members,
            components: (entity) => members(entity) || refers(entity.get('parentId'))
        };
        const found: Array<[Collection, string]> = [];

        for (const collection of COLLECTIONS) {
            const test = tests[collection];

            if (!test) {
                continue;
            }

            binding.tables[collection].forEach((entity, id) => {
                if (entity instanceof yjs.Map && test(entity)) {
                    found.push([collection, id]);
                }
            });
        }

        return found;
    }

    /** How the store's entities differ from their views, which then become what the store holds. */
    private changesOf<C extends Collection>(
        binding: Binding,
        document: Document,
        collection: C,
        reads: Reads[C],
        exists: Exists
    ): Record<string, ViewChange<SavedEntities[C]> | null> {
        const views = binding.views[collection];
        const stored: Record<string, unknown> = document[collection];
        const changes: Record<string, ViewChange<SavedEntities[C]> | null> = {};

        for (const [id, saved] of reads) {
            const view = saved && withoutDanglingReferences(collection, saved, exists);
            const inStore = Object.hasOwn(stored, id);

            if (!view) {
                views.delete(id);

                if (inStore) {
                    changes[id] = null;
                }

                continue;
            }

            const previous =
                views.get(id) ?? (inStore ? readEntity(collection, json(stored[id])) : undefined);
            const changed = previous ? changedFields(previous, view) : Object.keys(view);

            views.set(id, view);

            if (changed.length > 0) {
                changes[id] = { view, changed, previous };
            }
        }

        return changes;
    }
}

export const collaboration = new Collaboration();
