import { Keyboard } from 'lucide-react';
import type { Command } from 'src/app/types';

export const ShowShortcutsCommand: Command = {
    id: 'show-shortcuts',
    name: 'Keyboard shortcuts',
    category: 'document',
    description: 'List every shortcut',
    icon: { component: Keyboard, size: 24 },
    shortcut: '?',
    places: [],
    canExecute: () => true,
    execute: ({ actions }) => actions.showShortcuts(true)
};
