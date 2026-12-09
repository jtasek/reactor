import { renderedFrame, renderedShape } from './frameLayout';
import { projectContextualLayout } from './contextualLayout';
import { frameStatesOf, frameVisibility } from './frameState';
import { translateShape } from './geometry';
import { shownShapesIds } from './membership';
import type { Document, Frame, Point, Shape, Size, VariableContext } from './types';
import { snapshot as json } from 'src/store';
import {
    screenLayoutRoot,
    screenLayoutMembers,
    screenLayoutDocument,
    MISSING_SCREEN_LAYOUT,
    selectScreenLayout,
    screenLayoutProblems
} from './screenLayouts';

export interface ScreenViewport {
    id?: string;
    layoutId?: string;
    layoutMode?: 'auto';
    position: Point;
    size: Size;
}

export interface ScreenProjection {
    screen: Frame;
    frames: Frame[];
    shapes: Shape[];
    problems: string[];
    /** Shapes managed or offset by this viewport's layout, including hidden members. */
    layoutOffsets: Set<string>;
    /** Local focus composes this rotation with container frames, never durable data. */
    componentRotation?: number;
    exceedsNodeLimit?: boolean;
}

export const MAX_PROJECTED_NODES = 5000;

/** Project a screen at another canvas position and viewport without changing its source. */
export function projectScreen(
    document: Document,
    screenId: string,
    viewport: ScreenViewport,
    simulation: VariableContext = {}
): ScreenProjection | null {
    const layoutId = selectScreenLayout(document, screenId, viewport);
    const source = screenLayoutRoot(document, screenId, layoutId);

    if (document.frames[screenId]?.kind !== 'screen') {
        return null;
    }

    const members = screenLayoutMembers(document, screenId, layoutId);
    const belongsToScreen = (id: string | undefined) => members.has(id ?? '');
    // Plain projection snapshots have no derived state: resolve it once, not per child.
    const frameStates = frameStatesOf(document);
    const visible = frameVisibility({ frames: document.frames, frameStates });
    const frameIds = [...members].filter((id) => id !== source.id && visible(id));
    const shown = shownShapesIds(document, null, frameStates);
    const memberIds = document.shapesIds.filter((id) =>
        belongsToScreen(document.shapes[id]?.parentFrameId)
    );
    const shapeIds = memberIds.filter((id) => shown.has(id));

    if (1 + frameIds.length + shapeIds.length > MAX_PROJECTED_NODES) {
        return {
            exceedsNodeLimit: true,
            screen: source,
            frames: [],
            shapes: [],
            problems: [`This page size exceeds ${MAX_PROJECTED_NODES} projected nodes.`],
            layoutOffsets: new Set()
        };
    }

    const resized = screenLayoutDocument(document, screenId, layoutId, viewport.size);
    const layout = projectContextualLayout(
        resized,
        { viewId: viewport.id, screenId, simulation },
        new Set(memberIds)
    );
    const involved = new Set([source.id, ...frameIds, ...shapeIds]);
    const offset = {
        x: viewport.position.x - source.position.x,
        y: viewport.position.y - source.position.y
    };

    return {
        screen: {
            ...renderedFrame(resized, source.id, layout),
            position: viewport.position,
            size: viewport.size
        },
        frames: frameIds.map((id) => {
            const frame = renderedFrame(resized, id, layout);

            return {
                ...frame,
                position: { x: frame.position.x + offset.x, y: frame.position.y + offset.y }
            };
        }),
        shapes: shapeIds.map((id) => {
            const shape = json(renderedShape(resized, id, layout));
            translateShape(shape, offset);

            return shape;
        }),
        problems: [
            ...screenLayoutProblems(document, screenId),
            // A rule's missing target is already among the rule problems.
            ...(viewport.layoutId && source.id !== viewport.layoutId
                ? [MISSING_SCREEN_LAYOUT]
                : []),
            ...[...Object.entries(layout.problems), ...Object.entries(layout.modeProblems ?? {})]
                .filter(([id]) => involved.has(id))
                .map(([, problem]) => problem)
        ],
        layoutOffsets: new Set(
            memberIds.filter(
                (id) =>
                    layout.managedShapes.has(id) ||
                    Boolean(layout.shapes[id]?.x || layout.shapes[id]?.y)
            )
        )
    };
}

/**
 * Bound all placed views together. An explicit origin projects content independently
 * of canvas placement, so moving a view need not resolve its artwork again.
 * The editor may reuse individual projections; the aggregate limit still runs here.
 */
export function projectScreenViews(
    document: Document,
    simulation: VariableContext = {},
    position?: Point,
    resolveScreen: typeof projectScreen = projectScreen
) {
    let nodes = 0;

    return Object.values(document.frames)
        .filter((frame) => frame.kind === 'view' && frame.visible)
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((view) => {
            if (nodes >= MAX_PROJECTED_NODES) {
                return {
                    view,
                    projection: null,
                    problem: `Pages on the canvas exceed ${MAX_PROJECTED_NODES} projected nodes.`
                };
            }

            const projection = view.screenId
                ? resolveScreen(
                      document,
                      view.screenId,
                      position
                          ? {
                                id: view.id,
                                layoutId: view.layoutId,
                                layoutMode: view.layoutMode,
                                size: view.size,
                                position
                            }
                          : view,
                      simulation
                  )
                : null;
            const count = projection ? 1 + projection.frames.length + projection.shapes.length : 0;
            const blocked =
                !projection || projection.exceedsNodeLimit || nodes + count > MAX_PROJECTED_NODES;
            const problem =
                (!projection ? 'Its page is unavailable.' : undefined) ??
                (projection?.exceedsNodeLimit ? projection.problems[0] : undefined) ??
                (nodes + count > MAX_PROJECTED_NODES
                    ? `Pages on the canvas exceed ${MAX_PROJECTED_NODES} projected nodes.`
                    : undefined) ??
                projection?.problems[0];

            if (!blocked) {
                nodes += count;
            }

            return { view, projection: blocked ? null : projection, problem };
        });
}
