import type { Document, Frame, Point } from './types';
import { frameParents, frameVisibility } from './frameState';

/** Visible root screen definitions are prototype destinations, even with no canvas views. */
export function screenFrames(document: Document) {
    const parents = frameParents(document.frames);
    const visible = frameVisibility(document);

    return Object.values(document.frames).filter(
        (frame) => frame.kind === 'screen' && !parents.get(frame.id) && visible(frame.id)
    );
}

/** Where a prototype starts: the Screen marked as the start, or the first one. When copies
 * marked different Screens at once, the lowest ID wins everywhere. */
export function startScreen(document: Document): Frame | undefined {
    const screens = screenFrames(document);

    return (
        screens.filter((screen) => screen.start).sort((a, b) => (a.id < b.id ? -1 : 1))[0] ??
        screens[0]
    );
}

/** The start page, then the other pages by where their design sits on the canvas, left to
 * right, then top to bottom. Pages with no design on the canvas go last, by name. */
export function pageOrder(document: Document): string[] {
    const start = startScreen(document)?.id;
    const places = new Map<string, Point>();
    for (const frame of Object.values(document.frames)) {
        const pageId =
            frame.kind === 'view'
                ? frame.screenId
                : frame.kind === 'screen' && !frame.definitionOnly
                  ? frame.id
                  : undefined;
        const place = pageId && places.get(pageId);
        if (pageId && (!place || before(frame.position, place))) {
            places.set(pageId, frame.position);
        }
    }
    const place = (id: string) => places.get(id) ?? { x: Infinity, y: Infinity };

    return Object.keys(document.frames)
        .filter((id) => document.frames[id].kind === 'screen')
        .sort(
            (a, b) =>
                Number(b === start) - Number(a === start) ||
                (before(place(a), place(b)) ? -1 : before(place(b), place(a)) ? 1 : 0) ||
                document.frames[a].name.localeCompare(document.frames[b].name) ||
                a.localeCompare(b)
        );
}

const before = (a: Point, b: Point) => a.x < b.x || (a.x === b.x && a.y < b.y);

/** SVG export takes a Screen view, or a root Screen as authored. Alternate layouts and Screens
 * nested in other frames are drawn as part of something else, so they are not artboards. */
export function exportableFrame(
    document: Pick<Document, 'frames'>,
    frameId: string | undefined
): Frame | undefined {
    const frame = document.frames[frameId ?? ''];

    return frame?.kind === 'view' ||
        (frame?.kind === 'screen' &&
            !frame.screenLayout &&
            !document.frames[frame.parentFrameId ?? ''])
        ? frame
        : undefined;
}
