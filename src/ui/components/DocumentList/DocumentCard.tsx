import { isOutdated, isReadOnly, canDeleteDocument } from 'src/app/documentAccess';
import { useAppState } from 'src/app/hooks';
import React, {
    ChangeEvent,
    FC,
    KeyboardEvent,
    MouseEvent,
    useEffect,
    useRef,
    useState
} from 'react';
import { useActions, useDocument } from 'src/app/hooks';
import { daysLeftInRecentlyDeleted, documentModifiedLabel, newTagTone } from 'src/app/documentList';
import { tagKey, type TagTone } from 'src/app/tagTones';
import { Button } from '../Controls';
import { Dialog } from '../Dialog';
import { Copy, Ellipsis, LayoutTemplate, Pencil, RotateCcw, Tag, Trash2 } from 'lucide-react';
import type { Point } from 'src/app/types';
import { ExplorerMenu, type ExplorerMenuItem } from '../Explorer/ExplorerMenu';
import { Avatars } from '../Avatars';
import { documentPeople } from './documentPeople';
import { DocumentTags } from './DocumentTags';
import { DocumentThumbnail } from './DocumentThumbnail';
import { TagPicker } from './TagPicker';
import styles from './styles.css';

const daysLeftLabel = (days: number) => (days === 1 ? '1 day left' : `${days} days left`);

interface Props {
    documentId: string;
    current: boolean;
    availableTags: string[];
    tagTones: Readonly<Record<string, string>>;
    onFilterTag: (tag: string) => void;
    onTagTone: (tag: string, tone: TagTone) => void;
    /** Offers to undo moving the document to Recently Deleted. */
    onTrashed: (document: { id: string; name: string }) => void;
    /** Says the document was kept as a template. */
    onSavedAsTemplate: (name: string) => void;
    now: Date;
}

export const DocumentCard: FC<Props> = ({
    documentId,
    current,
    availableTags,
    tagTones,
    onFilterTag,
    onTagTone,
    onTrashed,
    onSavedAsTemplate,
    now
}) => {
    const document = useDocument(documentId);
    const readOnly = useAppState((state) => isReadOnly(state, documentId));
    const outdated = useAppState((state) => isOutdated(state, documentId));
    const canDelete = useAppState((state) => canDeleteDocument(state, documentId));
    const {
        editDocument,
        cloneDocument,
        saveAsTemplate,
        removeDocument,
        trashDocument,
        restoreDocument,
        updateDocument
    } = useActions();
    const deleted = document.deleted;
    const [confirming, setConfirming] = useState(false);
    const [editingName, setEditingName] = useState(false);
    const [draftName, setDraftName] = useState('');
    const [menuAt, setMenuAt] = useState<Point>();
    const [editingTags, setEditingTags] = useState(false);
    const nameInput = useRef<HTMLInputElement>(null);
    const moreButton = useRef<HTMLButtonElement>(null);
    const restoreRenameFocus = useRef(false);
    // A browser that blurs the field as it is removed must not save what Escape discarded.
    const discardingName = useRef(false);

    useEffect(() => {
        if (editingName) {
            nameInput.current?.focus();
            nameInput.current?.select();

            return;
        }

        if (restoreRenameFocus.current) {
            restoreRenameFocus.current = false;
            moreButton.current?.focus();
        }
    }, [editingName]);

    const saveName = () => {
        const name = draftName.trim();

        if (discardingName.current) {
            discardingName.current = false;
            return;
        }

        if (name && name !== document.name) {
            updateDocument({ id: documentId, name });
        }

        setEditingName(false);
    };
    const beginRename = () => {
        discardingName.current = false;
        setDraftName(document.name);
        setEditingName(true);
    };
    const changeName = (event: ChangeEvent<HTMLInputElement>) => setDraftName(event.target.value);
    const finishName = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            restoreRenameFocus.current = true;
            saveName();
            return;
        }
        if (event.key === 'Escape') {
            event.preventDefault();
            restoreRenameFocus.current = true;
            discardingName.current = true;
            setEditingName(false);
        }
    };
    const open = () => editDocument(documentId);
    const openCard = (event: MouseEvent<HTMLLIElement>) => {
        const target = event.target;

        if (
            deleted ||
            !(target instanceof Element) ||
            !event.currentTarget.contains(target) ||
            target.closest('button, input, select, textarea, a, label')
        ) {
            return;
        }

        open();
    };
    // A click on the preview opens the document, as a double click anywhere on the card does.
    const openPreview = () => {
        if (!deleted) {
            open();
        }
    };
    const clone = () => cloneDocument(documentId);
    const keepAsTemplate = () => {
        saveAsTemplate(documentId);
        onSavedAsTemplate(document.name);
    };
    const trash = () => {
        trashDocument(documentId);
        onTrashed({ id: documentId, name: document.name });
    };
    const restore = () => restoreDocument(documentId);
    const confirmDelete = () => setConfirming(true);
    const cancelDelete = () => setConfirming(false);
    const remove = () => removeDocument(documentId);
    // A tag added here keeps the tone it has on other documents; a new one gets its own.
    const changeTags = (tags: string[]) =>
        updateDocument({
            id: documentId,
            tags,
            tagTones: {
                ...document.tagTones,
                ...Object.fromEntries(
                    tags.flatMap((tag) => {
                        const known = availableTags.some((item) => tagKey(item) === tagKey(tag));
                        const tone =
                            tagTones[tagKey(tag)] ??
                            (known ? undefined : newTagTone(availableTags, tagTones));

                        return tone ? [[tagKey(tag), tone]] : [];
                    })
                )
            }
        });

    const edited = documentModifiedLabel(document.modified, now);
    const menuItems: ExplorerMenuItem[] = deleted
        ? [
              {
                  id: 'restore',
                  label: 'Restore',
                  icon: { component: RotateCcw, size: 16 },
                  disabled: !canDelete,
                  onRun: restore
              },
              {
                  id: 'delete',
                  label: 'Delete now…',
                  icon: { component: Trash2, size: 16 },
                  danger: true,
                  disabled: !canDelete,
                  onRun: confirmDelete
              }
          ]
        : [
              {
                  id: 'rename',
                  label: 'Rename',
                  icon: { component: Pencil, size: 16 },
                  disabled: readOnly,
                  onRun: beginRename
              },
              {
                  id: 'duplicate',
                  label: 'Duplicate',
                  icon: { component: Copy, size: 16 },
                  onRun: clone
              },
              {
                  id: 'template',
                  label: 'Save as template',
                  icon: { component: LayoutTemplate, size: 16 },
                  onRun: keepAsTemplate
              },
              {
                  id: 'tags',
                  label: 'Tags…',
                  icon: { component: Tag, size: 16 },
                  disabled: readOnly,
                  onRun: () => setEditingTags(true)
              },
              'separator',
              {
                  id: 'delete',
                  label: 'Delete',
                  icon: { component: Trash2, size: 16 },
                  danger: true,
                  disabled: !canDelete,
                  onRun: trash
              }
          ];
    const openMenu = () => {
        const box = moreButton.current?.getBoundingClientRect();

        setMenuAt(menuAt || !box ? undefined : { x: box.left, y: box.bottom + 4 });
    };

    return (
        <li
            className={styles.card}
            aria-current={current || undefined}
            data-deleted={deleted ? true : undefined}
            data-menu={menuAt || editingTags ? true : undefined}
            onDoubleClick={openCard}
        >
            <div className={styles.thumbnail} role="presentation" onClick={openPreview}>
                <DocumentThumbnail document={document} />
            </div>
            <div className={styles.cardInfo}>
                <div className={styles.cardTitle}>
                    {deleted ? (
                        <span className={styles.deletedName}>{document.name}</span>
                    ) : editingName ? (
                        <input
                            ref={nameInput}
                            className={styles.nameInput}
                            aria-label={`Name for ${document.name}`}
                            value={draftName}
                            onChange={changeName}
                            onBlur={saveName}
                            onKeyDown={finishName}
                        />
                    ) : (
                        <button
                            type="button"
                            className={styles.nameButton}
                            aria-label={`Open ${document.name}`}
                            title={`Open ${document.name}`}
                            onClick={open}
                        >
                            {document.name}
                        </button>
                    )}
                    {outdated ? (
                        <span
                            className={styles.badge}
                            title="A newer version of Reactor is available. Reload to edit."
                        >
                            Reload to edit
                        </span>
                    ) : (
                        readOnly && <span className={styles.badge}>View only</span>
                    )}
                    <Avatars people={documentPeople(document).map((name) => ({ name }))} />
                </div>
                <div className={styles.meta}>
                    <time
                        dateTime={document.modified.toISOString()}
                        title={`Last edited ${document.modified.toLocaleString()}`}
                    >
                        Edited{' '}
                        {edited === 'Today' || edited === 'Yesterday'
                            ? edited.toLowerCase()
                            : edited}
                    </time>
                    {current && (
                        <>
                            <span aria-hidden="true">·</span>
                            <span className={styles.current}>Current</span>
                        </>
                    )}
                    {deleted && (
                        <>
                            <span aria-hidden="true">·</span>
                            <span>{daysLeftLabel(daysLeftInRecentlyDeleted(deleted, now))}</span>
                        </>
                    )}
                    {deleted && document.template && (
                        <>
                            <span aria-hidden="true">·</span>
                            <span>Template</span>
                        </>
                    )}
                </div>
                {!deleted && document.tags.length > 0 && (
                    <DocumentTags
                        tags={[...document.tags]}
                        tagTones={tagTones}
                        onFilter={onFilterTag}
                    />
                )}
            </div>
            <button
                ref={moreButton}
                type="button"
                className={styles.more}
                aria-label={`Actions for ${document.name}`}
                title="Actions"
                aria-haspopup="menu"
                aria-expanded={Boolean(menuAt)}
                onClick={openMenu}
            >
                <Ellipsis size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
            {menuAt && (
                <ExplorerMenu
                    label={`Actions for ${document.name}`}
                    position={menuAt}
                    anchor={moreButton.current}
                    items={menuItems}
                    onClose={() => setMenuAt(undefined)}
                />
            )}
            {editingTags && moreButton.current && (
                <TagPicker
                    anchor={moreButton.current}
                    title="Edit tags"
                    availableTags={availableTags}
                    tagTones={tagTones}
                    selectedTags={[...document.tags]}
                    onChange={changeTags}
                    onTone={onTagTone}
                    onClose={() => setEditingTags(false)}
                    allowCreate
                />
            )}
            <Dialog
                title={`Delete “${document.name}” now?`}
                description="It is deleted for good, on every device. This can’t be undone."
                visible={confirming}
                onClose={cancelDelete}
                actions={
                    <>
                        <Button onClick={cancelDelete}>Cancel</Button>
                        <Button kind="destructive" onClick={remove}>
                            Delete
                        </Button>
                    </>
                }
            />
        </li>
    );
};
