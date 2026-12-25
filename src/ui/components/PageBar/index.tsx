import { ArrowLeft, Redo2, Undo2 } from 'lucide-react';
import React, { useEffect, type FC, type MouseEventHandler, type ReactNode } from 'react';
import { useEffects } from 'src/app/hooks';
import { Icon } from 'src/ui/components/Icon';
import { SaveStatusInfo } from '../StatusBar/SaveStatusInfo';
import styles from './styles.css';

export { styles as pageBarStyles };

/**
 * The header of every page: back on the left, the page centred, actions on the right.
 * Glass where it floats over a board or player or sits beside the ApplicationBar; solid elsewhere.
 */
export const PageBar: FC<{
    back?: {
        href: string;
        label: string;
        /** Defaults to "Back to <label>", lower-cased for a place such as Canvas. */
        ariaLabel?: string;
        onClick?: MouseEventHandler<HTMLAnchorElement>;
    };
    title: string;
    /** The document the page belongs to, shown before the title. */
    name?: string;
    detail?: string;
    /** False where the page's own content holds its heading. */
    heading?: boolean;
    glass?: boolean;
    className?: string;
    children?: ReactNode;
}> = ({ back, title, name, detail, heading = true, glass, className, children }) => (
    <header
        className={className ? `${styles.bar} ${className}` : styles.bar}
        data-glass={glass || undefined}
    >
        {back ? (
            <a
                className={styles.back}
                href={back.href}
                onClick={back.onClick}
                aria-label={back.ariaLabel ?? `Back to ${back.label.toLowerCase()}`}
            >
                <Icon icon={{ component: ArrowLeft, size: 18 }} />
                <span>{back.label}</span>
            </a>
        ) : (
            <span />
        )}
        <div className={styles.identity}>
            {name && (
                <>
                    <span className={styles.name} title={name}>
                        {name}
                    </span>
                    <span className={styles.separator} aria-hidden="true">
                        ·
                    </span>
                </>
            )}
            <span className={styles.page}>
                {heading ? <h1>{title}</h1> : title}
                {detail && ` · ${detail}`}
            </span>
        </div>
        <div className={styles.actions}>{children}</div>
    </header>
);

export const PageBarHistory: FC<{
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
}> = ({ canUndo, canRedo, onUndo, onRedo }) => (
    <div className={styles.history} role="group" aria-label="Document history">
        <button
            type="button"
            disabled={!canUndo}
            aria-label="Undo"
            title="Undo (Ctrl/⌘ Z)"
            onClick={onUndo}
        >
            <Icon icon={{ component: Undo2, size: 18 }} />
        </button>
        <button
            type="button"
            disabled={!canRedo}
            aria-label="Redo"
            title="Redo (Ctrl/⌘ Shift Z)"
            onClick={onRedo}
        >
            <Icon icon={{ component: Redo2, size: 18 }} />
        </button>
    </div>
);

/** Whether the document is saved, in the window's bottom left corner under the ApplicationBar. */
export const PageSaveStatus: FC = () => (
    <div role="status" className={styles.saveStatus}>
        <SaveStatusInfo />
    </div>
);

/** Binds Ctrl/⌘ Z and Shift+Z / Y to document undo/redo outside text fields on standalone pages. */
export function usePageHistoryShortcuts(
    documentId: string,
    canUndo: boolean,
    canRedo: boolean,
    enabled = true
) {
    const effects = useEffects();

    useEffect(() => {
        if (!enabled) {
            return;
        }

        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (
                !(event.metaKey || event.ctrlKey) ||
                event.altKey ||
                target?.closest('input, textarea, select, [contenteditable="true"]')
            ) {
                return;
            }

            const key = event.key.toLowerCase();
            if (key !== 'z' && key !== 'y') {
                return;
            }

            const redo = key === 'y' || (key === 'z' && event.shiftKey);
            event.preventDefault();

            if (redo && canRedo) {
                effects.collaboration.redo(documentId);
            } else if (!redo && canUndo) {
                effects.collaboration.undo(documentId);
            }
        };

        window.addEventListener('keydown', onKeyDown);

        return () => window.removeEventListener('keydown', onKeyDown);
    }, [enabled, canUndo, canRedo, effects, documentId]);
}
