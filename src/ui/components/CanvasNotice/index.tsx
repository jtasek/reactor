import React, { type FC, useEffect, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { useActions, useAppState } from 'src/app/hooks';
import { onlyPeer, presence } from 'src/app/services/presence';
import styles from './styles.css';

/** How long a notice stays, long enough to read it and press its button. */
const NOTICE_MS = 10_000;

/** One line over the canvas about something that just happened, with a way back. */
export const CanvasNotice: FC = () => {
    const notice = useAppState((state) =>
        state.session.notice?.documentId === state.currentDocumentId ? state.session.notice : null
    );
    const documentId = useAppState((state) => state.currentDocumentId);
    const peer = useSyncExternalStore(presence.subscribe, () =>
        onlyPeer(presence.peers(documentId))
    );
    const { closeNotice, takeBackNotice } = useActions();

    useEffect(() => {
        if (!notice) {
            return;
        }

        const timer = setTimeout(closeNotice, NOTICE_MS);

        return () => clearTimeout(timer);
    }, [notice, closeNotice]);

    return (
        <div className={styles.region} aria-live="polite">
            {notice && (
                <div className={styles.notice}>
                    <span>
                        {notice.kind === 'moved'
                            ? notice.text
                            : `${peer ?? 'Someone else'} deleted ${notice.name}`}
                    </span>
                    <button type="button" onClick={takeBackNotice}>
                        {notice.kind === 'moved' ? 'Undo' : 'Put it back'}
                    </button>
                    <button
                        type="button"
                        className={styles.close}
                        aria-label="Close message"
                        onClick={closeNotice}
                    >
                        <X size={14} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                </div>
            )}
        </div>
    );
};
