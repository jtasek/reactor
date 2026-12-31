import React, { type DragEvent, useEffect, useRef, useState } from 'react';
import type { DataEditResult } from 'src/app/dataEdits';
import styles from './styles.css';

/** Returns a new ordered list with `fromId` moved before or after `toId`, or null if unchanged. */
export function reorderIds(
    ids: string[],
    fromId: string,
    toId: string,
    after: boolean
): string[] | null {
    if (fromId === toId) {
        return null;
    }
    const fromIndex = ids.indexOf(fromId);
    if (fromIndex === -1) {
        return null;
    }
    const next = [...ids];
    const [moved] = next.splice(fromIndex, 1);
    const targetIndex = next.indexOf(toId);
    if (targetIndex === -1) {
        return null;
    }
    next.splice(after ? targetIndex + 1 : targetIndex, 0, moved);
    if (next.every((id, index) => id === ids[index])) {
        return null;
    }

    return next;
}

/** Drag-to-reorder for the fields of an entity: returns the props of one field's row. */
export function useFieldDrag(reorder: (entityId: string, fieldIds: string[]) => void) {
    const [dragged, setDragged] = useState<{ entityId: string; fieldId: string }>();
    const [drop, setDrop] = useState<{ fieldId: string; after: boolean }>();
    const end = () => {
        setDragged(undefined);
        setDrop(undefined);
    };
    const isAfter = (event: DragEvent) => {
        const { top, height } = event.currentTarget.getBoundingClientRect();

        return event.clientY > top + height / 2;
    };

    return (entityId: string, fieldIds: string[], fieldId: string, draggable: boolean) => ({
        draggable,
        'data-dragging': dragged?.fieldId === fieldId || undefined,
        'data-drop': drop?.fieldId === fieldId ? (drop.after ? 'after' : 'before') : undefined,
        onDragStart: (event: DragEvent) => {
            setDragged({ entityId, fieldId });
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', fieldId);
        },
        onDragOver: (event: DragEvent) => {
            if (dragged?.entityId !== entityId) {
                return;
            }
            if (dragged.fieldId === fieldId) {
                setDrop(undefined);

                return;
            }
            event.preventDefault();
            const after = isAfter(event);
            if (drop?.fieldId !== fieldId || drop.after !== after) {
                setDrop({ fieldId, after });
            }
        },
        onDrop: (event: DragEvent) => {
            if (dragged?.entityId !== entityId) {
                return;
            }
            event.preventDefault();
            const next = reorderIds(fieldIds, dragged.fieldId, fieldId, isAfter(event));
            end();
            if (next) {
                reorder(entityId, next);
            }
        },
        onDragEnd: end
    });
}

/**
 * Renames an entity or field in its row, opened by a double-click. A rejected name keeps its draft
 * and says why. Enter and Escape give the focus back to the row.
 */
export function InlineNameInput({
    value,
    label,
    save,
    close
}: {
    value: string;
    label: string;
    save: (name: string) => DataEditResult;
    close: () => void;
}) {
    const [draft, setDraft] = useState(value);
    const [problem, setProblem] = useState('');
    const inputRef = useRef<HTMLInputElement>(null);
    const closed = useRef(false);

    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, []);

    const finish = () => {
        if (closed.current) {
            return;
        }
        const name = draft.trim();
        if (name && name !== value) {
            const result = save(name);
            if (!result.applied) {
                setProblem(result.problem);

                return;
            }
        }
        closed.current = true;
        close();
    };

    return (
        <input
            ref={inputRef}
            type="text"
            aria-label={label}
            aria-invalid={problem ? true : undefined}
            title={problem || undefined}
            className={styles.inlineRename}
            value={draft}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={finish}
            onKeyDown={(event) => {
                event.stopPropagation();
                if (event.nativeEvent.isComposing) {
                    return;
                }
                if (event.key === 'Enter') {
                    // Or the row, focused below, takes the same key press as a click.
                    event.preventDefault();
                    finish();
                }
                if (event.key === 'Escape') {
                    closed.current = true;
                    close();
                }
                if (closed.current) {
                    event.currentTarget.closest('button')?.focus();
                }
            }}
        />
    );
}
