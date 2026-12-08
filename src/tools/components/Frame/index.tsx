import { Frame } from 'lucide-react';
import type { Tool } from 'src/tools/types';
import { MIN_FRAME_SIZE } from 'src/app/services/documentStorage';
import { drawnDrag } from '../../equalSides';
import { DesignRect } from '../Rect';

export const FrameTool: Tool = {
    id: 'frame',
    name: 'Frame',
    category: 'surface',
    description: 'Draw a frame',
    shortcut: 'f',
    icon: { component: Frame, size: 24 },
    designComponent: DesignRect,
    canExecute: ({ state }) => {
        const { size } = drawnDrag(state.events.pointer, state.events.keyboard.shiftKey);

        return (
            size.width >= MIN_FRAME_SIZE &&
            size.height >= MIN_FRAME_SIZE &&
            !state.currentDocument.locked &&
            !state.currentDocument.editingComponentId
        );
    },
    execute: ({ state, actions }) => {
        const { topLeft, size } = drawnDrag(state.events.pointer, state.events.keyboard.shiftKey);

        actions.editFrame({
            kind: 'add',
            position: { ...topLeft },
            size: { ...size }
        });
    },
    shouldDeactivate: () => true
};
