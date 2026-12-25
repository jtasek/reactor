import React, { useEffect } from 'react';
import { isReadOnly } from 'src/app/documentAccess';
import { useAppState, useCurrentDocument, useDocumentHistory, useEffects } from 'src/app/hooks';
import { ApplicationBar } from 'src/ui/components/ApplicationBar';
import DataView from 'src/ui/components/DataView/DataView';
import { PageBar, PageBarHistory } from 'src/ui/components/PageBar';
import { APPLICATION_BAR_STYLE } from 'src/ui/components/PanelLayout/geometry';
import { SaveStatusInfo } from 'src/ui/components/StatusBar/SaveStatusInfo';
import { registerEditor } from './registerEditor';
import { Viewer } from './Viewer';
import styles from './Data.css';

// Direct visits need the same validated editing actions as the canvas.
registerEditor();

export function DataPage() {
    const readOnly = useAppState(isReadOnly);
    const checking = useAppState(
        (state) =>
            !state.documentAccess[state.currentDocumentId] ||
            state.documentAccess[state.currentDocumentId].role === 'unknown'
    );

    if (readOnly) {
        return <Viewer checking={checking} />;
    }

    return <DataWorkspace />;
}

function DataWorkspace() {
    const document = useCurrentDocument();
    const effects = useEffects();
    const history = useDocumentHistory(document.id);
    const canUndo = !document.locked && history.canUndo;
    const canRedo = !document.locked && history.canRedo;

    useEffect(() => {
        // Canvas shortcuts are off on this page; history keys work outside text fields.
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
                effects.collaboration.redo(document.id);
            } else if (!redo && canUndo) {
                effects.collaboration.undo(document.id);
            }
        };

        window.addEventListener('keydown', onKeyDown);

        return () => window.removeEventListener('keydown', onKeyDown);
    }, [canUndo, canRedo, effects, document.id]);

    return (
        <main className={styles.page} style={APPLICATION_BAR_STYLE}>
            <ApplicationBar page="data" />
            <PageBar back={{ href: '/', label: 'Canvas' }} name={document.name} title="Data" glass>
                <span role="status" className={styles.saveStatus}>
                    <SaveStatusInfo />
                </span>
                <PageBarHistory
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={() => effects.collaboration.undo(document.id)}
                    onRedo={() => effects.collaboration.redo(document.id)}
                />
            </PageBar>
            <div className={styles.surface}>
                <DataView />
            </div>
        </main>
    );
}
