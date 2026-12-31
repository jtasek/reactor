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

        return currentDocument.editableSelectedShapesIds.some((id) => {
            const layerId = currentDocument.shapes[id]?.layerId;

            return Boolean(layerId && currentDocument.layers[layerId]);
        });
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

        return (
            selectionLayerId(currentDocument) !== undefined ||
            currentDocument.isolatedLayerId !== null
        );
    },
    isOn: ({ state }) => state.currentDocument.isolatedLayerId !== null,
    execute: ({ actions }) => actions.highlightSelectionLayer()
};
