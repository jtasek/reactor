import { selectionExtent } from 'src/app/membership';
import { selectionMenuShown, selectionButtons } from 'src/app/selectionMenu';
import type { Box, ShapeInput } from 'src/app/types';
import { createTestStore } from '../../../tests/support/store';

const rectangle = (x: number, width = 200): ShapeInput => ({
    type: 'rectangle',
    position: { x, y: 100 },
    size: { width, height: 100 },
    selected: false
});

const box = (left: number, top: number, width: number, height: number): Box => ({
    topLeft: { x: left, y: top },
    bottomRight: { x: left + width, y: top + height },
    width,
    height
});

const camera = { position: { x: 0, y: 0 }, scale: 1 };

describe('the box around the selection', () => {
    it('is none without a selection, and holds every selected shape as drawn', () => {
        const { store } = createTestStore();

        store.actions.addShape(rectangle(100));
        store.actions.addShape(rectangle(500));

        const [first, second] = store.state.currentDocument.shapesIds;
        const document = () => store.state.currentDocument;

        expect(selectionExtent(document())).toBeNull();

        store.actions.selectShape(first);
        expect(selectionExtent(document())).toMatchObject(box(100, 100, 200, 100));

        store.actions.selectShape(second);
        expect(selectionExtent(document())).toMatchObject(box(100, 100, 600, 100));

        // Turned a quarter, the first is drawn 100 wide and 200 high about (200, 150).
        store.actions.unselectShape(second);
        store.actions.rotateShape({ shapeId: first, position: { x: 300, y: 150 } });
        const turned = selectionExtent(document())!;

        expect(turned.topLeft.x).toBeCloseTo(150);
        expect(turned.topLeft.y).toBeCloseTo(50);
        expect(turned.width).toBeCloseTo(100);
        expect(turned.height).toBeCloseTo(200);
    });
});

describe('the selection’s menu', () => {
    const viewport = { width: 800, height: 600 };

    it('follows the local corners at a fixed screen distance when zoomed', () => {
        const frame = { box: box(100, 100, 200, 100), rotation: 0 };
        const zoom = { position: { x: 50, y: 20 }, scale: 2 };

        expect(selectionButtons(frame, zoom, viewport)).toEqual({
            menu: { left: 656, top: 186 },
            ai: { left: 656, top: 426 }
        });
    });

    it('rotates both corner offsets with the shape', () => {
        const frame = { box: box(100, 100, 200, 100), rotation: 90 };
        const actions = selectionButtons(frame, camera, viewport);

        expect(actions.menu.left).toBeCloseTo(256);
        expect(actions.ai.left).toBeCloseTo(116);
        expect(actions.menu.top).toBeCloseTo(256);
        expect(actions.ai.top).toBeCloseTo(256);
    });

    it('flips both actions when just one corner would leave the window', () => {
        const frame = { box: box(555, 100, 200, 100), rotation: 20 };
        const actions = selectionButtons(frame, camera, viewport);

        expect(actions.menu.left).toBeLessThan(555);
        expect(actions.ai.left).toBeLessThan(555);
    });

    it('keeps separate buttons for tiny selections near the top', () => {
        const frame = { box: box(100, 0, 10, 2), rotation: 0 };

        expect(selectionButtons(frame, camera, viewport)).toEqual({
            menu: { left: 116, top: 4 },
            ai: { left: 116, top: 38 }
        });
    });

    it('keeps the visible corner anchored when the other corner is offscreen', () => {
        const frame = { box: box(100, -100, 200, 300), rotation: 0 };

        expect(selectionButtons(frame, camera, viewport)).toEqual({
            menu: { left: 306, top: 4 },
            ai: { left: 306, top: 206 }
        });
    });

    it('is shown with the pointer over the box, on the canvas', () => {
        const shown = (x: number, y: number, inside = true) =>
            selectionMenuShown(
                box(100, 100, 200, 100),
                camera,
                { current: { x, y }, inside },
                { left: 306, top: 66 }
            );

        expect(shown(200, 150)).toBe(true);
        expect(shown(120, 95)).toBe(true);
        expect(shown(400, 150)).toBe(false);
        expect(shown(200, 150, false)).toBe(false);
    });

    it('stays shown on the pointer’s way from the box to it, but does not appear there', () => {
        const shown = (y: number, alreadyShown: boolean) =>
            selectionMenuShown(
                box(100, 100, 200, 100),
                camera,
                { current: { x: 320, y }, inside: true },
                { left: 306, top: 66 },
                alreadyShown
            );

        // Coming from elsewhere, the pointer presses what is drawn under the menu.
        expect(shown(80, false)).toBe(false);
        expect(shown(80, true)).toBe(true);
        expect(shown(0, true)).toBe(false);
    });
});
