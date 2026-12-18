import { ActionWithParam, Action, Point } from 'src/app/types';
import { editorHelpers } from 'src/app/editorHelpers';

export const displayContextMenu: ActionWithParam<{
    position: Point;
    canvasPoint: Point;
    screenViewId?: string;
}> = ({ state, actions }, { position, canvasPoint, screenViewId }) => {
    // While a component is edited inside a Screen view, the canvas around it takes no input.
    if (!screenViewId && editorHelpers().pointer.componentScreenView(state)) {
        return;
    }

    state.events.pointer.screenView = screenViewId
        ? { documentId: state.currentDocumentId, viewId: screenViewId }
        : null;
    const hit = actions.selectContextMenuTarget(canvasPoint);

    state.ui.contextMenu.position = position;
    state.ui.contextMenu.target = hit ? 'selection' : 'canvas';
    state.ui.contextMenu.visible = true;
};

export const displaySelectionMenu: ActionWithParam<Point> = ({ state }, position) => {
    state.ui.contextMenu.position = position;
    state.ui.contextMenu.target = 'selection';
    state.ui.contextMenu.visible = true;
};

export const hideContextMenu: Action = ({ state }) => {
    state.ui.contextMenu.visible = false;
};

export const showControl: ActionWithParam<string> = ({ state }, controlId: string) => {
    (state.ui[controlId as keyof typeof state.ui] as { visible: boolean }).visible = true;
};

export const hideControl: ActionWithParam<string> = ({ state }, controlId: string) => {
    (state.ui[controlId as keyof typeof state.ui] as { visible: boolean }).visible = false;
};

export const toggleControlVisibility: ActionWithParam<string> = ({ state }, controlId: string) => {
    const control = state.ui[controlId as keyof typeof state.ui] as { visible: boolean };
    control.visible = !control.visible;
};

export const toggleApplicationSection: ActionWithParam<'explorer' | 'components'> = (
    { state },
    section
) => {
    const visible = state.ui[section].visible;
    state.ui.explorer.visible = false;
    state.ui.components.visible = false;
    state.ui[section].visible = !visible;
};

export const toggleGridLines: Action = ({ state }) => {
    state.ui.grid.lines = !state.ui.grid.lines;
};
