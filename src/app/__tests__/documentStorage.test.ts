import { createDocument, createShape, createGroup, createComponent } from '../factories';
import {
    SCHEMA_VERSION,
    migratePersistedState,
    serializePersistedState,
    readEntity,
    readView,
    restoreDocuments,
    withoutDanglingReferences
} from '../services/documentStorage';

/** The IDs of the documents a save opens, or null when the save is not read at all. */
const opened = (value: unknown) => {
    const persisted = migratePersistedState(value);

    return persisted && Object.keys(persisted.documents);
};

const fixture = () => {
    const document = createDocument({ id: 'd' });
    const shape = createShape({
        type: 'rectangle',
        position: { x: 0, y: 0 },
        size: { width: 10, height: 20 },
        order: 'a0',
        name: 'shape'
    });

    document.shapes[shape.id] = shape;

    return serializePersistedState({ currentDocumentId: 'd', documents: { d: document } });
};

describe('document storage', () => {
    it('round-trips durable fields through JSON and rebuilds runtime dates', () => {
        const saved = fixture();
        const migrated = migratePersistedState(JSON.parse(JSON.stringify(saved)));
        const document = restoreDocuments(saved).d;

        expect(migrated).toEqual(saved);
        expect(document.created).toBeInstanceOf(Date);
        expect(saved.documents.d).not.toHaveProperty('shapesIds');
        expect(saved.documents.d).not.toHaveProperty('selectedShapes');
        expect(Object.values(saved.documents.d.shapes)[0]).not.toHaveProperty('selected');
    });

    it('migrates version 1 keys and discards serialized derived indexes', () => {
        const saved = fixture();
        const raw = {
            version: 1,
            currentDocumentId: 'document-1',
            documents: { 'document-1': { ...saved.documents.d, shapesIds: ['stale'] } }
        };

        const migrated = migratePersistedState(raw);

        expect(migrated?.version).toBe(SCHEMA_VERSION);
        expect(migrated?.currentDocumentId).toBe('d');
        expect(migrated?.documents.d).not.toHaveProperty('shapesIds');
    });

    it.each([null, undefined, 'reactor', [], {}])('rejects malformed data: %j', (value) => {
        expect(migratePersistedState(value)).toBeNull();
    });

    it('leaves out a document it cannot read, saying which and why', () => {
        const saved = fixture();
        const onUnreadable = vi.fn();

        saved.documents.e = { ...structuredClone(saved.documents.d), id: 'e', name: 'Old' };
        Object.values(saved.documents.e.shapes)[0].type = 'star' as 'rectangle';

        expect(
            Object.keys(migratePersistedState(saved, undefined, onUnreadable)!.documents)
        ).toEqual(['d']);
        expect(onUnreadable).toHaveBeenCalledWith({
            key: 'e',
            name: 'Old',
            reason: 'star shapes are no longer supported'
        });
        expect(
            opened({ version: 1, currentDocumentId: 'd', documents: { d: { id: 'd' } } })
        ).toEqual([]);

        delete (Object.values(saved.documents.e.shapes)[0] as { type?: string }).type;
        migratePersistedState(saved, undefined, onUnreadable);
        expect(onUnreadable).toHaveBeenLastCalledWith({
            key: 'e',
            name: 'Old',
            reason: 'damaged'
        });
    });

    it.each([-1, 0, 1.5, SCHEMA_VERSION + 1])(
        'rejects unsupported schema version %s',
        (version) => {
            expect(migratePersistedState({ ...fixture(), version })).toBeNull();
        }
    );

    it.each([0, -1, NaN, Infinity])('leaves out a document with camera scale %s', (scale) => {
        const saved = fixture();

        saved.documents.d.camera.scale = scale;

        expect(opened(saved)).toEqual([]);
    });

    it('leaves out documents with invalid dates, geometry, or table identity', () => {
        const saved = fixture();

        saved.documents.d.created = 'invalid';

        expect(opened(saved)).toEqual([]);

        const geometry = fixture();

        const [shape] = Object.values(geometry.documents.d.shapes);

        if (shape.type !== 'rectangle') {
            throw new Error('Expected a rectangle fixture');
        }

        shape.size = { width: -1, height: 10 };

        expect(opened(geometry)).toEqual([]);

        const identity = fixture();

        identity.documents.d.id = 'different';

        expect(opened(identity)).toEqual([]);
    });

    it('chooses a valid document when the current document is missing', () => {
        expect(
            migratePersistedState({ ...fixture(), currentDocumentId: 'missing' })?.currentDocumentId
        ).toBe('d');
        expect(
            migratePersistedState({
                version: SCHEMA_VERSION,
                currentDocumentId: 'd',
                documents: {}
            })
        ).toBeNull();
    });

    it('drops memberships that refer to missing shapes, as deleting them would', () => {
        const saved = fixture();
        const [shapeId] = Object.keys(saved.documents.d.shapes);
        const onRepair = vi.fn();

        saved.documents.d.groups.g = createGroup({ id: 'g', shapesIds: ['missing', shapeId] });

        const document = migratePersistedState(saved, onRepair)?.documents.d;

        expect(document?.groups.g.shapesIds).toEqual([shapeId]);
        expect(onRepair).toHaveBeenCalled();
    });

    it('drops shape frames and component parents that are missing', () => {
        const saved = fixture();
        const [shapeId] = Object.keys(saved.documents.d.shapes);
        const onRepair = vi.fn();

        saved.documents.d.shapes[shapeId].parentFrameId = 'missing';
        saved.documents.d.components.c = createComponent({ id: 'c', parentId: 'missing' });

        const document = migratePersistedState(saved, onRepair)?.documents.d;

        expect(document?.shapes[shapeId].parentFrameId).toBeUndefined();
        expect(document?.components.c.parentId).toBeUndefined();
        expect(onRepair).toHaveBeenCalled();
    });

    it('keeps a member listed twice once', () => {
        const saved = fixture();
        const [shapeId] = Object.keys(saved.documents.d.shapes);
        const onRepair = vi.fn();

        saved.documents.d.groups.g = createGroup({ id: 'g', shapesIds: [shapeId, shapeId] });

        const document = migratePersistedState(saved, onRepair)?.documents.d;

        expect(document?.groups.g.shapesIds).toEqual([shapeId]);
        expect(onRepair).toHaveBeenCalled();
    });

    it('drops a shape reference to a missing layer', () => {
        const saved = fixture();
        const [shapeId] = Object.keys(saved.documents.d.shapes);
        const onRepair = vi.fn();

        saved.documents.d.shapes[shapeId].layerId = 'missing-layer';

        const document = migratePersistedState(saved, onRepair)?.documents.d;

        expect(document?.shapes[shapeId].layerId).toBeUndefined();
        expect(onRepair).toHaveBeenCalled();
    });

    it('leaves out duplicate migrated document IDs and unsafe entity IDs', () => {
        const saved = fixture();

        expect(
            opened({
                ...saved,
                version: 1,
                documents: { one: saved.documents.d, two: saved.documents.d }
            })
        ).toEqual(['d']);

        saved.documents.d.id = '__proto__';

        expect(opened(saved)).toEqual([]);
    });

    it('reads a saved view, leaving out ids that cannot be documents and invalid cameras', () => {
        const camera = { scale: 2, position: { x: 1, y: 1 } };
        const view = readView(
            JSON.parse(
                `{"currentDocumentId":"__proto__","cameras":{"__proto__":${JSON.stringify(camera)},"d":${JSON.stringify(camera)},"e":{"scale":0}}}`
            )
        );

        expect(view).toEqual({ currentDocumentId: undefined, cameras: { d: camera } });
        expect(readView('not a view')).toEqual({ currentDocumentId: undefined, cameras: {} });
    });
});

describe('saved guides', () => {
    const guide = (orientation: unknown) => ({
        id: 'r1',
        name: 'Guide',
        visible: true,
        locked: false,
        orientation,
        position: { x: 1, y: 2 }
    });

    it('keep their orientation as the words they were saved with', () => {
        expect(readEntity('guides', guide('vertical'))).toMatchObject({ orientation: 'vertical' });
        expect(readEntity('guides', guide('horizontal'))).toMatchObject({
            orientation: 'horizontal'
        });
    });

    it('refuse any other orientation', () => {
        expect(() => readEntity('guides', guide('diagonal'))).toThrow('Invalid orientation');
        expect(() => readEntity('guides', guide(0))).toThrow('Invalid orientation');
    });
});

describe('saved components', () => {
    const exists = () => true;

    it('stay as saved when they refer to nothing missing', () => {
        const shape = createShape({
            type: 'text',
            name: 'Label',
            order: 'a0',
            value: 'Go',
            position: { x: 0, y: 0 }
        });
        const component = createComponent({
            id: 'button',
            name: 'Button',
            shapesIds: [shape.id],
            props: [{ id: 'label', shapeId: shape.id, key: 'text', label: 'Label' }]
        });
        const document = createDocument({
            id: 'd',
            shapes: { [shape.id]: shape },
            components: { button: component }
        });
        const onRepair = vi.fn();

        migratePersistedState(
            serializePersistedState({ currentDocumentId: 'd', documents: { d: document } }),
            onRepair
        );

        expect(withoutDanglingReferences('components', component, exists)).toBe(component);
        expect(onRepair).not.toHaveBeenCalled();
    });

    it('lose properties of shapes they no longer hold', () => {
        const component = createComponent({
            id: 'button',
            name: 'Button',
            shapesIds: [],
            props: [{ id: 'label', shapeId: 'gone', key: 'text', label: 'Label' }]
        });

        expect(withoutDanglingReferences('components', component, exists)).toEqual({
            ...component,
            props: []
        });
    });
});
