// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider } from 'src/store';
import { CanvasLayer } from 'src/canvas/CanvasLayer';
import { createTestStore } from './support/store';

it('retries a missing asset once on an idle canvas without polling', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const { store } = createTestStore();
    const source = `asset:${'a'.repeat(64)}`;
    store.actions.addShape({
        type: 'image',
        source,
        position: { x: 10, y: 10 },
        size: { width: 50, height: 50 }
    });
    const url = vi.spyOn(store.effects.assets, 'url').mockResolvedValue(undefined);
    const noop = () => undefined;
    const ctx = {
        setTransform: noop,
        clearRect: noop,
        save: noop,
        restore: noop,
        beginPath: noop,
        rect: noop,
        stroke: noop
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        ctx as unknown as CanvasRenderingContext2D
    );
    const root = createRoot(document.createElement('div'));
    try {
        act(() =>
            root.render(createElement(StoreProvider, { value: store }, createElement(CanvasLayer)))
        );
        await vi.advanceTimersByTimeAsync(4900);
        expect(url).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(200);
        expect(url).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(20000);
        expect(url).toHaveBeenCalledTimes(2);
    } finally {
        act(() => root.unmount());
        vi.restoreAllMocks();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
