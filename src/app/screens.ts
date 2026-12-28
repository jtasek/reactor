import type { Document, Frame } from './types';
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

/** The start page, then the other pages as their designs read on the canvas: rows from top to
 * bottom, each from left to right. Pages with no design on the canvas go last, by name. */
export function pageOrder(document: Document): string[] {
    const start = startScreen(document)?.id;
    const designed = new Set<string>();
    for (const frame of inRows(Object.values(document.frames).filter(isDesign))) {
        designed.add(frame.kind === 'view' ? frame.screenId! : frame.id);
    }
    const ranks = new Map([...designed].map((id, index) => [id, index]));
    const rank = (id: string) => (id === start ? -1 : (ranks.get(id) ?? ranks.size));

    return Object.keys(document.frames)
        .filter((id) => document.frames[id].kind === 'screen')
        .sort(
            (a, b) =>
                rank(a) - rank(b) ||
                document.frames[a].name.localeCompare(document.frames[b].name) ||
                a.localeCompare(b)
        );
}

/** The pages a prototype can show, in the order every list of pages has. */
export function orderedScreens(document: Document): Frame[] {
    const ranks = new Map(pageOrder(document).map((id, index) => [id, index]));

    return screenFrames(document).sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)!);
}

/** A page drawn on the canvas: one of its views, or the page itself where it is drawn. */
const isDesign = (frame: Frame) =>
    frame.kind === 'view'
        ? frame.screenId !== undefined
        : frame.kind === 'screen' && !frame.definitionOnly;

/** Reading order. A frame is in a row while its top is within half the height of the row's highest. */
function inRows(frames: Frame[]): Frame[] {
    const rows: Frame[][] = [];
    for (const frame of [...frames].sort((a, b) => a.position.y - b.position.y)) {
        const row = rows.at(-1);
        if (row && frame.position.y - row[0].position.y < row[0].size.height / 2) {
            row.push(frame);
        } else {
            rows.push([frame]);
        }
    }

    return rows.flatMap((row) => row.sort((a, b) => a.position.x - b.position.x));
}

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
