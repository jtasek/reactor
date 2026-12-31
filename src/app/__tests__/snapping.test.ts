import { registerCommand } from 'src/app/actions/startup';
import { groupFrame, shownShapesIds } from 'src/app/membership';
import { GroupCommand } from 'src/commands/group';
import { linesOnEdges, snapMarks, snapMove, snapTargetPoints, targetLines } from 'src/app/snapping';
import { isShapeVisible } from 'src/app/utils';
import type { Box, ResizeHandlerType, ShapeInput } from 'src/app/types';
import { createTestStore } from '../../../tests/support/store';

const box = (left: number, top: number, width: number, height: number): Box => ({
    topLeft: { x: left, y: top },
    bottomRight: { x: left + width, y: top + height },
    width,
    height
});

describe('snapping a moved box', () => {
    // A target 100 to 200 across and down: lines at 100, 150 and 200 on each axis.
    const targets = targetLines([box(100, 100, 100, 100)]);
    const moved = box(0, 0, 40, 40);

    it('pulls the nearest of its edges and center onto a line within reach', () => {
        // Left edge 97 is 3 short of 100; nothing on y is within 5.
        expect(snapMove(moved, { x: 97, y: 20 }, targets, 5)).toEqual({
            delta: { x: 100, y: 20 },
            lines: { x: 100, y: null },
            gaps: []
        });
        // The left edge 156 is 6 past 150, but the right edge 196 is 4 short of 200,
        // which wins; the bottom 152 is 2 past 150.
        expect(snapMove(moved, { x: 156, y: 112 }, targets, 5)).toEqual({
            delta: { x: 160, y: 110 },
            lines: { x: 200, y: 150 },
            gaps: []
        });
    });

    it('keeps the lines sorted, so the nearest is found among many', () => {
        const many = targetLines([300, 0, 900, 600].map((left) => box(left, 0, 10, 10)));

        expect(many.xs).toEqual([0, 5, 10, 300, 305, 310, 600, 605, 610, 900, 905, 910]);
        // Boxes in a row share their tops, middles and bottoms: each line is kept once.
        expect(many.ys).toEqual([0, 5, 10]);
        // Left edge 598, center 603 and right edge 608 are each 2 from a line; the left wins.
        expect(snapMove(box(0, 0, 10, 10), { x: 598, y: 40 }, many, 5).delta).toEqual({
            x: 600,
            y: 40
        });
    });

    it('leaves the move as it is beyond reach', () => {
        expect(snapMove(moved, { x: 50, y: 50 }, targets, 5)).toEqual({
            delta: { x: 50, y: 50 },
            lines: { x: null, y: null },
            gaps: []
        });
    });
});

describe('marking what a moved box snapped to', () => {
    // Targets: one at 100 to 200 across and down, and one at 300 to 340 across, 100 to 140 down.
    const targets = targetLines([box(100, 100, 100, 100), box(300, 100, 40, 40)]);

    it('marks the points of the box and the targets on each line, and spans them', () => {
        // The moved box's left edge on x 100, below the first target.
        expect(snapMarks({ x: 100, y: null }, box(100, 250, 40, 40), targets)).toEqual([
            {
                axis: 'x',
                from: { x: 100, y: 100 },
                to: { x: 100, y: 290 },
                boxPoints: [
                    { x: 100, y: 250 },
                    { x: 100, y: 270 },
                    { x: 100, y: 290 }
                ],
                targetPoints: [
                    { x: 100, y: 100 },
                    { x: 100, y: 150 },
                    { x: 100, y: 200 }
                ]
            }
        ]);
    });

    it('marks every target on the line, each point once', () => {
        // The moved box's top on y 100, between the two targets: both tops are on it.
        const [mark] = snapMarks({ x: null, y: 100 }, box(220, 100, 40, 40), targets);

        expect(mark).toMatchObject({ axis: 'y', from: { x: 100, y: 100 }, to: { x: 340, y: 100 } });
        expect(mark.targetPoints.map((point) => point.x)).toEqual([100, 150, 200, 300, 320, 340]);
        expect(mark.boxPoints.map((point) => point.x)).toEqual([220, 240, 260]);
    });

    it('marks both lines when both snapped, with the corner they meet at', () => {
        const marks = snapMarks({ x: 200, y: 200 }, box(200, 200, 40, 40), targets);

        expect(marks.map((mark) => mark.axis)).toEqual(['x', 'y']);
        expect(marks[0].targetPoints).toContainEqual({ x: 200, y: 200 });
        expect(marks[1].boxPoints).toContainEqual({ x: 200, y: 200 });
    });

    it('keeps the axis of a line whose points all lie at one place', () => {
        // A flat box on x 100 at y 100, where the first target's corner is.
        const [mark] = snapMarks({ x: 100, y: null }, box(100, 100, 0, 0), targetLines([]));

        expect(mark.axis).toBe('x');
    });

    it('takes edges equal but for float noise as one line, with all their points', () => {
        const noisy = targetLines([box(30, 0, 10, 10), box(30.000000000000004, 50, 10, 10)]);

        expect(noisy.xs.filter((x) => Math.abs(x - 30) < 0.001)).toEqual([30]);
        expect(snapTargetPoints({ x: 30, y: null }, noisy).map((point) => point.y)).toEqual([
            0, 5, 10, 50, 55, 60
        ]);
    });

    it('marks nothing without a line', () => {
        expect(snapMarks({ x: null, y: null }, box(0, 0, 10, 10), targets)).toEqual([]);
    });
});

describe('dragging shapes', () => {
    const square = (x: number, y: number): ShapeInput => ({
        type: 'rectangle',
        position: { x, y },
        size: { width: 40, height: 40 },
        selected: false
    });

    function twoSquares() {
        const { store, effects } = createTestStore();

        store.actions.addShape(square(0, 0));
        store.actions.addShape(square(200, 100));

        const [moved] = store.state.currentDocument.shapesIds;
        const { events } = store.actions;
        const position = () => {
            const shape = store.state.currentDocument.shapes[moved];

            return shape.type === 'rectangle' ? shape.position : null;
        };

        return { store, effects, events, position };
    }

    it('snaps the dragged shape to the other shapes and shows the line it snapped to', () => {
        const { store, events, position } = twoSquares();

        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        // Its left edge would be at 197, three short of the other's at 200.
        events.movePointer({ pointerId: 1, position: { x: 217, y: 50 } });

        expect(position()).toEqual({ x: 200, y: 30 });

        const { gesture } = store.state.events.pointer;

        expect(gesture.kind === 'moving' && gesture.snapLines).toEqual({ x: 200, y: null });

        events.endGesture({ pointerId: 1, position: { x: 217, y: 50 } });

        expect(position()).toEqual({ x: 200, y: 30 });
        expect(store.state.events.pointer.gesture.kind).toBe('idle');
    });

    it('does not snap to a hidden component source', () => {
        const { store, events, position } = twoSquares();
        const sourceId = store.state.currentDocument.shapesIds[1];
        store.actions.addComponent({ id: 'source', shapesIds: [sourceId], sourceOnly: true });

        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        events.movePointer({ pointerId: 1, position: { x: 217, y: 50 } });

        expect(position()).toEqual({ x: 197, y: 30 });
        const { gesture } = store.state.events.pointer;
        expect(gesture.kind === 'moving' && gesture.snapLines).toEqual({ x: null, y: null });
    });

    it('puts the shapes back exactly when a snapped drag is canceled', () => {
        const { store, events, position } = twoSquares();

        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        events.movePointer({ pointerId: 1, position: { x: 217, y: 50 } });
        events.movePointer({ pointerId: 1, position: { x: 150, y: 70 } });
        events.movePointer({ pointerId: 1, position: { x: 216, y: 52 } });
        events.cancelGesture(1);

        expect(position()).toEqual({ x: 0, y: 0 });
        expect(store.state.events.pointer.gesture.kind).toBe('idle');
    });

    it('takes the lines to snap to once a drag begins, not for a click', () => {
        const { events, effects } = twoSquares();
        const take = vi.spyOn(effects.dragTargets, 'take');

        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        events.endGesture({ pointerId: 1, position: { x: 21, y: 20 } });
        expect(take).not.toHaveBeenCalled();

        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        events.movePointer({ pointerId: 1, position: { x: 60, y: 20 } });
        events.movePointer({ pointerId: 1, position: { x: 90, y: 20 } });
        events.endGesture({ pointerId: 1, position: { x: 90, y: 20 } });
        expect(take).toHaveBeenCalledOnce();
    });

    it('moves freely while Ctrl or Cmd is held', () => {
        const { events, position } = twoSquares();

        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        events.movePointer({ pointerId: 1, position: { x: 217, y: 50 }, free: true });
        events.endGesture({ pointerId: 1, position: { x: 217, y: 50 }, free: true });

        expect(position()).toEqual({ x: 197, y: 30 });
    });

    it('reaches as far on the screen at any zoom', () => {
        const { store, events, position } = twoSquares();

        // At half size, 3 canvas units are 1.5 pixels and 9 are 4.5: both within reach.
        store.actions.tools.zoomToAnchor({
            scale: 0.5,
            anchor: { x: 0, y: 0 },
            point: { x: 0, y: 0 }
        });
        events.beginGesture({ pointerId: 1, position: { x: 20, y: 20 } });
        events.movePointer({ pointerId: 1, position: { x: 211, y: 50 } });

        expect(position()).toEqual({ x: 200, y: 30 });
    });
});

describe('the shapes shown, taken at once', () => {
    it('are those each shape on its own is shown as, whatever hides them', () => {
        const { store } = createTestStore();
        const square = (x: number): ShapeInput => ({
            type: 'rectangle',
            position: { x, y: 0 },
            size: { width: 10, height: 10 },
            selected: false
        });

        [0, 20, 40, 60, 80, 100].forEach((x) => store.actions.addShape(square(x)));

        const ids = [...store.state.currentDocument.shapesIds];
        const document = () => store.state.currentDocument;
        const agree = () =>
            expect([...shownShapesIds(document(), store.state.enteredComponentId)]).toEqual(
                ids.filter((id) => isShapeVisible(document(), id))
            );

        store.actions.addLayer({ id: 'walls' });
        store.actions.addLayer({ id: 'pipes' });
        store.actions.moveShapesToLayer({ shapeIds: [ids[0], ids[1]], layerId: 'walls' });
        store.actions.moveShapesToLayer({ shapeIds: [ids[2]], layerId: 'pipes' });
        store.actions.addGroup({ id: 'pair', shapesIds: [ids[3], ids[4]] });
        agree();

        store.actions.hideShape(ids[5]);
        store.actions.hideGroup('pair');
        agree();

        store.actions.hideLayer('walls');
        agree();

        store.actions.showOnlyLayer('walls');
        agree();

        store.actions.showOnlyLayer('pipes');
        agree();
    });

    it('excludes source-only shapes except while editing their source', () => {
        const { store } = createTestStore();
        const square = (x: number): ShapeInput => ({
            type: 'rectangle',
            position: { x, y: 0 },
            size: { width: 10, height: 10 }
        });
        store.actions.addShape(square(0));
        store.actions.addShape(square(40));
        const [sourceId, sceneId] = store.state.currentDocument.shapesIds;
        store.actions.addComponent({ id: 'source', shapesIds: [sourceId], sourceOnly: true });

        expect([
            ...shownShapesIds(store.state.currentDocument, store.state.enteredComponentId)
        ]).toEqual([sceneId]);
        store.actions.editComponentSource('source');
        expect([
            ...shownShapesIds(store.state.currentDocument, store.state.enteredComponentId)
        ]).toEqual([sourceId]);
    });
});

describe('resizing shapes', () => {
    const square = (x: number, y: number): ShapeInput => ({
        type: 'rectangle',
        position: { x, y },
        size: { width: 40, height: 40 },
        selected: false
    });

    /** A 40 by 40 square at (0, 0) to resize, and one at (100, 0) to snap to. */
    function setup(fields: Partial<ShapeInput> = {}) {
        const { store } = createTestStore();

        store.actions.addShape({ ...square(0, 0), ...fields } as ShapeInput);
        store.actions.addShape(square(100, 0));

        const [resized] = store.state.currentDocument.shapesIds;
        const { events } = store.actions;
        const shape = () => store.state.currentDocument.shapes[resized];
        const size = () => {
            const current = shape();

            return current.type === 'rectangle' ? { ...current.size } : null;
        };
        const snapLines = () => {
            const { gesture } = store.state.events.pointer;

            return 'snapLines' in gesture ? { ...gesture.snapLines } : null;
        };
        const press = (handle: ResizeHandlerType, at: { x: number; y: number }) =>
            events.beginGesture({
                pointerId: 1,
                position: at,
                handle: { shapeId: resized, type: handle }
            });

        return { store, events, size, snapLines, press };
    }

    it('snaps the edges a handle moves to the other shapes, and shows the lines', () => {
        const { events, size, snapLines, press } = setup();

        press('bottomRight', { x: 40, y: 40 });
        // The right edge would be 3 short of the other's left at 100; the bottom, at 27, is
        // 7 from its middle at 20, beyond reach.
        events.movePointer({ pointerId: 1, position: { x: 97, y: 27 } });

        expect(size()).toEqual({ width: 100, height: 27 });
        expect(snapLines()).toEqual({ x: 100, y: null });

        events.endGesture({ pointerId: 1, position: { x: 97, y: 27 } });
        expect(size()).toEqual({ width: 100, height: 27 });
    });

    it('snaps only the edge a side handle moves', () => {
        const { events, size, snapLines, press } = setup();

        press('middleRight', { x: 40, y: 20 });
        events.movePointer({ pointerId: 1, position: { x: 97, y: 22 } });

        expect(size()).toEqual({ width: 100, height: 40 });
        expect(snapLines()).toEqual({ x: 100, y: null });
    });

    it('resizes freely while Ctrl or Cmd is held', () => {
        const { events, size, snapLines, press } = setup();

        press('middleRight', { x: 40, y: 20 });
        events.movePointer({ pointerId: 1, position: { x: 97, y: 20 }, free: true });

        expect(size()).toEqual({ width: 97, height: 40 });
        expect(snapLines()).toEqual({ x: null, y: null });
    });

    it('does not snap a turned shape', () => {
        const { events, snapLines, press } = setup({ rotation: 30 });

        press('middleRight', { x: 40, y: 20 });
        events.movePointer({ pointerId: 1, position: { x: 97, y: 20 } });

        expect(snapLines()).toEqual({ x: null, y: null });
    });

    it('snaps a group resized from its handle', () => {
        const { store } = createTestStore();

        registerCommand(GroupCommand);
        store.actions.addShape({ ...square(0, 0), selected: true });
        store.actions.addShape({ ...square(60, 0), selected: true });
        store.actions.submitCommandLine('group');
        store.actions.unselectShapes();
        store.actions.addShape(square(150, 0));

        const groupId = Object.keys(store.state.currentDocument.groups)[0];
        const { events } = store.actions;

        events.beginGesture({
            pointerId: 1,
            position: { x: 100, y: 20 },
            handle: { groupId, type: 'middleRight' }
        });
        // Its right edge would be 3 short of the other square's left at 150.
        events.movePointer({ pointerId: 1, position: { x: 147, y: 20 } });

        const { gesture } = store.state.events.pointer;
        const frame = groupFrame(
            store.state.currentDocument,
            store.state.currentDocument.groups[groupId]
        );

        expect(gesture.kind === 'resizingGroup' && gesture.snapLines).toEqual({ x: 150, y: null });
        expect(frame?.box.bottomRight.x).toBeCloseTo(150);
    });

    it('snaps a resize kept in proportion by the edge that drives it', () => {
        const { store } = createTestStore();

        store.actions.addShape({
            type: 'image',
            position: { x: 0, y: 0 },
            size: { width: 40, height: 40 },
            source: 'asset:test'
        });
        store.actions.addShape(square(100, 0));

        const [imageId] = store.state.currentDocument.shapesIds;
        const { events } = store.actions;

        events.beginGesture({
            pointerId: 1,
            position: { x: 40, y: 40 },
            handle: { shapeId: imageId, type: 'bottomRight' }
        });
        // Pulled further down than across, the height sizes it, putting its right edge at
        // 97, three short of the square's left edge at 100.
        events.movePointer({ pointerId: 1, position: { x: 60, y: 97 } });

        const image = store.state.currentDocument.shapes[imageId];
        const { gesture } = store.state.events.pointer;

        expect(image.type === 'image' && image.size.width).toBeCloseTo(100);
        expect(gesture.kind === 'resizing' && gesture.snapLines.x).toBe(100);
    });

    it('snaps once a free resize is no longer free', () => {
        const { events, size, snapLines, press } = setup();

        press('middleRight', { x: 40, y: 20 });
        events.movePointer({ pointerId: 1, position: { x: 97, y: 20 }, free: true });
        expect(size()).toEqual({ width: 97, height: 40 });

        events.movePointer({ pointerId: 1, position: { x: 97, y: 20 } });
        expect(size()).toEqual({ width: 100, height: 40 });
        expect(snapLines()).toEqual({ x: 100, y: null });
    });

    it('snaps a shape turned a quarter, whose edges are upright', () => {
        const { store } = createTestStore();

        store.actions.addShape({ ...square(0, 0), rotation: 90 });
        store.actions.addShape(square(0, 100));

        const [turned] = store.state.currentDocument.shapesIds;
        const { events } = store.actions;

        // Turned a quarter, its right edge is drawn at the bottom.
        events.beginGesture({
            pointerId: 1,
            position: { x: 20, y: 40 },
            handle: { shapeId: turned, type: 'middleRight' }
        });
        events.movePointer({ pointerId: 1, position: { x: 20, y: 97 } });

        const { gesture } = store.state.events.pointer;
        const shape = store.state.currentDocument.shapes[turned];

        expect(gesture.kind === 'resizing' && gesture.snapLines).toEqual({ x: null, y: 100 });
        expect(shape.type === 'rectangle' && shape.size.width).toBeCloseTo(100);
    });
});

describe('the lines a resized box lies on', () => {
    it('keeps only the lines one of its edges lies on', () => {
        expect(linesOnEdges({ x: 100, y: 5 }, box(0, 0, 100, 40))).toEqual({ x: 100, y: null });
    });
});
