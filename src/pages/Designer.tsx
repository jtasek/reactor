import { isReadOnly } from 'src/app/documentAccess';
import { useAppState, useDebugMode } from 'src/app/hooks';
import React, { FC, useState } from 'react';

import {
    ApplicationBar,
    CommandBar,
    CommandLine,
    ContextMenu,
    ControlPanel,
    Components,
    DataView,
    DockablePanel,
    DocumentInfo,
    EditWithWords,
    Explorer,
    GroupPanel,
    LayerPanel,
    Minimap,
    Inspector,
    StatusBar,
    Stats,
    Canvas,
    ToolBar,
    PanelLayout,
    Variables
} from 'src/ui/components';
import { useActions } from 'src/app/hooks';
import { usePreviewOpen } from 'src/app/previewHooks';
import { InteractivePreview } from 'src/ui/components/InteractivePreview';
import { useAiEdit, useAiEditView } from 'src/app/aiHooks';
import { ResetDocumentDialog } from 'src/ui/components/ResetDocumentDialog';
import { DocumentHistory } from 'src/ui/components/DocumentHistory';
import { MoveDocuments } from 'src/ui/components/MoveDocuments';
import { IncompatibleDocuments } from 'src/ui/components/IncompatibleDocuments';
import { DocumentSize } from 'src/ui/components/DocumentSize';
import { FirstRun } from 'src/ui/components/FirstRun';
import { registerEditor } from './registerEditor';
import { CommandAvailability } from './CommandAvailability';
import { Viewer } from './Viewer';
import { opensOnPhone, PhoneNotice } from './PhoneNotice';

registerEditor();

export const Designer: FC = () => {
    const aiEdit = useAiEdit();
    const aiEditView = useAiEditView();
    const { closeAiEdit, closePreview } = useActions();
    const previewOpen = usePreviewOpen();
    const readOnly = useAppState(isReadOnly);
    const debugMode = useDebugMode();
    const checking = useAppState(
        (state) =>
            !state.documentAccess[state.currentDocumentId] ||
            state.documentAccess[state.currentDocumentId].role === 'unknown'
    );
    const phoneWidth = useAppState((state) => state.config.phoneWidth);
    const [phone, setPhone] = useState(() => opensOnPhone(phoneWidth));
    if (readOnly) {
        return <Viewer checking={checking} />;
    }
    if (phone) {
        return (
            <>
                <PhoneNotice onEdit={() => setPhone(false)} />
                <MoveDocuments />
                <IncompatibleDocuments />
            </>
        );
    }

    return (
        <div>
            <CommandAvailability />
            <ApplicationBar />
            <CommandBar />
            <CommandLine />
            <Canvas />
            <ContextMenu />
            <PanelLayout toolbar={<ToolBar />}>
                <DockablePanel
                    id="preview"
                    title="Preview"
                    docking="vertical"
                    visible={previewOpen}
                    onClose={() => closePreview()}
                >
                    <InteractivePreview />
                </DockablePanel>
                <DockablePanel
                    id="aiEdit"
                    title="AI chat"
                    docking="vertical"
                    visible={aiEdit !== undefined && aiEditView === 'panel'}
                    onClose={() => closeAiEdit()}
                >
                    <EditWithWords />
                </DockablePanel>
                <DockablePanel id="explorer" title="Explorer">
                    <Explorer />
                </DockablePanel>
                <DockablePanel id="controlPanel" title="Panels">
                    <ControlPanel />
                </DockablePanel>
                <DockablePanel id="components" title="Library" docking="vertical">
                    <Components />
                </DockablePanel>
                <DockablePanel id="inspector" title="Inspector" docking="vertical">
                    <Inspector />
                </DockablePanel>
                <DockablePanel id="layerPanel" title="Layers" docking="vertical">
                    <LayerPanel />
                </DockablePanel>
                <DockablePanel id="groupPanel" title="Groups" docking="vertical">
                    <GroupPanel />
                </DockablePanel>
                <DockablePanel id="miniMap" title="Minimap">
                    <Minimap />
                </DockablePanel>
                {debugMode && (
                    <DockablePanel id="documentInfo" title="Document Info">
                        <DocumentInfo />
                    </DockablePanel>
                )}
                <DockablePanel id="dataView" title="Data" docking="vertical">
                    <DataView />
                </DockablePanel>
                {debugMode && (
                    <DockablePanel id="stats" title="Stats" docking="vertical">
                        <Stats />
                    </DockablePanel>
                )}
                <DockablePanel id="variables" title="Variables" docking="vertical">
                    <Variables />
                </DockablePanel>
            </PanelLayout>
            <StatusBar />
            <ResetDocumentDialog />
            <DocumentHistory />
            <MoveDocuments />
            <IncompatibleDocuments />
            <DocumentSize />
            <FirstRun />
        </div>
    );
};
