import React, { useState } from 'react';
import { isReadOnly } from 'src/app/documentAccess';
import { useAppState, useCurrentDocument, useDocumentHistory, useEffects } from 'src/app/hooks';
import { ApplicationBar } from 'src/ui/components/ApplicationBar';
import DataView, {
    formatDataSummary,
    type DataViewMode
} from 'src/ui/components/DataView/DataView';
import {
    PageBar,
    PageBarHistory,
    PageSaveStatus,
    usePageHistoryShortcuts
} from 'src/ui/components/PageBar';
import { APPLICATION_BAR_STYLE } from 'src/ui/components/PanelLayout/geometry';
import { registerEditor } from './registerEditor';
import { Viewer } from './Viewer';
import styles from './Data.css';

const VIEW_MODES: readonly { id: DataViewMode; label: string }[] = [
    { id: 'map', label: 'Map' },
    { id: 'split', label: 'Split' },
    { id: 'table', label: 'Table' }
];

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
    const [viewMode, setViewMode] = useState<DataViewMode>('split');
    const canUndo = !document.locked && history.canUndo;
    const canRedo = !document.locked && history.canRedo;

    const detail = useAppState(({ currentDocument: { dataEntities, dataFields } }) => {
        const entities = Object.values(dataEntities).length;
        const references = Object.values(dataFields).filter(
            (field) => field.type === 'reference' && dataEntities[field.entityId]
        ).length;

        return entities > 0 ? formatDataSummary(entities, references) : undefined;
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
                {detail && (
                    <div className={styles.viewModes} role="group" aria-label="View mode">
                        {VIEW_MODES.map((mode) => (
                            <button
                                key={mode.id}
                                type="button"
                                aria-pressed={viewMode === mode.id}
                                onClick={() => setViewMode(mode.id)}
                            >
                                {mode.label}
                            </button>
                        ))}
                    </div>
                )}
                <PageBarHistory
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={() => effects.collaboration.undo(document.id)}
                    onRedo={() => effects.collaboration.redo(document.id)}
                />
            </PageBar>
            <div className={styles.board}>
                <DataView page viewMode={viewMode} onViewModeChange={setViewMode} />
            </div>
            <PageSaveStatus />
        </main>
    );
}
