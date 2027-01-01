import type { InstanceFieldUse } from '../app/applicationGraph';
import { Point } from '../app/types';

export interface Control {
    id: string;
    name: string;
    visible: boolean;
}

export interface UI {
    commandLine: Control;
    components: Control;
    contextMenu: Control & { position: Point; target: 'canvas' | 'selection' };
    controlPanel: Control;
    documentInfo: Control;
    explorer: Control;
    grid: Control & {
        lines?: boolean;
        factor: number;
        height: number;
        width: number;
    };
    groupPanel: Control;
    layerPanel: Control;
    miniMap: Control;
    inspector: Control & {
        bindingFocus?: InstanceFieldUse & { documentId: string };
        fieldFocus?: { documentId: string; entityId: string; fieldId: string };
    };
    guides: Control;
    rulers: Control;
    stats: Control;
    statusBar: Control;
    surface: Control;
    toolBar: Control;
    variables: Control;
}
