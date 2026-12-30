import { takesEditorInput } from 'src/events/input';
import { aiOffered } from '../aiAccess';
import { isReadOnly } from '../documentAccess';
import { editorLoaded } from '../editorHelpers';
import type { Context } from '../index';
import type { Action } from '../types';

/**
 * Opens the chat asking AI to change the current document, where AI is available: in its
 * panel, or in the bar over the canvas. The conversation moves between the two.
 */
export const requestAiEdit = ({ state }: Context, view: 'panel' | 'bar' = 'panel') => {
    const dataPanel =
        state.currentPage === 'data' &&
        view === 'panel' &&
        editorLoaded() &&
        !isReadOnly(state) &&
        state.events.pointer.gesture.kind === 'idle' &&
        !state.resetDocumentId;
    if (
        aiOffered(state) &&
        !state.currentDocument.locked &&
        (dataPanel || takesEditorInput(state))
    ) {
        state.aiEditDocumentId = state.currentDocumentId;
        state.aiEditView = view;
    }
};

export const closeAiEdit: Action = ({ state }) => {
    state.aiEditDocumentId = null;
};
