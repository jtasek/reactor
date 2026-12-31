import { canvasExtent } from '../canvasExtent';
import { limitScale, panBy, screenToWorld, zoomAt } from '../camera';
import { ZoomInCommand, ZoomOutCommand, ZoomResetCommand } from 'src/commands/zoom';
import { createTestStore } from '../../../tests/support/store';

describe('camera math', () => {
    const camera = { scale: 2.5, position: { x: 40, y: -15 } };

    it('converts surface-local coordinates to world coordinates', () => {
        expect(screenToWorld({ x: 10, y: 65 }, camera)).toEqual({ x: -12, y: 32 });
    });

    it('clamps zoom without moving its anchor', () => {
        const point = { x: 100, y: 85 };
        const next = zoomAt(camera, 100, point);

        expect(next).toEqual({ scale: 10, position: { x: -140, y: -315 } });
        expect(camera).toEqual({ scale: 2.5, position: { x: 40, y: -15 } });
    });

    it('uses a positive content-following pan independent of zoom', () => {
        expect(panBy(camera, { x: 30, y: -5 })).toEqual({
            scale: 2.5,
            position: { x: 70, y: -20 }
        });
    });

    it('clamps positive scale without quantizing continuous input', () => {
        expect(limitScale(0.001)).toBe(0.1);
        expect(limitScale(100)).toBe(10);
        expect(limitScale(1.012345)).toBe(1.012345);
    });

    it('does not introduce positional drift when already at the zoom limit', () => {
        const atLimit = { scale: 10, position: { x: 0.3, y: 0.7 } };

        expect(zoomAt(atLimit, 100, { x: 100.1, y: 200.2 })).toEqual(atLimit);
    });

    it.each([0, -1, NaN, Infinity, -Infinity])('rejects invalid scale %s', (scale) => {
        const invalidCamera = { ...camera, scale };
        const point = { x: 10, y: 20 };

        expect(limitScale(scale)).toBeNull();
        expect(zoomAt(camera, scale, point)).toBeNull();
        expect(screenToWorld(point, invalidCamera)).toBeNull();
        expect(panBy(invalidCamera, point)).toBeNull();
    });

    it('rejects non-finite points and overflowed results', () => {
        expect(zoomAt(camera, 2, { x: Infinity, y: 0 })).toBeNull();
        expect(panBy(camera, { x: NaN, y: 0 })).toBeNull();
        expect(screenToWorld({ x: Number.MAX_VALUE, y: 0 }, { ...camera, scale: 0.1 })).toBeNull();
    });
});

describe('camera actions', () => {
    it('fits the visible extent of rotated artwork', () => {
        const { store } = createTestStore();
        store.actions.addShape({
            type: 'rectangle',
            position: { x: 100, y: 200 },
            size: { width: 120, height: 40 },
            rotation: 90
        });

        const bounds = canvasExtent(store.state.currentDocument)!;

        expect(bounds.width).toBeCloseTo(40);
        expect(bounds.height).toBeCloseTo(120);
    });

    it('bounds command zoom and disables commands at their limits', () => {
        const { store } = createTestStore();

        for (let index = 0; index < 120; index++) {
            store.actions.runCommand(ZoomInCommand);
        }

        expect(store.state.currentDocument.camera.scale).toBe(10);
        expect(ZoomInCommand.canExecute(store)).toBe(false);

        for (let index = 0; index < 120; index++) {
            store.actions.runCommand(ZoomOutCommand);
        }

        expect(store.state.currentDocument.camera.scale).toBe(0.1);
        expect(ZoomOutCommand.canExecute(store)).toBe(false);

        store.actions.runCommand(ZoomResetCommand);

        expect(store.state.currentDocument.camera.scale).toBe(1);
    });

    it('clamps custom tool zoom steps without overshooting', () => {
        const { store } = createTestStore();

        store.actions.tools.zoomIn(100);

        expect(store.state.currentDocument.camera.scale).toBe(10);

        store.actions.tools.zoomOut(100);

        expect(store.state.currentDocument.camera.scale).toBe(0.1);
    });

    it.each([0, -1, NaN, Infinity, -Infinity])('ignores invalid scale or step %s', (value) => {
        const { store } = createTestStore();

        store.actions.tools.zoom({ scale: value });
        store.actions.tools.zoomIn(value);
        store.actions.tools.zoomOut(value);

        expect(store.state.currentDocument.camera).toEqual({ scale: 1, position: { x: 0, y: 0 } });
    });

    it('preserves camera position for absolute slider zoom', () => {
        const { store } = createTestStore();

        store.actions.tools.panCamera({ dx: 90, dy: -40 });
        store.actions.tools.zoom({ scale: 2 });

        expect(store.state.currentDocument.camera).toEqual({
            scale: 2,
            position: { x: 90, y: -40 }
        });
    });

    it.each([0, NaN, Infinity, -Infinity])('ignores wheel delta %s', (deltaY) => {
        const { store } = createTestStore();

        store.actions.tools.zoomAtPoint({ point: { x: 80, y: 50 }, deltaY });

        expect(store.state.currentDocument.camera).toEqual({ scale: 1, position: { x: 0, y: 0 } });
    });

    it('composes continuous pinch updates around the same anchor without rounding', () => {
        const { store } = createTestStore();
        const point = { x: 80, y: 60 };

        store.actions.tools.panCamera({ dx: 20, dy: -30 });

        for (let index = 0; index < 10; index++) {
            store.actions.tools.zoomAtPoint({ point, deltaY: -0.5 });
        }

        const camera = store.state.currentDocument.camera;

        expect(camera.scale).toBeCloseTo(Math.exp(0.05), 12);
        expect((point.x - camera.position.x) / camera.scale).toBeCloseTo(60, 12);
        expect((point.y - camera.position.y) / camera.scale).toBeCloseTo(90, 12);
    });

    it('bounds extreme wheel deltas and ignores invalid pan and anchor coordinates', () => {
        const { store } = createTestStore();

        store.actions.tools.panCamera({ dx: NaN, dy: 1 });
        store.actions.tools.zoomAtPoint({ point: { x: Infinity, y: 0 }, deltaY: -1 });

        expect(store.state.currentDocument.camera).toEqual({ scale: 1, position: { x: 0, y: 0 } });

        store.actions.tools.zoomAtPoint({ point: { x: 0, y: 0 }, deltaY: -Number.MAX_VALUE });

        expect(store.state.currentDocument.camera.scale).toBe(10);

        store.actions.tools.zoomAtPoint({ point: { x: 0, y: 0 }, deltaY: Number.MAX_VALUE });

        expect(store.state.currentDocument.camera.scale).toBe(0.1);
    });
});
