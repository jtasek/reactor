import React, { useEffect, useRef, useState } from 'react';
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

/** Inline text input activated by double-click on an entity or field name. */
export function InlineNameInput({
    value,
    label,
    onCommit,
    onCancel
}: {
    value: string;
    label: string;
    onCommit: (name: string) => void;
    onCancel: () => void;
}) {
    const [draft, setDraft] = useState(value);
    const inputRef = useRef<HTMLInputElement>(null);
    const committed = useRef(false);

    useEffect(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
    }, []);

    const finish = () => {
        if (committed.current) {
            return;
        }
        committed.current = true;
        const trimmed = draft.trim();
        if (trimmed && trimmed !== value) {
            onCommit(trimmed);

            return;
        }
        onCancel();
    };

    return (
        <input
            ref={inputRef}
            type="text"
            aria-label={label}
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
                    finish();
                }
                if (event.key === 'Escape') {
                    committed.current = true;
                    onCancel();
                }
            }}
        />
    );
}
