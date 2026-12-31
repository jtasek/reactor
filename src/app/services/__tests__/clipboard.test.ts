import { registerCommand } from 'src/app/actions/startup';
import type { ShapeInput } from 'src/app/types';
import { CopyCommand, CutCommand, PasteCommand } from 'src/commands';
import { getShapeBounds, shapeGeometry } from 'src/app/utils';
import { createTestStore } from '../../../../tests/support/store';

const shapes: ShapeInput[] = [
    { type: 'rectangle', position: { x: 10, y: 20 }, size: { width: 40, height: 30 } },
    {
        type: 'image',
        position: { x: 10, y: 20 },
        size: { width: 40, height: 20 },
        source: 'image.png'
    },
    { type: 'ellipse', position: { x: 40, y: 40 }, size: { width: 20, height: 20 } },
    { type: 'ellipse', position: { x: 30, y: 40 }, size: { width: 40, height: 20 } },
    { type: 'line', start: { x: 0, y: 0 }, end: { x: 40, y: 30 } },
    {
        type: 'path',
        position: { x: 0, y: 0 },
        points: [
            { x: 0, y: 0 },
            { x: 10, y: 20 },
            { x: 40, y: 30 }
        ]
    },
    { type: 'text', position: { x: 10, y: 40 }, value: 'abc', fontSize: 20 }
];

// Commands are registered by application startup, which the test store skips.
registerCommand(CopyCommand);
registerCommand(CutCommand);
registerCommand(PasteCommand);

function storeWith(...inputs: ShapeInput[]) {
    const { store, systemClipboard, effects } = createTestStore();

    inputs.forEach((input) => store.actions.addShape({ ...input, selected: true }));

    const document = () => store.state.currentDocument;
    const ordered = () => document().shapesIds.map((id) => document().shapes[id]);

    return { store, document, ordered, systemClipboard, effects };
}

/** Cuts as the Cut command does once the clipboard holds the text: returns it, or null. */
function cutSelected(store: ReturnType<typeof storeWith>['store']) {
    const taken = store.actions.selectionToCut();

    if (taken) {
        store.actions.removeShapes(taken.shapeIds);
    }

    return taken?.text ?? null;
}

/** Lets the system clipboard answer, as it does after the command returns. */
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe.each(shapes)('copying a $type', (shape) => {
    it('pastes into another document as it was drawn, with its name and rotation', () => {
        const { store, ordered } = storeWith({ ...shape, name: 'Original', rotation: 30 });
        const geometry = shapeGeometry(ordered()[0]);
        const copied = store.actions.copySelection();

        store.actions.newDocument();

        expect(store.actions.pasteShapes(copied!)).toBe('pasted');
        expect(ordered()).toHaveLength(1);
        expect(shapeGeometry(ordered()[0])).toEqual(geometry);
        expect(ordered()[0]).toMatchObject({
            name: 'Original',
            rotation: 30,
            selected: true,
            locked: false,
            visible: true
        });
    });
});

it('pastes into the same document offset from the copies already there', () => {
    const { store, document, ordered } = storeWith(shapes[0], shapes[2]);
    const copied = store.actions.copySelection()!;

    store.actions.pasteShapes(copied);
    store.actions.pasteShapes(copied);

    const [rectangle, circle, ...pasted] = ordered();

    expect(pasted).toHaveLength(4);
    expect(pasted.map((shape) => 'position' in shape && shape.position)).toEqual([
        { x: 20, y: 30 },
        { x: 50, y: 50 },
        { x: 30, y: 40 },
        { x: 60, y: 60 }
    ]);
    expect(new Set(document().shapesIds).size).toBe(6);
    expect([rectangle.selected, circle.selected]).toEqual([false, false]);
    expect(pasted.map((shape) => shape.selected)).toEqual([false, false, true, true]);
});

describe('pasting where the canvas was last pressed', () => {
    /** A press on empty canvas, which clears the selection. */
    const press = (store: ReturnType<typeof storeWith>['store'], x: number, y: number) => {
        store.actions.events.beginGesture({ pointerId: 1, position: { x, y } });
        store.actions.events.endGesture({ pointerId: 1, position: { x, y } });
    };

    it('centers the pasted shapes there, keeping their layout', () => {
        // A 40 by 30 rectangle at (10, 20) and a 20 by 20 ellipse at (40, 40): x 10 to 60, y 20 to 60.
        const { store, ordered } = storeWith(shapes[0], shapes[2]);
        const copied = store.actions.copySelection()!;

        press(store, 235, 140);
        store.actions.pasteShapes(copied);

        expect(ordered().slice(2)).toMatchObject([
            { type: 'rectangle', position: { x: 210, y: 120 } },
            { type: 'ellipse', position: { x: 240, y: 140 } }
        ]);
    });

    it('centers text using the destination variable’s font size', () => {
        const { store, ordered } = storeWith({
            type: 'text',
            position: { x: 10, y: 20 },
            value: 'Hello',
            fontSize: 10
        });
        const font = store.actions.createVariable({
            name: 'Font size',
            type: 'number',
            value: 10
        })!;

        store.actions.bindProperty({
            shapeIds: [ordered()[0].id],
            key: 'fontSize',
            variableId: font
        });
        const copied = store.actions.copySelection()!;

        store.actions.newDocument();
        const destinationFont = store.actions.createVariable({
            name: 'Font size',
            type: 'number',
            value: 100
        })!;
        press(store, 235, 140);

        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        expect(ordered()[0]).toMatchObject({
            fontSize: 100,
            bindings: { fontSize: destinationFont }
        });
        expect(getShapeBounds(ordered()[0])).toMatchObject({
            topLeft: { x: 85, y: 90 },
            width: 300,
            height: 100
        });
    });

    it('centers text using the destination variable’s bound text', () => {
        const { store, ordered } = storeWith({
            type: 'text',
            position: { x: 10, y: 20 },
            value: 'Ada',
            fontSize: 20
        });
        const name = store.actions.createVariable({ name: 'Name', type: 'text', value: 'Ada' })!;

        store.actions.bindProperty({ shapeIds: [ordered()[0].id], key: 'text', variableId: name });
        const copied = store.actions.copySelection()!;

        store.actions.newDocument();
        store.actions.createVariable({ name: 'Name', type: 'text', value: 'Alexandria' });
        press(store, 235, 140);

        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        expect(ordered()[0]).toMatchObject({ value: 'Alexandria' });
        expect(getShapeBounds(ordered()[0])).toMatchObject({
            topLeft: { x: 175, y: 130 },
            width: 120,
            height: 20
        });
    });

    it('centers templates after resolving added and reused variables', () => {
        const { store, ordered } = storeWith({
            type: 'text',
            position: { x: 10, y: 20 },
            value: 'Hello',
            fontSize: 20
        });
        store.actions.createVariable({ name: 'Name', type: 'text', value: 'Ada' });
        store.actions.createVariable({ name: 'Greeting', type: 'text', value: 'Hi ${Name}' });
        store.actions.setShapesProperty({
            shapeIds: [ordered()[0].id],
            key: 'text',
            value: '${Greeting}!'
        });
        const copied = store.actions.copySelection()!;

        store.actions.newDocument();
        store.actions.createVariable({ name: 'Name', type: 'text', value: 'Alexandria' });
        press(store, 235, 140);

        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        expect(ordered()[0]).toMatchObject({ value: 'Hi Alexandria!' });
        expect(getShapeBounds(ordered()[0])).toMatchObject({
            topLeft: { x: 151, y: 130 },
            width: 168,
            height: 20
        });
    });

    it('centers instances using their imported source’s destination font size', () => {
        const { store, document, ordered } = storeWith({
            type: 'text',
            position: { x: 10, y: 20 },
            value: 'Hello',
            fontSize: 10
        });
        const font = store.actions.createVariable({
            name: 'Font size',
            type: 'number',
            value: 10
        })!;

        store.actions.bindProperty({
            shapeIds: [ordered()[0].id],
            key: 'fontSize',
            variableId: font
        });
        store.actions.addComponent({ shapesIds: [ordered()[0].id] });
        const componentId = document().componentsIds[0];

        store.actions.insertComponentAt({ componentId, position: { x: 100, y: 100 } });
        const copied = store.actions.copySelection()!;

        store.actions.newDocument();
        store.actions.createVariable({ name: 'Font size', type: 'number', value: 100 });
        press(store, 235, 140);

        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        expect(getShapeBounds(ordered()[0])).toMatchObject({
            topLeft: { x: 85, y: 90 },
            width: 300,
            height: 100
        });
    });

    it('measures imported sources without applying their coordinate bindings twice', () => {
        const { store, document, ordered } = storeWith(
            {
                type: 'text',
                position: { x: 0, y: 8 },
                value: 'Hello',
                fontSize: 10
            },
            { type: 'rectangle', position: { x: 0, y: 200 }, size: { width: 10, height: 10 } }
        );
        const y = store.actions.createVariable({ name: 'Y', type: 'number', value: 0 })!;
        const font = store.actions.createVariable({ name: 'Font', type: 'number', value: 10 })!;
        const textId = ordered()[0].id;

        store.actions.bindProperty({ shapeIds: [textId], key: 'y', variableId: y });
        store.actions.bindProperty({ shapeIds: [textId], key: 'fontSize', variableId: font });
        store.actions.addComponent({ shapesIds: [...document().shapesIds] });
        const componentId = document().componentsIds[0];

        store.actions.insertComponentAt({ componentId, position: { x: 100, y: 100 } });
        const copied = store.actions.copySelection()!;

        store.actions.newDocument();
        store.actions.createVariable({ name: 'Y', type: 'number', value: 0 });
        store.actions.createVariable({ name: 'Font', type: 'number', value: 100 });
        press(store, 235, 140);

        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        const bounds = getShapeBounds(ordered()[0]);

        expect(bounds.topLeft.x + bounds.width / 2).toBe(235);
        expect(bounds.topLeft.y + bounds.height / 2).toBe(140);
    });

    it('keeps bound coordinates when placing text with a different font size', () => {
        const { store, ordered } = storeWith({
            type: 'text',
            position: { x: 10, y: 20 },
            value: 'Hello',
            fontSize: 10
        });
        const font = store.actions.createVariable({
            name: 'Font size',
            type: 'number',
            value: 10
        })!;
        const x = store.actions.createVariable({ name: 'X', type: 'number', value: 10 })!;

        store.actions.bindProperty({
            shapeIds: [ordered()[0].id],
            key: 'fontSize',
            variableId: font
        });
        store.actions.bindProperty({ shapeIds: [ordered()[0].id], key: 'x', variableId: x });
        const copied = store.actions.copySelection()!;

        store.actions.newDocument();
        store.actions.createVariable({ name: 'Font size', type: 'number', value: 100 });
        const destinationX = store.actions.createVariable({
            name: 'X',
            type: 'number',
            value: 50
        })!;
        press(store, 235, 140);

        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        expect(ordered()[0]).toMatchObject({
            position: { x: 50, y: 170 },
            fontSize: 100,
            bindings: { x: destinationX }
        });
    });

    it('centers them in the view instead once the press is out of sight', () => {
        const { store, ordered } = storeWith(shapes[0]);
        const copied = store.actions.copySelection()!;

        press(store, 200, 100);
        // The test view is 1000 by 800; panned, it shows x 2000 to 3000 and y 0 to 800.
        store.actions.tools.panCamera({ dx: -2000, dy: 0 });
        store.actions.pasteShapes(copied);

        expect(ordered()[1]).toMatchObject({ position: { x: 2480, y: 385 } });
    });

    it('forgets a press made in another document', () => {
        const { store, ordered } = storeWith(shapes[0]);
        const copied = store.actions.copySelection()!;

        press(store, 200, 100);
        store.actions.newDocument();
        store.actions.pasteShapes(copied);

        expect(ordered()[0]).toMatchObject({ position: { x: 10, y: 20 } });
    });

    it('steps a second paste off the first, as they would cover each other', () => {
        const { store, ordered } = storeWith(shapes[0]);
        const copied = store.actions.copySelection()!;

        press(store, 200, 100);
        store.actions.pasteShapes(copied);
        store.actions.pasteShapes(copied);

        expect(ordered().slice(1)).toMatchObject([
            { position: { x: 180, y: 85 } },
            { position: { x: 190, y: 95 } }
        ]);
    });
});

it('copies selected shapes in drawing order with their group, without layers or locks', () => {
    const { store, document, ordered } = storeWith(shapes[0], shapes[2]);
    const [rectangle, circle] = document().shapesIds;

    store.actions.addGroup({ shapesIds: [rectangle, circle], rotation: 30 });
    store.actions.addLayer({ id: 'layer' });
    store.actions.moveShapesToLayer({ shapeIds: [rectangle, circle], layerId: 'layer' });
    store.actions.bringShapesToFront([rectangle]);
    store.actions.lockShape(rectangle);

    const copied = store.actions.copySelection()!;

    store.actions.newDocument();
    store.actions.pasteShapes(copied);

    expect(ordered().map((shape) => shape.type)).toEqual(['ellipse', 'rectangle']);
    expect(ordered().every((shape) => !shape.locked)).toBe(true);
    expect(
        Object.values(document().groups).map((group) => ({
            rotation: group.rotation,
            types: group.shapesIds.map((id) => document().shapes[id].type)
        }))
    ).toEqual([{ rotation: 30, types: ['rectangle', 'ellipse'] }]);
    expect(Object.values(document().layers)).toEqual([]);
});

it('copies and cuts only the selected shapes that are shown', () => {
    const { store, document, ordered } = storeWith(shapes[0], shapes[2]);
    const [rectangle, circle] = document().shapesIds;

    store.actions.addLayer({ id: 'hidden', visible: false });
    store.actions.moveShapesToLayer({ shapeIds: [circle], layerId: 'hidden' });

    const copied = store.actions.copySelection()!;
    const cut = cutSelected(store)!;

    expect(document().shapesIds).toEqual([circle]);

    store.actions.newDocument();
    store.actions.pasteShapes(copied);
    store.actions.pasteShapes(cut);

    expect(ordered().map((shape) => shape.type)).toEqual(['rectangle', 'rectangle']);
    expect(ordered().every((shape) => shape.id !== rectangle)).toBe(true);
});

it('cuts the selected shapes it can delete, and keeps locked ones', () => {
    const { store, document, ordered } = storeWith(shapes[0], shapes[2]);
    const [rectangle, circle] = document().shapesIds;

    store.actions.lockShape(rectangle);

    const cut = cutSelected(store)!;

    expect(document().shapesIds).toEqual([rectangle]);

    store.actions.pasteShapes(cut);

    expect(ordered().map((shape) => shape.type)).toEqual(['rectangle', 'ellipse']);
    expect(ordered()[1]).not.toMatchObject({ id: circle });
    expect(ordered()[1]).toMatchObject({ position: { x: 40, y: 40 } });
});

it('copies and cuts nothing without a selection, and cuts nothing that is all locked', () => {
    const { store, document } = storeWith(shapes[0]);

    store.actions.lockShape(document().shapesIds[0]);

    expect(cutSelected(store)).toBeNull();
    expect(document().shapesIds).toHaveLength(1);

    store.actions.unselectShapes();

    expect(store.actions.copySelection()).toBeNull();
});

it.each([
    ['text that is not shapes', 'hello'],
    ['another format', JSON.stringify({ format: 'other', shapes: [] })],
    [
        'an invalid shape',
        JSON.stringify({
            format: 'reactor/shapes',
            shapes: [
                { type: 'ellipse', position: { x: 0, y: 0 }, radius: { x: -1, y: -1 }, name: 'c' }
            ]
        })
    ],
    [
        'an unknown shape type',
        JSON.stringify({ format: 'reactor/shapes', shapes: [{ type: 'x' }] })
    ],
    ['no shapes', JSON.stringify({ format: 'reactor/shapes', shapes: [] })],
    [
        'a pen with no points',
        JSON.stringify({
            format: 'reactor/shapes',
            shapes: [{ type: 'path', points: [], name: 'p' }]
        })
    ]
])('pastes nothing from %s', (_, text) => {
    const { store, document } = storeWith(shapes[0]);

    expect(store.actions.pasteShapes(text)).toBe('noShapes');
    expect(document().shapesIds).toHaveLength(1);
    expect(document().shapes[document().shapesIds[0]].selected).toBe(true);
});

it('answers why a paste was refused, naming the operation', () => {
    const { store, document } = storeWith(shapes[0]);
    const text = JSON.stringify({
        format: 'reactor/shapes',
        shapes: [
            {
                type: 'instance',
                componentId: 'gone',
                position: { x: 0, y: 0 },
                overrides: {},
                name: 'Card'
            }
        ]
    });

    expect(store.actions.pasteShapes(text)).toEqual({
        problem: expect.stringMatching(/^Operation 1: gone /)
    });
    expect(document().shapesIds).toHaveLength(1);
});

it('leaves the clipboard alone while typing, dragging or away from the designer', () => {
    const { store, document } = storeWith(shapes[0]);
    const copied = store.actions.copySelection()!;

    store.actions.events.startTyping();
    expect(store.actions.copySelection()).toBeNull();
    expect(store.actions.pasteShapes(copied)).toBe('notNow');
    store.actions.events.endTyping();

    store.actions.showDocuments();
    expect(cutSelected(store)).toBeNull();
    expect(store.actions.pasteShapes(copied)).toBe('notNow');
    expect(document().shapesIds).toHaveLength(1);
});

describe('the copy, cut and paste commands', () => {
    it('copy and paste through the system clipboard from the command line', async () => {
        const { store, ordered, systemClipboard } = storeWith(shapes[0]);

        expect(store.actions.submitCommandLine('copy')).toBeUndefined();
        await settle();
        expect(JSON.parse(await systemClipboard.readText())).toMatchObject({
            format: 'reactor/shapes'
        });

        expect(store.actions.submitCommandLine('Paste')).toBeUndefined();
        await settle();
        expect(ordered().map((shape) => 'position' in shape && shape.position)).toEqual([
            { x: 10, y: 20 },
            { x: 20, y: 30 }
        ]);
    });

    it('cut the selection and paste it back where it was', async () => {
        const { store, document, ordered } = storeWith(shapes[0]);

        store.actions.runCommand(CutCommand);
        await settle();
        expect(document().shapesIds).toEqual([]);

        store.actions.runCommand(PasteCommand);
        await settle();
        expect(ordered()).toMatchObject([{ position: { x: 10, y: 20 }, selected: true }]);
    });

    it('are unavailable when they have nothing to act on', () => {
        const { store, document } = storeWith(shapes[0]);

        store.actions.lockShape(document().shapesIds[0]);
        expect(store.actions.submitCommandLine('cut')).toBe('Cut is not available right now');

        store.actions.unselectShapes();
        expect(store.actions.submitCommandLine('copy')).toBe('Copy is not available right now');

        store.actions.showDocuments();
        expect(store.actions.submitCommandLine('paste')).toBe('Paste is not available right now');
    });

    it('cut keeps the shapes when the clipboard cannot be written', async () => {
        const { store, document, systemClipboard } = storeWith(shapes[0]);

        vi.spyOn(systemClipboard, 'writeText').mockRejectedValue(new Error('Denied'));
        store.actions.runCommand(CutCommand);
        await settle();

        expect(document().shapesIds).toHaveLength(1);
        expect(store.state.notifications.map(({ message }) => message)).toEqual([
            'The clipboard could not be written. Press Ctrl/Cmd+X.'
        ]);
    });

    it('paste says so when the editor got busy before the clipboard answered', async () => {
        const { store, document } = storeWith(shapes[0]);

        store.actions.runCommand(CopyCommand);
        await settle();
        store.actions.runCommand(PasteCommand);
        store.actions.showDocuments();
        await settle();

        expect(document().shapesIds).toHaveLength(1);
        expect(store.state.notifications.map(({ message }) => message)).toEqual([
            'Nothing was pasted, as the editor was busy. Paste again.'
        ]);
    });

    it('paste reports a clipboard without shapes, or one it cannot read', async () => {
        const { store, document, systemClipboard } = storeWith(shapes[0]);
        const errors = () =>
            store.state.notifications
                .filter(({ type }) => type === 'error')
                .map(({ message }) => message);

        await systemClipboard.writeText('hello');
        store.actions.runCommand(PasteCommand);
        await settle();

        vi.spyOn(systemClipboard, 'readText').mockRejectedValue(new Error('Denied'));
        store.actions.runCommand(PasteCommand);
        await settle();

        expect(document().shapesIds).toHaveLength(1);
        expect(errors()).toEqual([
            'The clipboard holds no shapes to paste.',
            'The clipboard could not be read. Allow this site to read it, or press Ctrl/Cmd+V.'
        ]);
    });
});

describe('the copy, cut and paste shortcuts', () => {
    const press = (key: string) => ({
        key,
        altKey: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false
    });

    it('are left to the browser, whose clipboard events run the commands', () => {
        const { store, document } = storeWith(shapes[0]);

        expect(store.actions.events.pressShortcut(press('c'))).toBe(false);
        expect(store.actions.events.pressShortcut(press('x'))).toBe(false);
        expect(document().shapesIds).toHaveLength(1);
    });

    it('copy and paste through the clipboard event, without the system clipboard', () => {
        const { store, ordered, systemClipboard, effects } = storeWith(shapes[0]);
        const event = new Map<string, string>();
        const data = {
            getData: (type: string) => event.get(type) ?? '',
            setData: (type: string, text: string) => void event.set(type, text)
        };
        const readText = vi.spyOn(systemClipboard, 'readText');
        const writeText = vi.spyOn(systemClipboard, 'writeText');

        effects.clipboard.during(data, () => store.actions.runCommand(CopyCommand));
        expect(JSON.parse(event.get('text/plain')!)).toMatchObject({ format: 'reactor/shapes' });

        effects.clipboard.during(data, () => store.actions.runCommand(PasteCommand));
        expect(ordered()).toHaveLength(2);
        expect(readText).not.toHaveBeenCalled();
        expect(writeText).not.toHaveBeenCalled();
    });

    it('preserves borderWidth, borderStyle, margin and sizing across copy and paste', () => {
        const { store, ordered } = storeWith({
            type: 'rectangle',
            position: { x: 10, y: 20 },
            size: { width: 80, height: 40 },
            fill: '#ffffff',
            stroke: '#111111',
            borderWidth: 3,
            borderStyle: 'dotted',
            margin: { top: 6, right: 6, bottom: 6, left: 6 },
            sizing: { width: { mode: 'fill' }, height: { mode: 'fixed' } }
        });

        const copied = store.actions.copySelection()!;
        expect(store.actions.pasteShapes(copied)).toBe('pasted');
        expect(ordered()[1]).toMatchObject({
            borderWidth: 3,
            borderStyle: 'dotted',
            margin: { top: 6, right: 6, bottom: 6, left: 6 },
            sizing: { width: { mode: 'fill' }, height: { mode: 'fixed' } }
        });
    });
});
