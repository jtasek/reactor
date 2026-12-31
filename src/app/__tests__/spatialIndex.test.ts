import { effect } from 'alien-signals';
import { documentSpatialIndex, SpatialIndex } from 'src/app/spatialIndex';
import { rectToBox } from 'src/app/utils';
import { createTestStore } from '../../../tests/support/store';

describe('SpatialIndex (R-tree)', () => {
    it('indexes shapes, updates incrementally on move/delete, and returns viewport hits in painter order', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;

        store.actions.addShape({
            type: 'rectangle',
            position: { x: 10, y: 10 },
            size: { width: 50, height: 50 }
        });
        store.actions.addShape({
            type: 'rectangle',
            position: { x: 30, y: 30 },
            size: { width: 50, height: 50 }
        });
        store.actions.addShape({
            type: 'rectangle',
            position: { x: 1000, y: 1000 },
            size: { width: 50, height: 50 }
        });

        const [firstId, secondId, farId] = doc.shapesIds;
        const index = new SpatialIndex();
        index.sync(doc);

        expect(index.size).toBe(3);
        expect(index.queryRect(rectToBox({ x: 0, y: 0, width: 200, height: 200 }))).toEqual([
            firstId,
            secondId
        ]);

        // Move far shape into viewport and sync incrementally.
        const far = doc.shapes[farId];
        if (far.type === 'rectangle') {
            far.position = { x: 40, y: 40 };
        }
        index.sync(doc);

        expect(index.queryRect(rectToBox({ x: 0, y: 0, width: 200, height: 200 }))).toEqual([
            firstId,
            secondId,
            farId
        ]);

        // Delete the middle shape and sync incrementally.
        delete doc.shapes[secondId];
        doc.shapesIds.splice(1, 1);
        index.sync(doc);

        expect(index.size).toBe(2);
        expect(index.queryRect(rectToBox({ x: 0, y: 0, width: 200, height: 200 }))).toEqual([
            firstId,
            farId
        ]);
    });

    it('returns top-most shape on exact hitTest and respects predicates', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;

        store.actions.addShape({
            type: 'rectangle',
            position: { x: 0, y: 0 },
            size: { width: 100, height: 100 }
        });
        store.actions.addShape({
            type: 'ellipse',
            position: { x: 20, y: 20 },
            size: { width: 60, height: 60 }
        });

        const [rectId, ellipseId] = doc.shapesIds;
        const index = documentSpatialIndex(doc);

        // Center hits both; top-most ellipse wins.
        expect(index.hitTest(doc, { x: 50, y: 50 }, 4)?.id).toBe(ellipseId);

        // Corner of ellipse's bounding box misses ellipse and hits underlying rectangle.
        expect(index.hitTest(doc, { x: 22, y: 22 }, 1)?.id).toBe(rectId);

        // Predicate can filter out the top shape.
        expect(index.hitTest(doc, { x: 50, y: 50 }, 4, (shape) => shape.id !== ellipseId)?.id).toBe(
            rectId
        );
    });

    it('prefers a direct hit beneath a selected line before falling back to its box', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;
        store.actions.addShape({
            type: 'rectangle',
            position: { x: 0, y: 70 },
            size: { width: 20, height: 20 }
        });
        store.actions.addShape({
            type: 'line',
            start: { x: 0, y: 0 },
            end: { x: 100, y: 100 },
            selected: true
        });
        const [rectangle, line] = doc.shapesIds;
        const index = documentSpatialIndex(doc);

        expect(index.hitTest(doc, { x: 10, y: 80 }, 1)?.id).toBe(rectangle);
        expect(index.hitTest(doc, { x: 30, y: 80 }, 1)?.id).toBe(line);
        expect(
            index.hitTest(doc, { x: 30, y: 80 }, 1, (shape) => shape.id !== line)
        ).toBeUndefined();
    });

    it('uses rotated bounds for marquee queries with SAT precision', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;

        store.actions.addShape({
            type: 'rectangle',
            position: { x: 100, y: 100 },
            size: { width: 100, height: 20 },
            rotation: 45
        });

        const index = documentSpatialIndex(doc);

        // Center of rotated bar is hit.
        const centerHits = index.queryMarquee(
            doc,
            rectToBox({ x: 145, y: 105, width: 10, height: 10 })
        );
        expect(centerHits).toHaveLength(1);

        // Empty corner of the rotated AABB is excluded by SAT.
        const cornerHits = index.queryMarquee(
            doc,
            rectToBox({ x: 105, y: 138, width: 6, height: 6 })
        );
        expect(cornerHits).toHaveLength(0);
    });

    it('culls large scenes of 2,000 shapes accurately', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;

        for (let i = 0; i < 2000; i++) {
            const col = i % 50;
            const row = Math.floor(i / 50);
            const id = `shape-${i}`;
            doc.shapes[id] = {
                id,
                type: 'rectangle',
                name: id,
                order: String(i).padStart(6, '0'),
                locked: false,
                visible: true,
                selected: false,
                position: { x: col * 100, y: row * 100 },
                size: { width: 40, height: 40 }
            };
            doc.shapesIds.push(id);
        }

        const index = documentSpatialIndex(doc);
        expect(index.size).toBe(2000);

        // Viewport covering only the top-left 2×2 grid cells (0..150, 0..150) should match 4 shapes.
        const visible = index.queryRect(rectToBox({ x: 0, y: 0, width: 150, height: 150 }));
        expect(visible).toEqual(['shape-0', 'shape-1', 'shape-50', 'shape-51']);
    });
});

it('uses source bounds for point and marquee hits before instance measurement', () => {
    const { store } = createTestStore();
    store.actions.addShape({
        type: 'rectangle',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 }
    });
    const doc = store.state.currentDocument;
    const sourceId = doc.shapesIds[0];
    store.actions.addComponent({ id: 'component', shapesIds: [sourceId], sourceOnly: true });
    store.actions.insertComponentAt({ componentId: 'component', position: { x: 200, y: 200 } });
    const id = doc.selectedShapesIds[0];
    delete doc.shapes[id].bounds;
    const index = documentSpatialIndex(doc);
    expect(index.queryPoint({ x: 250, y: 250 })).toContain(id);
    expect(index.hitTest(doc, { x: 250, y: 250 }, 4, (s) => s.id === id)?.id).toBe(id);
    expect(
        index
            .queryMarquee(doc, { topLeft: { x: 245, y: 245 }, bottomRight: { x: 255, y: 255 } })
            .map((s) => s.id)
    ).toContain(id);

    const source = doc.shapes[sourceId];
    if (source.type === 'rectangle') {
        source.size.width = 160;
    }
    expect(documentSpatialIndex(doc).queryPoint({ x: 340, y: 250 })).toContain(id);
});

it('reuses the index for camera movement and updates on geometry changes', () => {
    const { store } = createTestStore();
    store.actions.addShape({
        type: 'rectangle',
        position: { x: 0, y: 0 },
        size: { width: 20, height: 20 }
    });
    const doc = store.state.currentDocument;
    const index = documentSpatialIndex(doc);
    const sync = vi.spyOn(index, 'sync');
    doc.camera.position.x += 20;
    doc.camera.scale = 2;
    expect(documentSpatialIndex(doc)).toBe(index);
    expect(sync.mock.calls.length).toBe(0);
    const id = doc.shapesIds[0];
    const shape = doc.shapes[id];
    if (shape.type === 'rectangle') {
        shape.position.x = 200;
    }
    expect(documentSpatialIndex(doc).queryPoint({ x: 210, y: 10 })).toEqual([id]);
    doc.shapesIds.splice(0, 1);
    delete doc.shapes[id];
    expect(documentSpatialIndex(doc).size).toBe(0);
});

it('refreshes subscribed query results and rebuilds after a manual clear', () => {
    const { store } = createTestStore();
    store.actions.addShape({
        type: 'rectangle',
        position: { x: 0, y: 0 },
        size: { width: 20, height: 20 }
    });
    const doc = store.state.currentDocument;
    const id = doc.shapesIds[0];
    const shape = doc.shapes[id];
    const hits: string[][] = [];
    const stop = effect(() => {
        hits.push(documentSpatialIndex(doc).queryPoint({ x: 10, y: 10 }));
    });
    if (shape.type === 'rectangle') {
        shape.position.x = 200;
    }
    stop();
    expect.soft(hits).toEqual([[id], []]);
    documentSpatialIndex(doc).clear();
    expect(documentSpatialIndex(doc).queryPoint({ x: 210, y: 10 })).toEqual([id]);
});
