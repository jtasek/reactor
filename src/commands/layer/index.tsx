import { LayersPlus, Layers, LayersMinus, Star } from 'lucide-react';
import { Command } from 'src/app/types';
import { selectionLayerId } from 'src/app/membership';

export const NewLayerCommand: Command = {
    id: 'new-layer',
    name: 'New layer',
    category: 'layers',
    description: 'Create an empty layer',
    icon: { component: LayersPlus, size: 24 },
    places: [],
    scopes: ['layers'],
    canExecute: ({ state }) => !state.currentDocument.locked,
    execute: ({ actions }) => actions.addLayer({})
};

export const LayerCommand: Command = {
    id: 'layer',
    name: 'Layer',
    category: 'layers',
    description: 'Move selected shapes to a new layer',
    icon: {
        component: Layers,
        size: 24
    },
    shortcut: 'mod+alt+l',
    canExecute: ({ state }) => state.currentDocument.editableSelectedShapesIds.length > 0,
    execute: ({ actions }) => actions.layerSelection()
};

export const UnlayerCommand: Command = {
    id: 'unlayer',
    name: 'Unlayer',
    category: 'layers',
    description: 'Take selected shapes off their layers',
    icon: {
        component: LayersMinus,
        size: 24
    },
    shortcut: 'mod+alt+shift+l',
    scopes: ['layer'],
    menuOrder: 10,
    canExecute: ({ state }) => {
        const { currentDocument } = state;
        const layered = new Set(
            Object.values(currentDocument.layers).flatMap((layer) => layer.shapesIds)
        );

        return currentDocument.editableSelectedShapesIds.some((id) => layered.has(id));
    },
    execute: ({ actions }) => actions.unlayerSelection()
};

export const HighlightLayerCommand: Command = {
    id: 'highlightLayer',
    name: 'Highlight layer',
    category: 'layers',
    description: 'Show only the layer of the selected shapes, or every layer again',
    icon: {
        component: Star,
        size: 24
    },
    shortcut: 'h',
    canExecute: ({ state }) => {
        const { currentDocument } = state;
        const shown = currentDocument.shownLayerId;

        return (
            selectionLayerId(currentDocument) !== undefined ||
            (shown !== undefined && currentDocument.layers[shown] !== undefined)
        );
    },
    isOn: ({ state }) => {
        const { shownLayerId, layers } = state.currentDocument;

        return shownLayerId !== undefined && layers[shownLayerId] !== undefined;
    },
    execute: ({ actions }) => actions.highlightSelectionLayer()
};
