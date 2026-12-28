import React, { useId } from 'react';
import { useAppState } from 'src/app/hooks';
import styles from './styles.css';

const SAVE_LABELS = {
    saved: 'Saved',
    saving: 'Saving…',
    syncing: 'Syncing…',
    offline: 'Offline',
    notSaving: 'Not saving'
};

export function SaveStatusInfo() {
    const status = useAppState((state) => state.saveStatus);
    const onlyHere = useAppState(
        ({ saveStatus, currentDocumentId }) =>
            saveStatus.kind === 'onlyHere' && saveStatus.documentIds.includes(currentDocumentId)
    );
    const why = useId();

    if (onlyHere) {
        return (
            <>
                Kept only in this browser.{' '}
                <button type="button" className={styles.why} popoverTarget={why}>
                    See why
                </button>
                <span id={why} popover="auto" className={styles.reason}>
                    The server does not take this document, so nobody else can open it, and it is
                    lost if this browser’s data is cleared. Clone it in Documents: the server can
                    take the copy.
                </span>
            </>
        );
    }

    if (status.kind === 'offline') {
        return (
            <span title="Your changes are kept here and will sync.">
                Offline
                <span data-save-detail="">. Your changes are kept here and will sync.</span>
            </span>
        );
    }

    return (
        <span title={status.kind === 'notSaving' ? status.reason : undefined}>
            {SAVE_LABELS[status.kind === 'onlyHere' ? 'saved' : status.kind]}
        </span>
    );
}
