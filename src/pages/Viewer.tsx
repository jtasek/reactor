import React, { FC, useState } from 'react';
import { isOutdated } from 'src/app/documentAccess';
import { useAppState, useCurrentDocument } from 'src/app/hooks';
import { DocumentThumbnail } from 'src/ui/components/DocumentList/DocumentThumbnail';
import { Button } from 'src/ui/components/Controls';
import { PageBar, pageBarStyles } from 'src/ui/components/PageBar';
import styles from './Sharing.css';

/** A live preview without editor gestures, command bars or editable panels. */
export const Viewer: FC<{ checking: boolean }> = ({ checking }) => {
    const document = useCurrentDocument();
    const outdated = useAppState((state) => isOutdated(state, state.currentDocumentId));
    const interrupted = useAppState(
        (state) => state.interruptedDocumentId === state.currentDocumentId
    );
    const [zoom, setZoom] = useState(1);
    return (
        <main className={styles.page}>
            <PageBar back={{ href: '/documents', label: 'Documents' }} title={document.name}>
                <a className={pageBarStyles.action} href="/account">
                    Account
                </a>
            </PageBar>
            <div className={styles.viewer}>
                {outdated ? (
                    <div role="alert">
                        <p>A newer version of Reactor is available. Reload to keep editing.</p>
                        {interrupted && (
                            <p>Your drag was stopped part way; Reload shows where it ended up.</p>
                        )}
                        <Button kind="primary" onClick={() => window.location.reload()}>
                            Reload
                        </Button>
                    </div>
                ) : (
                    <p role="status">
                        {checking
                            ? 'Access could not be confirmed yet. This document is read-only until the server can be reached.'
                            : 'View only — changes from editors appear here automatically.'}
                    </p>
                )}
                <div role="group" aria-label="Preview zoom" className={styles.actions}>
                    <Button disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - 0.5))}>
                        Zoom out
                    </Button>
                    <Button disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, zoom + 0.5))}>
                        Zoom in
                    </Button>
                    <Button onClick={() => setZoom(1)}>Fit</Button>
                </div>
                <div
                    className={styles.preview}
                    style={{ width: `${zoom * 100}%`, height: `${zoom * 60}vh` }}
                >
                    <DocumentThumbnail document={document} />
                </div>
            </div>
        </main>
    );
};
