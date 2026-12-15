import { inDrawingOrder } from 'src/app/drawOrder';
import { effectiveShapeOpacity, isShapeLocked, isShapeVisible } from 'src/app/utils';
import {
    readEntity,
    restoreDocuments,
    serializePersistedState
} from 'src/app/services/documentStorage';
import { projectPreview } from 'src/preview/project';
import { createCopies, deliver, edit, settle, shownDocument } from './support/collaboration';
import { createTestStore } from './support/store';

const box = (x: number) => ({
    type: 'rectangle' as const,
    position: { x, y: 0 },
    size: { width: 40, height: 30 }
});

describe('first-class logical layers', () => {
    it('supports empty blueprint layers that persist until explicitly removed', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        store.actions.addLayer({ id: 'walls', name: 'Walls', color: '#334155' });
        store.actions.addLayer({ id: 'electrical', name: 'Electrical', color: '#f59e0b' });
        store.actions.addLayer({ id: 'plumbing', name: 'Plumbing', color: '#3b82f6' });

        expect(document().layersIds).toEqual(['walls', 'electrical', 'plumbing']);

        // Drawing onto the active layer assigns shape.layerId directly.
        store.actions.setActiveLayer('electrical');
        store.actions.drawShape(box(10));
        const wireId = document().shapesIds[0];

        expect(document().shapes[wireId].layerId).toBe('electrical');

        // Moving the shape to Plumbing leaves Electrical intact (never auto-deleted).
        store.actions.moveShapesToLayer({ shapeIds: [wireId], layerId: 'plumbing' });
        expect(document().shapes[wireId].layerId).toBe('plumbing');
        expect(document().layers.electrical).toBeDefined();

        // Removing the shape leaves Plumbing intact as an empty layer.
        store.actions.removeShape(wireId);
        expect(document().layersIds).toEqual(['walls', 'electrical', 'plumbing']);

        // Empty layers survive persistence round-trip with their order and color.
        const restored = restoreDocuments(serializePersistedState(store.state))[document().id];
        expect(inDrawingOrder(restored.layers)).toEqual(['walls', 'electrical', 'plumbing']);
        expect(restored.layers.electrical.color).toBe('#f59e0b');
        expect(restored.layers.plumbing.color).toBe('#3b82f6');
    });

    it('unlayers shapes without deleting them when a layer is removed, and respects locks', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        store.actions.addLayer({ id: 'walls', name: 'Walls' });
        store.actions.setActiveLayer('walls');
        store.actions.showOnlyLayer('walls');
        store.actions.toggleLayerSelected('walls');
        store.actions.drawShape(box(0));
        const shapeId = document().shapesIds[0];

        // Locked layer cannot be removed.
        store.actions.lockLayer('walls');
        store.actions.removeLayer('walls');
        expect(document().layers.walls).toBeDefined();
        expect(document().shapes[shapeId].layerId).toBe('walls');

        // Unlocking lets removeLayer delete the layer while keeping the shape on canvas.
        store.actions.toggleLayerLocked('walls');
        store.actions.removeLayer('walls');
        expect(document().layers.walls).toBeUndefined();
        expect(document().shapes[shapeId]).toBeDefined();
        expect(document().shapes[shapeId].layerId).toBeUndefined();
        expect(store.state.session.activeLayerId).toBeNull();
        expect(store.state.session.isolatedLayerId).toBeNull();
        expect(store.state.session.selectedLayerIds.walls).toBeUndefined();
    });

    it('multiplies layer opacity with shape opacity in editor helpers and prototype preview', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        const screenId = store.actions.editFrame({
            kind: 'add',
            position: { x: 0, y: 0 },
            size: { width: 320, height: 240 }
        })!;

        store.actions.editFrame({ kind: 'update', id: screenId, changes: { kind: 'screen' } });
        store.actions.addLayer({ id: 'overlay', name: 'Overlay', opacity: 0.5 });
        store.actions.addShape({
            ...box(20),
            parentFrameId: screenId,
            layerId: 'overlay',
            opacity: 0.5
        });
        store.actions.addShape({
            ...box(80),
            parentFrameId: screenId,
            layerId: 'overlay'
        });
        store.actions.addShape({
            ...box(140),
            parentFrameId: screenId
        });

        const [both, layerOnly, plain] = document().shapesIds;

        expect(effectiveShapeOpacity(document(), document().shapes[both])).toBeCloseTo(0.25);
        expect(effectiveShapeOpacity(document(), document().shapes[layerOnly])).toBeCloseTo(0.5);
        expect(effectiveShapeOpacity(document(), document().shapes[plain])).toBeUndefined();

        const projected = projectPreview(document(), {}, [], { modes: {}, screenId });
        const opacities = projected.screens[0].nodes.map((node) => Number(node.attrs.opacity));

        expect(opacities).toHaveLength(3);
        expect(opacities[0]).toBeCloseTo(0.25);
        expect(opacities[1]).toBeCloseTo(0.5);
        expect(opacities[2]).toBeCloseTo(1);

        // Clearing opacity back to 100% omits the field cleanly and persists.
        store.actions.updateLayer({ id: 'overlay', opacity: undefined });
        expect('opacity' in document().layers.overlay).toBe(false);
        expect(effectiveShapeOpacity(document(), document().shapes[layerOnly])).toBeUndefined();
    });

    it('validates layer color, opacity and order on durable reads', () => {
        const valid = readEntity('layers', {
            id: 'l1',
            name: 'Electrical',
            order: 'a0',
            color: '#ff9900',
            opacity: 0.75,
            locked: false,
            visible: true
        });

        expect(valid).toEqual({
            id: 'l1',
            name: 'Electrical',
            order: 'a0',
            color: '#ff9900',
            opacity: 0.75,
            locked: false,
            visible: true
        });

        expect(() =>
            readEntity('layers', {
                id: 'l1',
                name: 'Bad',
                order: 'a0',
                color: 'not-a-color',
                locked: false,
                visible: true
            })
        ).toThrow('Invalid color');

        expect(() =>
            readEntity('layers', {
                id: 'l1',
                name: 'Bad',
                order: 'a0',
                opacity: 1.5,
                locked: false,
                visible: true
            })
        ).toThrow();
    });

    it('keeps activeLayerId per-tab, refuses drawing on a locked active layer, and resets on switch', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        store.actions.addLayer({ id: 'walls', name: 'Walls' });
        store.actions.setActiveLayer('walls');
        store.actions.drawShape(box(0));
        expect(document().shapes[document().shapesIds[0]].layerId).toBe('walls');

        // Locked active layer blocks new shapes from being drawn onto it.
        store.actions.lockLayer('walls');
        store.actions.drawShape(box(60));
        expect(document().shapesIds).toHaveLength(1);
        expect(isShapeLocked(document(), document().shapesIds[0])).toBe(true);

        // Switching to another document clears per-document layer session state.
        store.actions.showOnlyLayer('walls');
        const firstDocId = document().id;
        store.actions.newDocument();
        expect(store.state.session.activeLayerId).toBeNull();
        expect(store.state.session.isolatedLayerId).toBeNull();
        expect(store.state.session.selectedLayerIds).toEqual({});

        // Neither activeLayerId nor isolatedLayerId is ever serialized.
        store.actions.openDocument(firstDocId);
        store.actions.setActiveLayer('walls');
        store.actions.showOnlyLayer('walls');
        const json = JSON.stringify(serializePersistedState(store.state));
        expect(json).not.toContain('activeLayerId');
        expect(json).not.toContain('isolatedLayerId');
    });

    it('syncs layer metadata across peers and cleans local session when a peer deletes the layer', async () => {
        const copies = await createCopies(2, (store) => {
            store.actions.addLayer({ id: 'walls', name: 'Walls', color: '#112233', opacity: 0.8 });
            store.actions.addShape({ ...box(0), layerId: 'walls' });
        });
        const [a, b] = copies;
        const shapeId = shownDocument(a).shapesIds[0];

        edit(a, (actions) => {
            actions.setActiveLayer('walls');
            actions.showOnlyLayer('walls');
            actions.toggleLayerSelected('walls');
        });
        deliver(b);

        // Peer B does not receive Peer A's active/isolated/selected layer session state.
        expect(b.store.state.session.activeLayerId).toBeNull();
        expect(b.store.state.session.isolatedLayerId).toBeNull();
        expect(b.store.state.session.selectedLayerIds).toEqual({});

        // Peer B edits color and opacity -> Peer A sees both.
        edit(b, (actions) => actions.updateLayer({ id: 'walls', color: '#445566', opacity: 0.4 }));
        settle(copies);
        expect(shownDocument(a).layers.walls).toMatchObject({ color: '#445566', opacity: 0.4 });
        expect(
            effectiveShapeOpacity(shownDocument(a), shownDocument(a).shapes[shapeId])
        ).toBeCloseTo(0.4);

        // Peer B deletes the layer -> Peer A clears session refs and shape stays visible & unlayered.
        edit(b, (actions) => actions.removeLayer('walls'));
        settle(copies);
        expect(shownDocument(a).layers.walls).toBeUndefined();
        expect(shownDocument(a).shapes[shapeId].layerId).toBeUndefined();
        expect(isShapeVisible(shownDocument(a), shapeId)).toBe(true);
        expect(a.store.state.session.activeLayerId).toBeNull();
        expect(a.store.state.session.isolatedLayerId).toBeNull();
        expect(a.store.state.session.selectedLayerIds).toEqual({});

        // Undoing removeLayer on peer B restores both the layer and the shape's layerId.
        b.collaboration.undo(shownDocument(b).id);
        settle(copies);
        expect(shownDocument(a).layers.walls).toMatchObject({ color: '#445566', opacity: 0.4 });
        expect(shownDocument(a).shapes[shapeId].layerId).toBe('walls');

        copies.forEach((copy) => copy.collaboration.dispose());
    });

    it('preserves groups on no-op layer moves and refuses moving shapes onto a locked layer', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        store.actions.addLayer({ id: 'walls', name: 'Walls' });
        store.actions.addLayer({ id: 'locked-layer', name: 'Locked', locked: true });
        store.actions.addShape({ ...box(0), layerId: 'walls' });
        store.actions.addShape({ ...box(60), layerId: 'walls' });
        const [first, second] = document().shapesIds;

        store.actions.addGroup({ id: 'pair', shapesIds: [first, second] });

        // Moving one member to the layer it is already on is a no-op and keeps the group intact.
        store.actions.moveShapesToLayer({ shapeIds: [first], layerId: 'walls' });
        expect(document().groups.pair.shapesIds).toEqual([first, second]);

        // Moving shapes onto a locked target layer is refused.
        store.actions.moveShapesToLayer({ shapeIds: [first, second], layerId: 'locked-layer' });
        expect(document().shapes[first].layerId).toBe('walls');
        expect(document().shapes[second].layerId).toBe('walls');
        expect(document().groups.pair.shapesIds).toEqual([first, second]);
    });

    it('draws onto the isolated layer over activeLayerId, assigns order when undefined, and guards locked document updates', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        store.actions.addLayer({ id: 'walls', name: 'Walls', order: undefined });
        store.actions.addLayer({ id: 'electrical', name: 'Electrical' });
        expect(document().layers.walls.order).toBeTruthy();

        store.actions.setActiveLayer('walls');
        store.actions.showOnlyLayer('electrical');
        store.actions.drawShape(box(0));
        expect(document().shapes[document().shapesIds[0]].layerId).toBe('electrical');

        store.actions.lockDocument(document().id);
        store.actions.updateLayer({ id: 'walls', name: 'Renamed', color: '#ff0000', opacity: 0.2 });
        expect(document().layers.walls).toMatchObject({ name: 'Walls' });
        expect(document().layers.walls.color).toBeUndefined();
        expect(document().layers.walls.opacity).toBeUndefined();
    });
});
