import { BoxSelect } from 'lucide-react';
import type { Command } from 'src/app/types';

export const SelectAllCommand: Command = {
    id: 'select-all',
    name: 'Select all',
    category: 'tools',
    description: 'Select every shape in the selected frame or page, or on the canvas',
    icon: { component: BoxSelect, size: 24 },
    shortcut: 'mod+a',
    places: [],
    canExecute: ({ state }) => state.currentDocument.shapesIds.length > 0,
    execute: ({ actions }) => actions.selectAllShapes()
};
