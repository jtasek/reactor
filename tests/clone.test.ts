import { CloneCommand } from 'src/commands/clone';
import type { ShapeInput } from 'src/app/types';
import { getShapeBounds } from 'src/app/utils';
import { createTestStore } from './support/store';

const shapes: ShapeInput[] = [
    { type: 'rectangle', position: { x: 10, y: 20 }, size: { width: 40, height: 30 } },
    {
        type: 'image',
        position: { x: 10, y: 20 },
        size: { width: 40, height: 20 },
        source: 'image.png'
    },
    { type: 'ellipse', position: { x: 50, y: 50 }, radius: { x: 10, y: 10 } },
    { type: 'ellipse', position: { x: 50, y: 50 }, radius: { x: 20, y: 10 } },
    { type: 'line', start: { x: 0, y: 0 }, end: { x: 40, y: 30 } },
    {
        type: 'path',
        points: [
            { x: 0, y: 0 },
            { x: 10, y: 20 },
            { x: 40, y: 30 }
        ]
    },
    { type: 'text', position: { x: 10, y: 40 }, value: 'abc', fontSize: 20 }
];

function cloneShape(shape: ShapeInput) {
    const { store } = createTestStore();

    store.actions.addShape({ ...shape, name: 'Original', selected: true, rotation: 30 });

    const [originalId] = store.state.currentDocument.shapesIds;

    store.actions.runCommand(CloneCommand);

    const cloneId = store.state.currentDocument.shapesIds.find((id) => id !== originalId)!;
    const get = (id: string) => store.state.currentDocument.shapes[id];

    return {
        store,
        originalId,
        original: () => get(originalId),
        clone: () => get(cloneId),
        cloneId
    };
}

describe.each(shapes)('cloning a $type', (shape) => {
    it('adds an independent copy offset by (10, 10) with fresh metadata', () => {
        const { original, clone, cloneId } = cloneShape(shape);
        const source = getShapeBounds(original());

        expect(getShapeBounds(clone())).toMatchObject({
            topLeft: { x: source.topLeft.x + 10, y: source.topLeft.y + 10 },
            width: source.width,
            height: source.height
        });
        expect(clone()).toMatchObject({
            type: shape.type,
            id: cloneId,
            key: `${shape.type}-${cloneId}`,
            // The next in its type's sequence, not its original's name.
            name: `${shape.type}-1`,
            rotation: 30,
            selected: true,
            children: []
        });
    });

    it('does not follow later edits of the original', () => {
        const { store, originalId, original, clone } = cloneShape(shape);
        const before = getShapeBounds(clone());

        store.actions.unselectShapes();
        store.actions.selectShape(originalId);
        store.actions.moveSelectedShapes({ x: 100, y: 100 });

        expect(getShapeBounds(original()).topLeft.x).toBeGreaterThan(90);
        expect(getShapeBounds(clone())).toEqual(before);
    });
});

it('does not copy the measured bounds of the original', () => {
    const { store } = createTestStore();

    store.actions.addShape({ ...shapes[0], selected: true });

    const [id] = store.state.currentDocument.shapesIds;

    store.actions.setShapeBounds({
        id,
        bounds: { topLeft: { x: 9, y: 19 }, bottomRight: { x: 51, y: 51 }, width: 42, height: 32 }
    });
    store.actions.runCommand(CloneCommand);

    const clone = Object.values(store.state.currentDocument.shapes).find(
        (shape) => shape.id !== id
    )!;

    expect(clone.bounds).toBeUndefined();
    expect(getShapeBounds(clone).topLeft).toEqual({ x: 20, y: 30 });
});

it('preserves styling, borders, box model, bindings, templates, and independent overrides when cloning', () => {
    const { store } = createTestStore();
    const brand = store.actions.createVariable({
        name: 'Brand',
        type: 'color',
        value: '#3366ff'
    })!;

    store.actions.addShape({
        type: 'rectangle',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        fill: '#3366ff',
        stroke: '#112233',
        opacity: 0.75,
        borderWidth: 4,
        borderStyle: 'dashed',
        margin: { top: 4, right: 8, bottom: 12, left: 16 },
        sizing: { width: { mode: 'fill' } },
        bindings: { fill: brand },
        selected: true
    });
    store.actions.addShape({
        type: 'text',
        position: { x: 10, y: 80 },
        value: 'Hello',
        fontSize: 16,
        fontColor: '#222222',
        template: 'Hi ${Brand}',
        selected: true
    });

    const originalIds = new Set(store.state.currentDocument.shapesIds);
    store.actions.runCommand(CloneCommand);

    const clones = Object.values(store.state.currentDocument.shapes).filter(
        (shape) => !originalIds.has(shape.id)
    );
    const rectClone = clones.find((shape) => shape.type === 'rectangle')!;
    const textClone = clones.find((shape) => shape.type === 'text')!;

    expect(rectClone).toMatchObject({
        fill: '#3366ff',
        stroke: '#112233',
        opacity: 0.75,
        borderWidth: 4,
        borderStyle: 'dashed',
        margin: { top: 4, right: 8, bottom: 12, left: 16 },
        sizing: { width: { mode: 'fill' } },
        bindings: { fill: brand }
    });
    expect(textClone).toMatchObject({
        fontColor: '#222222',
        template: 'Hi ${Brand}'
    });

    // updateShape clears stale measured bounds on geometry edits and keeps shapeSelection in sync.
    store.actions.setShapeBounds({
        id: rectClone.id,
        bounds: { topLeft: { x: 0, y: 0 }, bottomRight: { x: 80, y: 40 }, width: 80, height: 40 }
    });
    store.actions.updateShape({
        id: rectClone.id,
        size: { width: 120, height: 40 },
        selected: false
    });
    expect(store.state.currentDocument.shapes[rectClone.id].bounds).toBeUndefined();
    expect(store.state.currentDocument.shapeSelection).not.toContain(rectClone.id);
});
