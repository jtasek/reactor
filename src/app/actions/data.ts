import type { Action } from '../types';
import type * as Data from '../dataEdits';
import { editorHelpers } from '../editorHelpers';

export const editData: typeof Data.editData = (context, edit) =>
    editorHelpers().data.editData(context, edit);

export const inspectDataBinding: typeof Data.inspectDataBinding = (context, target) =>
    editorHelpers().data.inspectDataBinding(context, target);

export const clearBindingFocus: Action = ({ state }) => {
    delete state.ui.inspector.bindingFocus;
};
