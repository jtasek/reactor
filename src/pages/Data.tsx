import React from 'react';
import { isReadOnly } from 'src/app/documentAccess';
import { useAppState, useCurrentDocument, useDocumentHistory, useEffects } from 'src/app/hooks';
import { ApplicationBar } from 'src/ui/components/ApplicationBar';
import DataView from 'src/ui/components/DataView/DataView';
import { PageBar, PageBarHistory, usePageHistoryShortcuts } from 'src/ui/components/PageBar';
import { APPLICATION_BAR_STYLE } from 'src/ui/components/PanelLayout/geometry';
import { SaveStatusInfo } from 'src/ui/components/StatusBar/SaveStatusInfo';
import { registerEditor } from './registerEditor';
import { Viewer } from './Viewer';
import styles from './Data.css';

// Direct visits need the same validated editing actions as the canvas.
registerEditor();

export function DataPage() {
    const documentId = useAppState((state) => state.currentDocumentId);
    const readOnly = useAppState(isReadOnly);
    const checking = useAppState(
        (state) =>
            !state.documentAccess[state.currentDocumentId] ||
            state.documentAccess[state.currentDocumentId].role === 'unknown'
    );

    if (readOnly) {
        return <Viewer checking={checking} />;
    }

    return <DataWorkspace key={documentId} />;
}

function DataWorkspace() {
    const document = useCurrentDocument();
    const effects = useEffects();
    const history = useDocumentHistory(document.id);
    const canUndo = !document.locked && history.canUndo;
    const canRedo = !document.locked && history.canRedo;

    const detail = useAppState(({ currentDocument: { dataEntities, dataFields } }) => {
        const entities = Object.keys(dataEntities).length;
        const references = Object.values(dataFields).filter(
            (field) => field.type === 'reference' && dataEntities[field.entityId]
        ).length;

        return entities
            ? `${entities} ${entities === 1 ? 'entity' : 'entities'} · ${references} ${
                  references === 1 ? 'reference' : 'references'
              }`
            : undefined;
    });

    usePageHistoryShortcuts(document.id, canUndo, canRedo);

    return (
        <main className={styles.page} style={APPLICATION_BAR_STYLE}>
            <ApplicationBar page="data" />
            <PageBar
                back={{ href: '/', label: 'Canvas' }}
                name={document.name}
                title="Data"
                detail={detail}
                glass
            >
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
            <div className={styles.board}>
                <DataView page />
            </div>
        </main>
    );
}
