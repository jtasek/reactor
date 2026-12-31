import { registerTool } from 'src/app/actions/startup';
import { RectTool } from 'src/tools/components/Rect';
import { createTestStore } from '../../../tests/support/store';
import {
    createCopies,
    edit,
    settle,
    shownDocument,
    DOCUMENT_ID
} from '../../../tests/support/collaboration';

registerTool(RectTool);

type Store = ReturnType<typeof createTestStore>['store'];

const addFrame = (store: Store, x = 100, y = 100, width = 400, height = 300) =>
    store.actions.editFrame({ kind: 'add', position: { x, y }, size: { width, height } })!;

const addShape = (store: Store, x: number, y: number) => {
    store.actions.addShape({
        type: 'rectangle',
        position: { x, y },
        size: { width: 40, height: 40 }
    });

    return store.state.currentDocument.shapesIds.at(-1)!;
};

const draw = (store: Store, from: number, to: number) => {
    store.actions.tools.activateTool('rectangle');
    store.actions.events.beginGesture({ pointerId: 1, position: { x: from, y: from } });
    store.actions.events.endGesture({ pointerId: 1, position: { x: to, y: to } });

    return store.state.currentDocument.shapesIds.at(-1)!;
};

const press = (store: Store, x: number, y: number) => {
    store.actions.tools.activateTool('select');
    store.actions.events.beginGesture({ pointerId: 1, position: { x, y }, free: true });
};
const moveTo = (store: Store, x: number, y: number) =>
    store.actions.events.movePointer({ pointerId: 1, position: { x, y }, free: true });
const release = (store: Store, x: number, y: number) =>
    store.actions.events.endGesture({ pointerId: 1, position: { x, y }, free: true });

const parentOf = (store: Store, id: string) => store.state.currentDocument.shapes[id].parentFrameId;

describe('what is put on a frame joins it', () => {
    it('takes in a shape drawn fully inside, and none that crosses its edge', () => {
        const { store } = createTestStore();
        const frame = addFrame(store);

        expect(parentOf(store, draw(store, 150, 200))).toBe(frame);
        expect(parentOf(store, draw(store, 50, 200))).toBeUndefined();
    });

    it('keeps a shape out while Space is held', () => {
        const { store } = createTestStore();
        addFrame(store);
        store.state.events.pointer.inside = true;
        store.actions.events.holdSpace(true);

        expect(parentOf(store, draw(store, 150, 200))).toBeUndefined();
    });

    it('uses the smallest frame around the shape, but not a stack or a locked frame', () => {
        const { store } = createTestStore();
        const outer = addFrame(store);
        const inner = addFrame(store, 120, 120, 200, 200);

        expect(store.state.currentDocument.frames[inner].parentFrameId).toBe(outer);
        expect(parentOf(store, draw(store, 150, 200))).toBe(inner);

        store.actions.editFrame({ kind: 'toggle', id: inner, flag: 'locked' });
        expect(parentOf(store, draw(store, 210, 240))).toBe(outer);
    });

    it('joins and leaves by dragging, outlining the frame on the way', () => {
        const { store } = createTestStore();
        const frame = addFrame(store);
        const shape = addShape(store, 600, 200);

        press(store, 620, 220);
        moveTo(store, 220, 220);
        const { gesture } = store.state.events.pointer;
        expect(gesture.kind === 'moving' && gesture.joining).toEqual([frame]);
        release(store, 220, 220);
        expect(parentOf(store, shape)).toBe(frame);

        // Still on the frame's edge, so still in it.
        press(store, 220, 220);
        release(store, 500, 220);
        expect(parentOf(store, shape)).toBe(frame);

        press(store, 500, 220);
        release(store, 700, 220);
        expect(parentOf(store, shape)).toBeUndefined();
    });

    it('moves a group as one', () => {
        const { store } = createTestStore();
        const frame = addFrame(store);
        const shapes = [addShape(store, 600, 200), addShape(store, 660, 200)];
        store.actions.addGroup({ shapesIds: shapes });

        press(store, 620, 220);
        release(store, 180, 220);
        expect(shapes.map((id) => parentOf(store, id))).toEqual([frame, frame]);
    });

    it('puts a shape dropped on a page into the page, where it was dropped', () => {
        const { store } = createTestStore();
        const page = addFrame(store);
        store.actions.editFrame({ kind: 'update', id: page, changes: { kind: 'screen' } });
        const view = Object.values(store.state.currentDocument.frames).find(
            ({ kind }) => kind === 'view'
        )!;
        store.actions.editFrame({
            kind: 'update',
            id: view.id,
            changes: { position: { x: 1000, y: 100 } }
        });
        const shape = addShape(store, 600, 200);

        press(store, 620, 220);
        release(store, 1120, 220);

        expect(store.state.currentDocument.shapes[shape]).toMatchObject({
            parentFrameId: page,
            position: { x: 200, y: 200 }
        });
    });
});

it('brings along what lies on a frame that becomes a page, and says so', async () => {
    const [copy] = await createCopies(1);
    const { store } = copy;
    const frame = addFrame(store);
    const inside = [addShape(store, 150, 150), addShape(store, 250, 150)];
    const outside = addShape(store, 480, 150);
    copy.collaboration.flush();

    edit(copy, (actions) =>
        actions.editFrame({ kind: 'update', id: frame, changes: { kind: 'screen' } })
    );

    expect(inside.map((id) => parentOf(store, id))).toEqual([frame, frame]);
    expect(parentOf(store, outside)).toBeUndefined();
    expect(store.state.session.notice).toMatchObject({ text: '2 shapes moved into Frame' });

    store.actions.takeBackNotice();
    expect(inside.map((id) => parentOf(store, id))).toEqual([undefined, undefined]);
    expect(store.state.currentDocument.frames[frame].kind).toBe('frame');
    expect(store.state.session.notice).toBeNull();
});

it('withdraws the Undo of what a page took in, once something else changes', async () => {
    const [copy] = await createCopies(1);
    const { store } = copy;
    const frame = addFrame(store);
    const inside = addShape(store, 150, 150);
    const makePage = () =>
        edit(copy, (actions) =>
            actions.editFrame({ kind: 'update', id: frame, changes: { kind: 'screen' } })
        );

    // Even right after another edit, Undo takes back the page alone.
    makePage();
    store.actions.takeBackNotice();
    expect(store.state.currentDocument.frames[frame].kind).toBe('frame');
    expect(parentOf(store, inside)).toBeUndefined();

    makePage();
    expect(store.state.session.notice).not.toBeNull();
    edit(copy, () => addShape(store, 900, 900));
    expect(store.state.session.notice).toBeNull();

    copy.collaboration.undo(DOCUMENT_ID);
    makePage();
    copy.collaboration.undo(DOCUMENT_ID);
    expect(store.state.session.notice).toBeNull();
});

it('offers back a selected shape that another person deletes, but not one undone here', async () => {
    let shape = '';
    const copies = await createCopies(2, (store) => {
        shape = addShape(store, 10, 10);
    });
    const [first, second] = copies;
    first.store.actions.selectShape(shape);
    edit(second, (actions) => actions.removeShapes([shape]));
    settle(copies);

    expect(shownDocument(first).shapes[shape]).toBeUndefined();
    expect(first.store.state.session.notice).toMatchObject({
        documentId: DOCUMENT_ID,
        kind: 'deleted'
    });

    first.store.actions.takeBackNotice();
    first.collaboration.flush();
    settle(copies);
    expect(shownDocument(second).shapes[shape]).toMatchObject({ position: { x: 10, y: 10 } });

    first.store.actions.selectShape(shape);
    first.collaboration.undo(DOCUMENT_ID);
    expect(shownDocument(first).shapes[shape]).toBeUndefined();
    expect(first.store.state.session.notice).toBeNull();
});
