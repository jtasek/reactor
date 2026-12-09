// @vitest-environment jsdom
import { act, createElement, Profiler } from 'react';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';
import { StoreProvider } from 'src/store';
import { registerEditor } from 'src/pages/registerEditor';
import { Shape } from 'src/ui/components/Shape/Shape';
import { containerStatesOf } from 'src/app/containerState';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { documentHistory, isGuideSelected } from 'src/app/session';
import { createTestStore } from './support/store';

declare global {
    var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('ephemeral editor session state', () => {
    it('tracks hover in session.hoveredShapeId and only re-renders affected shapes', () => {
        registerEditor();
        const { store } = createTestStore();
        for (const x of [0, 40, 80]) {
            store.actions.addShape({
                type: 'rectangle',
                position: { x, y: 0 },
                size: { width: 20, height: 20 },
                selected: false
            });
        }
        const [a, b, c] = store.state.currentDocument.shapesIds;
        expect('active' in store.state.currentDocument.shapes[a]).toBe(false);

        const states = containerStatesOf(store.state.currentDocument);
        const renders = { a: vi.fn(), b: vi.fn(), c: vi.fn() };
        const container = document.createElement('div');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        container.appendChild(svg);
        document.body.appendChild(container);
        const root = createRoot(svg);

        act(() => {
            root.render(
                createElement(
                    StoreProvider,
                    { value: store },
                    createElement(
                        Profiler,
                        { id: 'a', onRender: renders.a },
                        createElement(Shape, { shapeId: a, states })
                    ),
                    createElement(
                        Profiler,
                        { id: 'b', onRender: renders.b },
                        createElement(Shape, { shapeId: b, states })
                    ),
                    createElement(
                        Profiler,
                        { id: 'c', onRender: renders.c },
                        createElement(Shape, { shapeId: c, states })
                    )
                )
            );
        });

        expect(renders.a).toHaveBeenCalledTimes(1);
        expect(renders.b).toHaveBeenCalledTimes(1);
        expect(renders.c).toHaveBeenCalledTimes(1);

        // Hovering `a` only updates `a`'s outline, not `b` or `c`.
        act(() => {
            store.actions.activateShape(a);
        });
        expect(store.state.session.hoveredShapeId).toBe(a);
        expect(renders.a).toHaveBeenCalledTimes(2);
        expect(renders.b).toHaveBeenCalledTimes(1);
        expect(renders.c).toHaveBeenCalledTimes(1);

        // Moving hover from `a` to `b` updates `a` and `b`, never `c`.
        act(() => {
            store.actions.activateShape(b);
        });
        expect(store.state.session.hoveredShapeId).toBe(b);
        expect(renders.a).toHaveBeenCalledTimes(3);
        expect(renders.b).toHaveBeenCalledTimes(2);
        expect(renders.c).toHaveBeenCalledTimes(1);

        act(() => {
            root.unmount();
        });
        container.remove();

        // Removing the hovered shape clears `hoveredShapeId`.
        store.actions.removeShapes([b]);
        expect(store.state.session.hoveredShapeId).toBeNull();
    });

    it('resets active-document session fields on document switch and cleans up deleted history', () => {
        const { store } = createTestStore();
        const firstId = store.state.currentDocumentId;

        store.actions.addShape({
            type: 'rectangle',
            position: { x: 0, y: 0 },
            size: { width: 20, height: 20 },
            selected: false
        });
        const [shapeId] = store.state.currentDocument.shapesIds;
        store.actions.ui.showControl('guides');
        store.actions.addGuide({ id: 'g1', orientation: 'vertical', position: { x: 50, y: 0 } });

        store.actions.activateShape(shapeId);
        store.actions.search('rect');
        store.actions.selectExplorerLayer(null);
        store.actions.selectGuide('g1');
        store.actions.setDocumentHistory({
            documentId: firstId,
            history: { canUndo: true, canRedo: false }
        });

        expect(store.state.session.hoveredShapeId).toBe(shapeId);
        expect(store.state.session.filter).toBe('rect');
        expect(isGuideSelected(store.state.session, 'g1')).toBe(true);
        expect(documentHistory(store.state, firstId)).toEqual({ canUndo: true, canRedo: false });

        // None of these ephemeral fields leak into persisted document JSON.
        const saved = serializePersistedState(store.state);
        expect(saved.documents[firstId]).not.toHaveProperty('filter');
        expect(saved.documents[firstId]).not.toHaveProperty('history');
        expect(saved.documents[firstId]).not.toHaveProperty('surfaceSelected');
        expect(saved.documents[firstId].guides.g1).not.toHaveProperty('selected');
        expect(saved.documents[firstId].shapes[shapeId]).not.toHaveProperty('active');

        // Re-opening the same document keeps session state intact.
        store.actions.openDocument(firstId);
        expect(store.state.session.hoveredShapeId).toBe(shapeId);
        expect(store.state.session.filter).toBe('rect');
        expect(isGuideSelected(store.state.session, 'g1')).toBe(true);

        // Removing a hovered shape via removeShape clears hoveredShapeId.
        store.actions.removeShape(shapeId);
        expect(store.state.session.hoveredShapeId).toBeNull();

        // Switching to a new document clears active-document session flags but keeps firstId's history.
        store.actions.newDocument();
        expect(store.state.session.hoveredShapeId).toBeNull();
        expect(store.state.session.filter).toBe('');
        expect(store.state.session.surfaceSelected).toBe(false);
        expect(store.state.session.selectedGuideIds).toEqual({});
        expect(documentHistory(store.state, firstId)).toEqual({ canUndo: true, canRedo: false });

        // Removing the first document cleans up its history entry.
        store.actions.removeDocument(firstId);
        expect(store.state.session.historyByDocument[firstId]).toBeUndefined();
    });
});
