import React, { useRef, useState } from 'react';
import { isReadOnly } from 'src/app/documentAccess';
import { useAppState, useCurrentDocument, useDocumentHistory, useEffects } from 'src/app/hooks';
import { ApplicationBar } from 'src/ui/components/ApplicationBar';
import DataView, {
    formatDataSummary,
    type DataPanelId,
    type DataPanelsState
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

const DATA_PANELS_KEY = 'reactor:data-panels';

const DEFAULT_DATA_PANELS: DataPanelsState = {
    dataExplorer: true,
    dataRecords: true,
    dataInspector: true
};

function loadDataPanels(): DataPanelsState {
    try {
        const raw = localStorage.getItem(DATA_PANELS_KEY);
        if (!raw) {
            return DEFAULT_DATA_PANELS;
        }
        const parsed = JSON.parse(raw) as Record<string, unknown>;

        return {
            dataExplorer: typeof parsed.dataExplorer === 'boolean' ? parsed.dataExplorer : true,
            dataRecords: typeof parsed.dataRecords === 'boolean' ? parsed.dataRecords : true,
            dataInspector: typeof parsed.dataInspector === 'boolean' ? parsed.dataInspector : true
        };
    } catch {
        return DEFAULT_DATA_PANELS;
    }
}

const DATA_PANELS: readonly { id: DataPanelId; label: string }[] = [
    { id: 'dataExplorer', label: 'Explorer' },
    { id: 'dataRecords', label: 'Records' },
    { id: 'dataInspector', label: 'Inspector' }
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
    const [panels, setPanels] = useState<DataPanelsState>(loadDataPanels);
    const toggles = useRef<HTMLDivElement>(null);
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

    const updatePanels = (next: (previous: DataPanelsState) => DataPanelsState) =>
        setPanels((previous) => {
            const updated = next(previous);
            try {
                localStorage.setItem(DATA_PANELS_KEY, JSON.stringify(updated));
            } catch {
                // Storage may be unavailable in private browsing modes.
            }

            return updated;
        });
    const togglePanel = (id: DataPanelId) =>
        updatePanels((previous) => ({ ...previous, [id]: !previous[id] }));
    /** Closed from its own header, a panel leaves the focus on the button that shows it again. */
    const closePanel = (id: DataPanelId) => {
        togglePanel(id);
        toggles.current?.querySelector<HTMLElement>(`[data-toggle="${id}"]`)?.focus();
    };
    const showPanel = (id: DataPanelId) =>
        updatePanels((previous) => (previous[id] ? previous : { ...previous, [id]: true }));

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
                    <div
                        ref={toggles}
                        className={styles.viewModes}
                        role="group"
                        aria-label="Panels"
                    >
                        {DATA_PANELS.map((panel) => (
                            <button
                                key={panel.id}
                                type="button"
                                data-toggle={panel.id}
                                aria-pressed={panels[panel.id]}
                                onClick={() => togglePanel(panel.id)}
                            >
                                {panel.label}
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
                <DataView panels={panels} onClosePanel={closePanel} onShowPanel={showPanel} />
            </div>
            <PageSaveStatus />
        </main>
    );
}
