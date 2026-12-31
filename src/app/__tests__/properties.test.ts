import { createShape } from '../factories';
import { SHAPE_PROPERTIES, applyProperty, groupRows, sharedProperties } from '../properties';
import type { ShapeInput } from '../types';
import { createTestStore } from '../../../tests/support/store';

const rect = () =>
    createShape({
        type: 'rectangle',
        position: { x: 10, y: 20 },
        size: { width: 40, height: 30 },
        name: 'Box',
        order: 'a0'
    });
const text = () =>
    createShape({
        type: 'text',
        position: { x: 0, y: 40 },
        value: 'a',
        fontSize: 20,
        order: 'a0',
        name: 'shape'
    });
const property = (key: string) => SHAPE_PROPERTIES.find((item) => item.key === key)!;

function setup(...inputs: ShapeInput[]) {
    const { store } = createTestStore();

    inputs.forEach((input) => store.actions.addShape(input));

    const ids = [...store.state.currentDocument.shapesIds];
    const shape = (index: number) => store.state.currentDocument.shapes[ids[index]];
    const rows = (indexes = ids.map((_, index) => index)) =>
        Object.fromEntries(
            sharedProperties(indexes.map(shape), store.state.currentDocument).map(
                ({ property, value, mixed, readOnly }) => [
                    property.key,
                    { value: mixed ? 'mixed' : value, readOnly }
                ]
            )
        );
    const set = (key: string, value: string | number | boolean) =>
        store.actions.setShapesProperty({ shapeIds: ids, key, value });

    return { store, ids, shape, rows, set };
}

const rectInput = (x: number, name = 'Box'): ShapeInput => ({
    type: 'rectangle',
    position: { x, y: 20 },
    size: { width: 40, height: 30 },
    name
});
const lineInput: ShapeInput = {
    type: 'line',
    start: { x: 100, y: 0 },
    end: { x: 140, y: 60 }
};
const textInput = (value: string): ShapeInput => ({
    type: 'text',
    position: { x: 0, y: 40 },
    value,
    fontSize: 20
});

describe('applyProperty()', () => {
    it('ignores values of the wrong type or out of range', () => {
        const shape = rect();

        applyProperty(property('x'), shape, '99');
        applyProperty(property('x'), shape, Number.NaN);
        applyProperty(property('rotation'), shape, Infinity);
        applyProperty(property('name'), shape, '   ');
        applyProperty(property('locked'), shape, 'yes');

        expect(shape).toMatchObject({
            position: { x: 10 },
            rotation: 0,
            name: 'Box',
            locked: false
        });
    });

    it('never leaves a text shape empty or without a size', () => {
        const label = text();

        applyProperty(property('text'), label, '  ');
        applyProperty(property('fontSize'), label, 0);

        expect(label).toMatchObject({ value: 'a', fontSize: 20 });
    });

    it('does not write read-only properties', () => {
        const shape = rect();

        applyProperty({ ...property('width'), write: undefined }, shape, 99);

        expect(shape).toMatchObject({ size: { width: 40 } });
    });
});

describe('groupRows()', () => {
    const row = (key: string) => ({ property: property(key), mixed: false, readOnly: false });

    it('lists each section once, in the order its first property appears', () => {
        const sections = groupRows(['text', 'name', 'fontSize', 'x'].map(row)).map(
            ({ group, rows }) => [group, rows.map(({ property }) => property.key)]
        );

        expect(sections).toEqual([
            ['Text', ['text', 'fontSize']],
            ['Identity', ['name']],
            ['Layout', ['x']]
        ]);
    });

    it('puts every property in a section', () => {
        const groups = groupRows(SHAPE_PROPERTIES.map(({ key }) => row(key))).map(
            ({ group }) => group
        );

        expect(groups).toEqual(['Identity', 'Layout', 'Appearance', 'Border', 'State', 'Text']);
    });
});

describe('sharedProperties()', () => {
    it('lists the properties of a single shape with their values', () => {
        const { rows } = setup(rectInput(10));

        expect(rows()).toEqual({
            name: { value: 'Box', readOnly: false },
            x: { value: 10, readOnly: false },
            y: { value: 20, readOnly: false },
            width: { value: 40, readOnly: false },
            height: { value: 30, readOnly: false },
            cornerRadius: { value: 0, readOnly: false },
            rotation: { value: 0, readOnly: false },
            visible: { value: true, readOnly: false },
            locked: { value: false, readOnly: false },
            opacity: { value: 100, readOnly: false },
            fill: { value: '', readOnly: false },
            stroke: { value: '', readOnly: false },
            borderWidth: { value: 2, readOnly: false },
            borderStyle: { value: 'solid', readOnly: false }
        });
    });

    it('marks differing values as mixed and only offers properties every shape has', () => {
        const { rows } = setup(rectInput(10), rectInput(50), textInput('a'), textInput('b'));

        expect(rows([0, 1])).toMatchObject({ x: { value: 'mixed' }, y: { value: 20 } });
        expect(rows([0, 2])).not.toHaveProperty('text');
        expect(rows([2, 3])).toMatchObject({ text: { value: 'mixed' }, fontSize: { value: 20 } });
    });

    it('compares numbers as shown, so float noise is not mixed', () => {
        const { rows } = setup(rectInput(10.001), rectInput(10.004));

        expect(rows()).toMatchObject({ x: { value: 10 } });
    });

    it('shows the box in whole numbers and other numbers to two places', () => {
        const { rows, set } = setup({
            type: 'rectangle',
            position: { x: 10.4, y: 20 },
            size: { width: 270.28, height: 30.6 }
        });
        set('rotation', 12.345);

        expect(rows()).toMatchObject({
            x: { value: 10 },
            width: { value: 270 },
            height: { value: 31 },
            rotation: { value: 12.35 }
        });
    });

    it('offers nothing for an empty selection', () => {
        const { store } = setup();

        expect(sharedProperties([], store.state.currentDocument)).toEqual([]);
    });

    it('shows locks from layers as locked and read-only', () => {
        const { store, ids, rows } = setup(rectInput(10));

        store.actions.addLayer({ id: 'layer' });
        store.actions.moveShapesToLayer({ shapeIds: [ids[0]], layerId: 'layer' });
        store.actions.lockLayer('layer');

        expect(rows()).toMatchObject({
            name: { readOnly: false },
            x: { readOnly: true },
            locked: { value: true, readOnly: true }
        });
    });

    it('lets a shape locked by its own flag be unlocked, but not moved', () => {
        const { store, ids, rows } = setup(rectInput(10));

        store.actions.lockShape(ids[0]);

        expect(rows()).toMatchObject({
            x: { readOnly: true },
            locked: { value: true, readOnly: false }
        });
    });
});

describe('setShapesProperty', () => {
    it('applies a value to every shape, whatever its geometry', () => {
        const { set, shape } = setup(rectInput(10), lineInput);

        set('x', 300);
        set('rotation', 45);

        expect(shape(0)).toMatchObject({ position: { x: 300, y: 20 }, rotation: 45 });
        expect(shape(1)).toMatchObject({ start: { x: 300, y: 0 }, end: { x: 340, y: 60 } });
    });

    it('only changes metadata on locked shapes', () => {
        const { store, ids, set, shape } = setup(rectInput(10), lineInput);

        store.actions.lockShape(ids[0]);
        set('x', 300);
        set('name', 'Renamed');

        expect(shape(0)).toMatchObject({ position: { x: 10 }, name: 'Renamed' });
        expect(shape(1)).toMatchObject({ start: { x: 300 }, name: 'Renamed' });

        set('locked', false);

        expect(shape(0).locked).toBe(false);
    });

    it('cannot unlock a shape locked by its layer, or change anything in a locked document', () => {
        const { store, ids, set, shape } = setup(rectInput(10, 'Box'));

        store.actions.addLayer({ id: 'layer' });
        store.actions.moveShapesToLayer({ shapeIds: [ids[0]], layerId: 'layer' });
        store.actions.lockLayer('layer');
        set('locked', true);
        set('locked', false);

        expect(shape(0).locked).toBe(false);

        store.actions.updateDocument({ id: store.state.currentDocumentId, locked: true });
        set('name', 'Renamed');
        set('visible', false);

        expect(shape(0)).toMatchObject({ name: 'Box', visible: true });
    });

    it('ignores unknown properties', () => {
        const { set, shape } = setup(rectInput(10));

        set('colour', 'red');

        expect(shape(0)).not.toHaveProperty('colour');
    });
});
