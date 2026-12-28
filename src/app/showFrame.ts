import type { Context } from 'src/app';
import { clearCanvas } from 'src/ui/components/PanelLayout/fitCanvas';
import { renderedFrame } from './frameLayout';
import type { Point } from './types';

const PAN_MS = 200;
const EDGE = 24;

/** Counts the pans, so a new one takes over from one still running. */
let latest = 0;

/** Where one side should start: centered when it fits, else with its start in view. */
function placed(from: number, size: number, low: number, high: number) {
    const room = high - low - 2 * EDGE;

    if (size > room) {
        return from >= low && from < low + room / 2 ? from : low + EDGE;
    }

    return from >= low && from + size <= high ? from : (low + high - size) / 2;
}

/**
 * Selects a frame, or a page by its first view, and, when it is out of view, pans the canvas
 * to it without changing the zoom; at once where less motion is asked for.
 */
export function showFrame({ state, actions, effects }: Context, id: string) {
    const document = state.currentDocument;
    const views = Object.values(document.frames).filter(
        (frame) => frame.kind === 'view' && frame.screenId === id && frame.visible
    );
    const shown = renderedFrame(document, views[0]?.id ?? id);

    actions.editFrame({ kind: 'select', id });

    if (!shown || (views.length === 0 && document.frames[id].definitionOnly)) {
        return;
    }

    const { scale, position } = document.camera;
    const area = clearCanvas(effects.viewSize());
    const start: Point = {
        x: shown.position.x * scale + position.x,
        y: shown.position.y * scale + position.y
    };
    const end: Point = {
        x: placed(start.x, shown.size.width * scale, area.left, area.right),
        y: placed(start.y, shown.size.height * scale, area.top, area.bottom)
    };

    if (end.x === start.x && end.y === start.y) {
        return;
    }

    const pan = ++latest;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const began = performance.now();
    const documentId = document.id;
    let done = 0;
    const step = (now: number) => {
        if (pan !== latest || state.currentDocumentId !== documentId) {
            return;
        }

        const time = still ? 1 : Math.min(1, Math.max(0, now - began) / PAN_MS);
        const eased = 1 - (1 - time) ** 3;
        // By what is left of the way, so a scroll meanwhile is kept.
        actions.tools.panCamera({
            dx: (end.x - start.x) * (eased - done),
            dy: (end.y - start.y) * (eased - done)
        });
        done = eased;

        if (time < 1) {
            requestAnimationFrame(step);
        }
    };

    if (still) {
        step(began);
    } else {
        requestAnimationFrame(step);
    }
}
