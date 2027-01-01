import { v4 as newId } from 'uuid';
import type { Store } from '../store';
import { COLLECTIONS, RUNTIME_FIELDS } from './services/documentStorage';
import type { Application } from './types';
import { untracked } from './untracked';

const COLLECTION_SET: ReadonlySet<string> = new Set(COLLECTIONS);

/** Document fields that are view-only or stamped asynchronously on flush rather than authored content. */
const IGNORED_DOCUMENT_FIELDS: ReadonlySet<string> = new Set([
    ...RUNTIME_FIELDS,
    'camera',
    'editingComponentId',
    'modified',
    'modifiedBy',
    'created',
    'createdBy',
    'author',
    'id'
]);

const trackers = new WeakMap<object, (documentId: string) => string>();

function isContentMutation(field?: string, entityField?: string): boolean {
    if (field === undefined) {
        return true;
    }

    if (COLLECTION_SET.has(field)) {
        return entityField === undefined || !RUNTIME_FIELDS.has(entityField);
    }

    return !IGNORED_DOCUMENT_FIELDS.has(field);
}

/**
 * Tracks a synchronous content counter for every open document in `store`.
 * Advances on every local or remote content change, including deletions, undo and redo.
 */
export function trackDocumentRevisions(
    store: Pick<
        Store<Application, Record<string, never>, Record<string, never>>,
        'state' | 'addMutationListener'
    >
): void {
    const session = newId();
    let next = 0;
    const revisions = new Map<string, number>();

    store.addMutationListener(({ path, delimiter, hasChangedValue }) => {
        if (!hasChangedValue) {
            return;
        }

        const [root, documentId, field, , entityField] = path.split(delimiter);

        if (root !== 'documents') {
            return;
        }

        if (!documentId) {
            revisions.clear();
        } else if (isContentMutation(field, entityField)) {
            revisions.set(documentId, ++next);
        }
    });

    trackers.set(untracked(store.state), (documentId) => {
        // Documents already present in the initial state have no mutation yet.
        if (!revisions.has(documentId)) {
            revisions.set(documentId, ++next);
        }
        return `${session}:${revisions.get(documentId)}`;
    });
}

/** Problem reported when a proposal's inspection revision no longer matches the open document. */
export const STALE_REVISION_PROBLEM = 'The document changed after you asked for this.';

/** Opaque content revision scoped to the open document session in `state`. */
export function documentRevision(state: Application, documentId: string): string {
    return trackers.get(untracked(state))?.(documentId) ?? 'rev-0-0';
}
