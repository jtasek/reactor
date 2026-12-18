import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import { Command } from 'src/app/types';
import { zoomIn, zoomOut, zoomReset } from './actions';
import { DEFAULT_SCALE, MAX_SCALE, MIN_SCALE } from 'src/app/camera';

export const ZoomInCommand: Command = {
    id: 'zoom-in',
    name: 'Zoom in',
    category: 'surface',
    places: [],
    description: 'Zoom in',
    icon: {
        component: ZoomIn,
        size: 24
    },
    regex: /(?<toolCode>zoomin)\((?<factor>[\d]+)\)/,
    shortcut: '+,=',
    canExecute: ({ state }) => state.currentDocument.camera.scale < MAX_SCALE,
    execute: zoomIn
};

export const ZoomOutCommand: Command = {
    id: 'zoom-out',
    name: 'Zoom out',
    category: 'surface',
    places: [],
    description: 'Zoom out',
    icon: {
        component: ZoomOut,
        size: 24
    },
    regex: /(?<toolCode>zoomout)\((?<factor>[\d]+)\)/,
    shortcut: '-',
    canExecute: ({ state }) => state.currentDocument.camera.scale > MIN_SCALE,
    execute: zoomOut
};

export const ZoomResetCommand: Command = {
    id: 'zoom-reset',
    name: 'Zoom reset',
    category: 'surface',
    places: [],
    description: 'Zoom reset',
    icon: {
        component: RotateCcw,
        size: 24
    },
    regex: /(?<toolCode>zoomreset)\((?<factor>[\d]+)\)/,
    shortcut: '0',
    canExecute: ({ state }) => state.currentDocument.camera.scale !== DEFAULT_SCALE,
    execute: zoomReset
};
