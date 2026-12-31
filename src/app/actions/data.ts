import type { Action, ActionWithParam } from '../types';
import type * as Data from '../dataEdits';
import { editorHelpers } from '../editorHelpers';

export const editData: typeof Data.editData = (context, edit) =>
    editorHelpers().data.editData(context, edit);

export const inspectDataBinding: typeof Data.inspectDataBinding = (context, target) =>
    editorHelpers().data.inspectDataBinding(context, target);

export const clearBindingFocus: Action = ({ state }) => {
    delete state.ui.inspector.bindingFocus;
};

export const inspectDataField: ActionWithParam<{
    documentId: string;
    entityId: string;
    fieldId: string;
}> = ({ state, effects }, target) => {
    const document = state.currentDocument;
    if (
        document.id !== target.documentId ||
        !document.dataEntities[target.entityId] ||
        document.dataFields[target.fieldId]?.entityId !== target.entityId
    ) {
        return;
    }
    state.ui.inspector.fieldFocus = target;
    effects.navigate('/data');
};

export const clearFieldFocus: Action = ({ state }) => {
    delete state.ui.inspector.fieldFocus;
};
