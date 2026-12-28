import React, { FC, useState } from 'react';
import { Play } from 'lucide-react';
import { isOutdated } from 'src/app/documentAccess';
import { useAppState, useCurrentDocument } from 'src/app/hooks';
import { DocumentThumbnail } from 'src/ui/components/DocumentList/DocumentThumbnail';
import { Button } from 'src/ui/components/Controls';
import { Icon } from 'src/ui/components/Icon';
import { PageBar, pageBarStyles } from 'src/ui/components/PageBar';
import { ZoomControl } from 'src/ui/components/ZoomControl';
import styles from './Sharing.css';

const MIN_VIEWER_ZOOM = 1;
const MAX_VIEWER_ZOOM = 4;
const VIEWER_ZOOM_STEP = 0.5;
const VIEWER_ZOOM_PRESETS = [1, 1.5, 2, 4];

/** A live preview without editor gestures, command bars or editable panels. */
export const Viewer: FC<{ checking: boolean }> = ({ checking }) => {
    const document = useCurrentDocument();
    const outdated = useAppState((state) => isOutdated(state, state.currentDocumentId));
    const interrupted = useAppState(
        (state) => state.interruptedDocumentId === state.currentDocumentId
    );
    const [zoom, setZoom] = useState(MIN_VIEWER_ZOOM);

    return (
        <main className={styles.page}>
            <PageBar back={{ href: '/documents', label: 'Documents' }} title={document.name}>
                <span
                    className={styles.pill}
                    title="Changes from editors appear here automatically"
                >
                    View only
                </span>
                <a className={pageBarStyles.primary} href="/prototype">
                    <Icon icon={{ component: Play, size: 16 }} />
                    Play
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
                    checking && (
                        <p role="status">
                            Access could not be confirmed yet. This document is read-only until the
                            server can be reached.
                        </p>
                    )
                )}
                <div
                    className={styles.preview}
                    style={{ width: `${zoom * 100}%`, height: `${zoom * 60}vh` }}
                >
                    <DocumentThumbnail document={document} />
                </div>
            </div>
            <ZoomControl
                label="Preview zoom"
                scale={zoom}
                min={MIN_VIEWER_ZOOM}
                max={MAX_VIEWER_ZOOM}
                presets={VIEWER_ZOOM_PRESETS}
                onZoomIn={() =>
                    setZoom((current) => Math.min(MAX_VIEWER_ZOOM, current + VIEWER_ZOOM_STEP))
                }
                onZoomOut={() =>
                    setZoom((current) => Math.max(MIN_VIEWER_ZOOM, current - VIEWER_ZOOM_STEP))
                }
                onChange={setZoom}
                onFit={() => setZoom(MIN_VIEWER_ZOOM)}
            />
        </main>
    );
};
