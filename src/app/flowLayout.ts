import type { Machine } from './flowMachine';
import type { Point, Side } from './types';

/** Fixed screen-card measures shared with `Flow.css`. */
export const FLOW = {
    cardWidth: 264,
    thumbHeight: 170,
    nameHeight: 36,
    columnGap: 150,
    rowGap: 56,
    margin: 80,
    /** Room above the cards for links that travel back or over a column. */
    top: 110,
    lane: 9,
    corner: 16,
    portInset: 20,
    portLead: 18,
    routeClearance: 20
} as const;

export interface FlowCard {
    id: string;
    column: number;
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface FlowLayout {
    cards: FlowCard[];
    width: number;
    height: number;
}

export const cardHeight = () => FLOW.thumbHeight + FLOW.nameHeight;

/**
 * Screens in columns by how many links they are from the start; ones nothing leads to go
 * last. With the `previous` layout, a Screen that keeps its column keeps its place in it, so
 * a new link moves only what it has to; one that arrives goes below those already there.
 */
export function layoutFlow(machine: Machine, previous?: FlowLayout): FlowLayout {
    const byId = new Map(machine.states.map((state) => [state.id, state]));
    /** Steps from the start, through links Preview draws or through every link. */
    const walk = (drawnOnly: boolean) => {
        const distance = new Map<string, number>();
        const parents = new Map<string, string[]>();
        let frontier = machine.initial && byId.has(machine.initial) ? [machine.initial] : [];
        frontier.forEach((id) => distance.set(id, 0));
        while (frontier.length > 0) {
            const next: string[] = [];
            for (const id of frontier) {
                for (const transition of byId.get(id)!.transitions) {
                    const to = transition.effect.kind === 'go' ? transition.effect.to : undefined;
                    if (!to || !byId.has(to) || (drawnOnly && transition.inactive)) {
                        continue;
                    }
                    if (!distance.has(to)) {
                        distance.set(to, distance.get(id)! + 1);
                        next.push(to);
                    }
                    if (distance.get(to) === distance.get(id)! + 1) {
                        parents.set(to, [...(parents.get(to) ?? []), id]);
                    }
                }
            }
            frontier = next;
        }

        return { distance, parents };
    };
    const drawn = walk(true);
    const every = walk(false);
    const parents = drawn.parents;
    // What nothing leads to, as Preview plays it, goes last; the rest by how far it is.
    const steps = (id: string) =>
        byId.get(id)!.reachable ? (drawn.distance.get(id) ?? every.distance.get(id)) : undefined;
    const last = Math.max(-1, ...machine.states.flatMap((state) => steps(state.id) ?? [])) + 1;
    const columns: string[][] = [];
    machine.states.forEach((state) => {
        const column = steps(state.id) ?? last;
        (columns[column] ??= []).push(state.id);
    });
    const before = new Map(previous?.cards.map((card) => [card.id, card]));
    const cards: FlowCard[] = [];
    const placed = new Map<string, number>();
    columns.forEach((ids, column) => {
        const documentOrder = new Map(ids.map((id, index) => [id, index]));
        // Under the middle of the Screens that lead here, so links cross less.
        const pull = (id: string) => {
            const from = (parents.get(id) ?? []).flatMap((parent) => placed.get(parent) ?? []);

            return from.length > 0
                ? from.reduce((sum, value) => sum + value, 0) / from.length
                : Infinity;
        };
        const kept = (id: string) =>
            before.get(id)?.column === column ? before.get(id)!.y : undefined;
        const stay = ids.filter((id) => kept(id) !== undefined);
        const arrive = ids.filter((id) => kept(id) === undefined);
        stay.sort((a, b) => kept(a)! - kept(b)!);
        arrive.sort((a, b) => pull(a) - pull(b) || documentOrder.get(a)! - documentOrder.get(b)!);
        let next = FLOW.top;
        [...stay, ...arrive].forEach((id) => {
            const height = cardHeight();
            // A Screen that stays is pushed down only when one above it grew into it.
            const y = Math.max(next, kept(id) ?? next);
            cards.push({
                id,
                column,
                x: FLOW.margin + column * (FLOW.cardWidth + FLOW.columnGap),
                y,
                width: FLOW.cardWidth,
                height
            });
            placed.set(id, y + height / 2);
            next = y + height + FLOW.rowGap;
        });
    });
    // In the machine's order, so a card's place in the list never depends on its position.
    const order = new Map(machine.states.map((state, index) => [state.id, index]));
    cards.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

    return bounded(cards);
}

const bounded = (cards: FlowCard[]): FlowLayout => ({
    cards,
    width: Math.max(0, ...cards.map((card) => card.x + card.width)) + FLOW.margin,
    height: Math.max(0, ...cards.map((card) => card.y + card.height)) + FLOW.margin
});

/** The layout with each card moved by where someone dragged it to. */
export const offsetLayout = (layout: FlowLayout, offsets: Record<string, Point>): FlowLayout =>
    bounded(
        layout.cards.map((card) => ({
            ...card,
            x: card.x + (offsets[card.id]?.x ?? 0),
            y: card.y + (offsets[card.id]?.y ?? 0)
        }))
    );

export interface FlowLink {
    key: string;
    from: string;
    to: string;
    /** The corners the link turns at, first to last. */
    points: Point[];
    path: string;
}

/** A path through `points` with its corners rounded. */
function rounded(points: Point[]): string {
    const parts = [`M ${points[0].x} ${points[0].y}`];
    for (let index = 1; index < points.length - 1; index++) {
        const [a, b, c] = [points[index - 1], points[index], points[index + 1]];
        const radius = Math.min(
            FLOW.corner,
            Math.hypot(b.x - a.x, b.y - a.y) / 2,
            Math.hypot(c.x - b.x, c.y - b.y) / 2
        );
        const toward = (from: Point, to: Point) => {
            const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;

            return {
                x: from.x + ((to.x - from.x) / length) * radius,
                y: from.y + ((to.y - from.y) / length) * radius
            };
        };
        const start = toward(b, a);
        const end = toward(b, c);
        parts.push(`L ${start.x} ${start.y} Q ${b.x} ${b.y} ${end.x} ${end.y}`);
    }
    const end = points[points.length - 1];
    parts.push(`L ${end.x} ${end.y}`);

    return parts.join(' ');
}

/** Whether an orthogonal segment passes through a card, rather than along its edge. */
function crosses(from: Point, to: Point, card: FlowCard) {
    if (from.x === to.x) {
        return (
            from.x > card.x &&
            from.x < card.x + card.width &&
            Math.max(from.y, to.y) > card.y &&
            Math.min(from.y, to.y) < card.y + card.height
        );
    }

    return (
        from.y > card.y &&
        from.y < card.y + card.height &&
        Math.max(from.x, to.x) > card.x &&
        Math.min(from.x, to.x) < card.x + card.width
    );
}

/** Only cards within the path's bounds can be crossed, so the rest are skipped. */
function clear(points: Point[], cards: readonly FlowCard[]) {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const [left, right, top, bottom] = [
        Math.min(...xs),
        Math.max(...xs),
        Math.min(...ys),
        Math.max(...ys)
    ];
    const near = cards.filter(
        (card) =>
            card.x < right &&
            card.x + card.width > left &&
            card.y < bottom &&
            card.y + card.height > top
    );

    return points
        .slice(1)
        .every((to, index) => near.every((card) => !crosses(points[index], to, card)));
}

/** Drop repeated points; they make tiny rounded corners point in the wrong direction. */
function compact(points: Point[]) {
    return points.filter(
        (point, index) =>
            index === 0 || point.x !== points[index - 1].x || point.y !== points[index - 1].y
    );
}

const distance = (points: Point[]) =>
    points
        .slice(1)
        .reduce(
            (sum, point, index) =>
                sum + Math.abs(point.x - points[index].x) + Math.abs(point.y - points[index].y),
            0
        );

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function facing(source: FlowCard, target: FlowCard): [Side, Side] {
    if (target.x >= source.x + source.width) {
        return ['right', 'left'];
    }
    if (source.x >= target.x + target.width) {
        return ['left', 'right'];
    }
    if (target.y >= source.y + source.height) {
        return ['bottom', 'top'];
    }
    if (source.y >= target.y + target.height) {
        return ['top', 'bottom'];
    }

    return target.x > source.x ? ['right', 'left'] : ['left', 'right'];
}

function port(card: FlowCard, side: Side, at: Point): Point {
    const inset = FLOW.portInset;
    if (side === 'left' || side === 'right') {
        return {
            x: side === 'left' ? card.x : card.x + card.width,
            y: clamp(at.y, card.y + inset, card.y + FLOW.thumbHeight - inset)
        };
    }

    return {
        x: clamp(at.x, card.x + inset, card.x + card.width - inset),
        y: side === 'top' ? card.y : card.y + card.height
    };
}

function lead(point: Point, side: Side) {
    const offset = FLOW.portLead;
    const steps: Record<Side, Point> = {
        left: { x: -offset, y: 0 },
        right: { x: offset, y: 0 },
        top: { x: 0, y: -offset },
        bottom: { x: 0, y: offset }
    };

    return { x: point.x + steps[side].x, y: point.y + steps[side].y };
}

/** Prefer the nearby gap. Only an obstructed link needs a lane around other cards. */
function between(start: Point, end: Point, from: Side, to: Side, cards: readonly FlowCard[]) {
    const horizontal = from === 'left' || from === 'right';
    const mid = horizontal ? (start.x + end.x) / 2 : (start.y + end.y) / 2;
    const direct = horizontal
        ? [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end]
        : [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
    if (clear(direct, cards)) {
        const path = horizontal
            ? `M ${start.x} ${start.y} C ${mid} ${start.y} ${mid} ${end.y} ${end.x} ${end.y}`
            : `M ${start.x} ${start.y} C ${start.x} ${mid} ${end.x} ${mid} ${end.x} ${end.y}`;

        const envelopeClear = cards.every(
            (card) =>
                Math.max(start.x, end.x) <= card.x ||
                Math.min(start.x, end.x) >= card.x + card.width ||
                Math.max(start.y, end.y) <= card.y ||
                Math.min(start.y, end.y) >= card.y + card.height
        );

        return { points: direct, path: envelopeClear ? path : rounded(compact(direct)) };
    }
    const a = lead(start, from);
    const b = lead(end, to);
    // Cards in one row or column share their lanes; each lane is tried once.
    const rows = new Set(
        cards.flatMap((card) => [
            card.y - FLOW.routeClearance,
            card.y + card.height + FLOW.routeClearance
        ])
    );
    const columns = new Set(
        cards.flatMap((card) => [
            card.x - FLOW.routeClearance,
            card.x + card.width + FLOW.routeClearance
        ])
    );
    const candidates = [
        ...[...rows].map((y) => compact([start, a, { x: a.x, y }, { x: b.x, y }, b, end])),
        ...[...columns].map((x) => compact([start, a, { x, y: a.y }, { x, y: b.y }, b, end]))
    ];
    // Shortest first, so only lanes up to the first clear one are checked.
    const local = candidates
        .map((points) => ({ points, length: distance(points) }))
        .sort((first, second) => first.length - second.length)
        .find(({ points }) => clear(points, cards))?.points;
    if (local) {
        return { points: local, path: rounded(local) };
    }
    // Overlapping manual placements can block a port; retain a visible connection.
    const y = Math.min(...cards.map((card) => card.y)) - FLOW.routeClearance;
    const points = compact([start, a, { x: a.x, y }, { x: b.x, y }, b, end]);

    return { points, path: rounded(points) };
}

/** Facing ports keep return links local; authored control positions are optional fallbacks. */
export function routeLinks(
    machine: Machine,
    layout: FlowLayout,
    anchors: ReadonlyMap<string, Point> = new Map(),
    /** While a card is dragged, links of other cards keep their last route until the drop. */
    drag?: { moving: string; previous: ReadonlyMap<string, FlowLink> }
): FlowLink[] {
    const cards = new Map(layout.cards.map((card) => [card.id, card]));
    const arriving = new Map<string, number[]>();
    const links: FlowLink[] = [];
    const sides = (state: Machine['states'][number], index: number) => {
        const source = cards.get(state.id)!;
        const transition = state.transitions[index];
        const target =
            transition.effect.kind === 'go' ? cards.get(transition.effect.to) : undefined;
        if (!target) {
            return undefined;
        }
        const at = anchors.get(transition.key) ?? {
            x: source.x + source.width / 2,
            y: source.y + (FLOW.thumbHeight * (index + 1)) / (state.transitions.length + 1)
        };
        const [from, to] =
            target === source ? (['right', 'right'] as const) : facing(source, target);

        return { source, target, from, to, start: port(source, from, at) };
    };
    // An arrowhead keeps clear of the handles where links leave the same edge.
    const departing = new Map<string, number[]>();
    for (const state of machine.states) {
        if (!cards.has(state.id)) {
            continue;
        }
        state.transitions.forEach((_, index) => {
            const route = sides(state, index);
            if (route && route.source !== route.target) {
                const key = `${route.source.id}:${route.from}`;
                const axis = route.from === 'left' || route.from === 'right' ? 'y' : 'x';
                departing.set(key, [...(departing.get(key) ?? []), route.start[axis]]);
            }
        });
    }
    for (const state of machine.states) {
        const source = cards.get(state.id);
        if (!source) {
            continue;
        }
        state.transitions.forEach((transition, index) => {
            const route = sides(state, index);
            if (!route) {
                return;
            }
            const { target, from, to, start } = route;
            const desired = port(target, to, start);
            const key = `${target.id}:${to}`;
            const occupied = arriving.get(key) ?? [];
            const handles = target === source ? [] : (departing.get(key) ?? []);
            const axis = to === 'left' || to === 'right' ? 'y' : 'x';
            const tries = occupied.length + handles.length * 2 + 1;
            const values = [
                0,
                ...Array.from({ length: tries }, (_, slot) => [slot + 1, -(slot + 1)]).flat()
            ].map((slot) =>
                port(target, to, { ...desired, [axis]: desired[axis] + slot * FLOW.lane })
            );
            const end =
                values.find(
                    (point) =>
                        occupied.every((value) => Math.abs(point[axis] - value) >= FLOW.lane) &&
                        handles.every((value) => Math.abs(point[axis] - value) >= FLOW.portLead)
                ) ?? desired;
            arriving.set(key, [...occupied, end[axis]]);
            const kept =
                drag && source.id !== drag.moving && target.id !== drag.moving
                    ? drag.previous.get(transition.key)
                    : undefined;
            if (kept) {
                links.push(kept);

                return;
            }
            if (source === target) {
                const upper = {
                    x: start.x,
                    y: clamp(
                        start.y - source.y > FLOW.portInset + FLOW.portLead * 2
                            ? start.y - FLOW.portLead * 2
                            : start.y + FLOW.portLead * 2,
                        source.y + FLOW.portInset,
                        source.y + FLOW.thumbHeight - FLOW.portInset
                    )
                };
                const reach = start.x + FLOW.portLead * 2;
                const points = compact([
                    start,
                    { x: reach, y: start.y },
                    { x: reach, y: upper.y },
                    upper
                ]);
                links.push({
                    key: transition.key,
                    from: source.id,
                    to: target.id,
                    points,
                    path: rounded(points)
                });

                return;
            }
            links.push({
                key: transition.key,
                from: source.id,
                to: target.id,
                ...between(start, end, from, to, layout.cards)
            });
        });
    }

    return links;
}
