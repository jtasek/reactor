import React, {
    ChangeEvent,
    FC,
    useCallback,
    useEffect,
    useRef,
    useState,
    lazy,
    Suspense
} from 'react';
import type { Document, DocumentsLayout } from 'src/app/types';
import type { TagTone } from 'src/app/tagTones';
import {
    ArrowLeft,
    ArrowUpDown,
    ChevronDown,
    LayoutGrid,
    List,
    Search,
    Trash2,
    X
} from 'lucide-react';
import { useActions, useAppState } from 'src/app/hooks';
import {
    RECENTLY_DELETED_DAYS,
    chosenTagTones,
    documentTagTone,
    matchesDocument,
    normalizeTags
} from 'src/app/documentList';
import { DocumentCard } from './DocumentCard';
import { DocumentsBar } from './DocumentsBar';
import { FilterMenu } from './FilterMenu';
import tagStyles from './tags.css';
import { RESTORED_NOTICE_MS, UNDO_DELETE_MS } from './notices';
import styles from './styles.css';

const TemplatePicker = lazy(
    () => import(/* webpackChunkName: "starter-templates" */ './TemplatePicker')
);
const ServerDeleted = lazy(
    () => import(/* webpackChunkName: "document-history" */ './ServerDeleted')
);

interface Props {
    documents: Pick<
        Document,
        'id' | 'name' | 'created' | 'modified' | 'deleted' | 'tags' | 'tagTones'
    >[];
    currentDocumentId: string;
    layout: DocumentsLayout;
    onLayout: (layout: DocumentsLayout) => void;
    onCreate: () => void;
    onTagTone: (tag: string, tone: TagTone) => void;
}

type DocumentSort = 'modified' | 'created' | 'name';

const SORT_OPTIONS: { value: DocumentSort; label: string }[] = [
    { value: 'modified', label: 'Last edited' },
    { value: 'created', label: 'Date created' },
    { value: 'name', label: 'Name' }
];

type Listed = Props['documents'][number];

/** Newest first by date, A to Z by name; ties go by name. */
const SORTS: Record<DocumentSort, (first: Listed, second: Listed) => number> = {
    modified: (first, second) =>
        second.modified.getTime() - first.modified.getTime() ||
        first.name.localeCompare(second.name),
    created: (first, second) =>
        second.created.getTime() - first.created.getTime() || first.name.localeCompare(second.name),
    name: (first, second) =>
        first.name.localeCompare(second.name, undefined, { numeric: true }) ||
        second.modified.getTime() - first.modified.getTime()
};

export const DocumentList: FC<Props> = ({
    documents,
    currentDocumentId,
    layout,
    onLayout,
    onCreate,
    onTagTone
}) => {
    const { restoreDocument } = useActions();
    const [templatesOpen, setTemplatesOpen] = useState(false);
    const [showDeleted, setShowDeleted] = useState(false);
    const [trashed, setTrashed] = useState<{ id: string; name: string } | null>(null);
    const [restored, setRestored] = useState<string | null>(null);
    const [savedTemplate, setSavedTemplate] = useState<string | null>(null);
    const signedIn = useAppState((state) => state.account.kind === 'signedIn');
    const undoButton = useRef<HTMLButtonElement>(null);
    const [query, setQuery] = useState('');
    const [tags, setTags] = useState<string[]>([]);
    const [sort, setSort] = useState<DocumentSort>('modified');
    const [sortMenu, setSortMenu] = useState(false);
    const sortButton = useRef<HTMLButtonElement>(null);
    const [now, setNow] = useState(() => new Date());
    const tagTones = chosenTagTones(documents);
    const availableTags = normalizeTags(documents.flatMap((document) => document.tags)).sort(
        (first, second) => first.localeCompare(second)
    );
    const deletedCount = documents.filter(({ deleted }) => deleted).length;
    const visibleDocuments = documents
        .filter(({ deleted }) => Boolean(deleted) === showDeleted)
        .filter((document) => matchesDocument(document, { query, tags }))
        .sort(SORTS[sort]);
    const sortLabel = SORT_OPTIONS.find(({ value }) => value === sort)?.label;
    const filtered = query !== '' || tags.length > 0;

    // "Edited today" changes only as a day begins.
    useEffect(() => {
        const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
        const timer = window.setTimeout(() => setNow(new Date()), midnight.getTime() - Date.now());

        return () => window.clearTimeout(timer);
    }, [now]);

    // The offer to undo goes after a while; its button takes the focus of the card that went.
    useEffect(() => {
        if (!trashed) {
            return;
        }

        undoButton.current?.focus();
        const timer = window.setTimeout(() => setTrashed(null), UNDO_DELETE_MS);

        return () => window.clearTimeout(timer);
    }, [trashed]);

    useEffect(() => {
        if (!restored) {
            return;
        }

        const timer = window.setTimeout(() => setRestored(null), RESTORED_NOTICE_MS);

        return () => window.clearTimeout(timer);
    }, [restored]);

    useEffect(() => {
        if (!savedTemplate) {
            return;
        }

        const timer = window.setTimeout(() => setSavedTemplate(null), UNDO_DELETE_MS);

        return () => window.clearTimeout(timer);
    }, [savedTemplate]);

    const undoDelete = () => {
        if (trashed && documents.some(({ id }) => id === trashed.id)) {
            restoreDocument(trashed.id);
        }
        setTrashed(null);
    };
    const toggleDeleted = () => {
        setShowDeleted(!showDeleted);
        setTrashed(null);
    };
    const search = (event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value);
    const changeSort = (selected: string) => {
        const option = SORT_OPTIONS.find(({ value }) => value === selected);

        if (option) {
            setSort(option.value);
        }
    };
    const clearFilters = () => {
        setQuery('');
        setTags([]);
    };
    const filterTag = (tag: string) => setTags([tag]);
    const closeSortMenu = useCallback(() => setSortMenu(false), []);

    return (
        <main className={styles.documentList}>
            {templatesOpen && (
                <Suspense fallback={<p role="status">Loading templates…</p>}>
                    <TemplatePicker
                        trashed={trashed}
                        onTrashed={setTrashed}
                        onUndo={undoDelete}
                        onClose={() => setTemplatesOpen(false)}
                    />
                </Suspense>
            )}
            <DocumentsBar
                title={showDeleted ? 'Recently Deleted' : 'Documents'}
                onTemplates={() => setTemplatesOpen(true)}
                onCreate={onCreate}
            />
            <div className={styles.panel}>
                {showDeleted && (
                    <p className={styles.subtitle}>
                        Documents here are deleted for good {RECENTLY_DELETED_DAYS} days after they
                        were moved here.
                    </p>
                )}
                <div className={styles.browseControls}>
                    <label className={styles.search}>
                        <Search size={18} strokeWidth={1.5} aria-hidden="true" />
                        <input
                            type="search"
                            aria-label="Search documents"
                            placeholder="Search documents and tags"
                            value={query}
                            onChange={search}
                        />
                    </label>
                    <button
                        ref={sortButton}
                        type="button"
                        className={styles.sort}
                        aria-label={`Sort by: ${sortLabel}`}
                        aria-haspopup="menu"
                        aria-expanded={sortMenu}
                        onClick={() => setSortMenu(!sortMenu)}
                    >
                        <ArrowUpDown size={16} strokeWidth={1.5} aria-hidden="true" />
                        {sortLabel}
                        <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <div className={styles.layoutToggle} role="group" aria-label="Document layout">
                        <button
                            type="button"
                            className={styles.iconButton}
                            title="Card view"
                            aria-label="Card view"
                            aria-pressed={layout === 'cards'}
                            onClick={() => onLayout('cards')}
                        >
                            <LayoutGrid size={18} strokeWidth={1.5} aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={styles.iconButton}
                            title="List view"
                            aria-label="List view"
                            aria-pressed={layout === 'list'}
                            onClick={() => onLayout('list')}
                        >
                            <List size={18} strokeWidth={1.5} aria-hidden="true" />
                        </button>
                    </div>
                </div>
                <div className={styles.filterSummary}>
                    {tags.length > 1 && <span>Any tag</span>}
                    {tags.map((tag) => (
                        <button
                            key={tag}
                            className={tagStyles.pill}
                            data-tone={documentTagTone(tag, tagTones)}
                            type="button"
                            aria-label={`Remove ${tag} filter`}
                            onClick={() => setTags(tags.filter((selected) => selected !== tag))}
                        >
                            {tag}
                            <X size={12} strokeWidth={1.5} aria-hidden="true" />
                        </button>
                    ))}
                    {filtered && (
                        <button
                            className={styles.clearFilters}
                            type="button"
                            onClick={clearFilters}
                        >
                            Clear filters
                        </button>
                    )}
                    <span className={styles.hidden} role="status">
                        {visibleDocuments.length}{' '}
                        {visibleDocuments.length === 1 ? 'document' : 'documents'}
                    </span>
                </div>
                <ul className={styles.grid} data-layout={layout} aria-label="Documents">
                    {visibleDocuments.map(({ id }) => (
                        <DocumentCard
                            key={id}
                            documentId={id}
                            current={id === currentDocumentId}
                            availableTags={availableTags}
                            tagTones={tagTones}
                            onFilterTag={filterTag}
                            onTagTone={onTagTone}
                            onTrashed={setTrashed}
                            onSavedAsTemplate={setSavedTemplate}
                            now={now}
                        />
                    ))}
                </ul>
                {visibleDocuments.length === 0 && (
                    <div className={styles.empty}>
                        <h2>
                            {showDeleted && !filtered
                                ? 'Recently Deleted is empty'
                                : filtered
                                  ? 'No documents found'
                                  : 'Start your first document'}
                        </h2>
                        {!filtered && !showDeleted && (
                            <p>
                                Create a blank document or choose Templates to start with an
                                editable example.
                            </p>
                        )}
                        {filtered && (
                            <button type="button" onClick={clearFilters}>
                                Clear filters
                            </button>
                        )}
                    </div>
                )}
                {showDeleted && signedIn && (
                    <Suspense fallback={null}>
                        <ServerDeleted onRestored={setRestored} />
                    </Suspense>
                )}
                {/* Signed in, the server may keep documents deleted for good. */}
                {(deletedCount > 0 || showDeleted || signedIn) && (
                    <button
                        className={styles.deletedLink}
                        type="button"
                        aria-pressed={showDeleted}
                        onClick={toggleDeleted}
                    >
                        {showDeleted ? (
                            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                        ) : (
                            <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                        )}
                        {showDeleted
                            ? 'Back to Documents'
                            : `Recently Deleted${deletedCount > 0 ? ` (${deletedCount})` : ''}`}
                    </button>
                )}
                <div className={styles.toastRegion} role="status">
                    {restored && (
                        <div className={styles.toast}>
                            <span>Restored “{restored}” to Documents</span>
                        </div>
                    )}
                    {savedTemplate && (
                        <div className={styles.toast}>
                            <span>Saved “{savedTemplate}” as a template</span>
                            <button
                                type="button"
                                onClick={() => {
                                    setSavedTemplate(null);
                                    setTemplatesOpen(true);
                                }}
                            >
                                Show templates
                            </button>
                        </div>
                    )}
                    {trashed && (
                        <div className={styles.toast}>
                            <span>Moved “{trashed.name}” to Recently Deleted</span>
                            <button ref={undoButton} type="button" onClick={undoDelete}>
                                Undo
                            </button>
                        </div>
                    )}
                </div>
                {sortMenu && sortButton.current && (
                    <FilterMenu
                        anchor={sortButton.current}
                        title="Sort by"
                        options={SORT_OPTIONS}
                        selected={sort}
                        onSelect={changeSort}
                        onClose={closeSortMenu}
                    />
                )}
            </div>
        </main>
    );
};
