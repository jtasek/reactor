import { Undo2, Redo2 } from 'lucide-react';
import type { Command } from 'src/app/types';
import type { Context } from 'src/app';
import { takesEditorInput } from 'src/events/input';
import { documentHistory } from 'src/app/session';

const canChange = (state: Context['state']) =>
    takesEditorInput(state) && !state.currentDocument.locked;

export const UndoCommand: Command = {
    id: 'undo',
    name: 'Undo',
    category: 'history',
    description: 'Undo your last change, leaving other people’s',
    icon: {
        component: Undo2,
        size: 24
    },
    shortcut: 'mod+z',
    canExecute: ({ state }) => canChange(state) && documentHistory(state).canUndo,
    execute: ({ state, effects }) => effects.collaboration.undo(state.currentDocumentId)
};

export const RedoCommand: Command = {
    id: 'redo',
    name: 'Redo',
    category: 'history',
    description: 'Redo the change you last undid',
    icon: {
        component: Redo2,
        size: 24
    },
    shortcut: 'mod+shift+z',
    canExecute: ({ state }) => canChange(state) && documentHistory(state).canRedo,
    execute: ({ state, effects }) => effects.collaboration.redo(state.currentDocumentId)
};
