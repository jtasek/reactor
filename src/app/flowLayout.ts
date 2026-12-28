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
    handleRadius: 14,
    arrowRadius: 6,
    corner: 16,
    portInset: 20,
    portLead: 18,
    routeClearance: 20,
    /**
     * What nothing leads to waits in a tray under the rest, as wide as the flow,
     * but at least this many across.
     */
    trayColumns: 6,
    trayGap: 40,
    /** Room above the tray for its label. */
    trayTop: 110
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
    /** Where the tray of Screens nothing leads to starts, when there is one. */
    tray?: Point;
}

/** How large a card draws its page: the page fills the card's width, from its top. */
export const pictureScale = (page: { width: number }) => FLOW.cardWidth / page.width;

export const cardHeight = () => FLOW.thumbHeight + FLOW.nameHeight;

/**
 * Screens in columns by how many links they are from the start; ones nothing leads to wait
 * in a tray below, in rows. With the `previous` layout, a Screen that keeps its column keeps its place in it, so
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
    columns.slice(0, last).forEach((ids, column) => {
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
    const waiting = columns[last] ?? [];
    const tray =
        waiting.length > 0
            ? {
                  x: FLOW.margin,
                  y:
                      cards.length > 0
                          ? Math.max(...cards.map((card) => card.y + card.height)) + FLOW.trayTop
                          : FLOW.top
              }
            : undefined;
    const pitch = FLOW.cardWidth + FLOW.trayGap;
    const right = Math.max(0, ...cards.map((card) => card.x + card.width));
    const across = Math.max(
        FLOW.trayColumns,
        Math.floor((right - FLOW.margin + FLOW.trayGap) / pitch)
    );
    waiting.forEach((id, index) => {
        cards.push({
            id,
            column: last,
            x: tray!.x + (index % across) * pitch,
            y: tray!.y + Math.floor(index / across) * (cardHeight() + FLOW.rowGap),
            width: FLOW.cardWidth,
            height: cardHeight()
        });
    });
    // In the machine's order, so a card's place in the list never depends on its position.
    const order = new Map(machine.states.map((state, index) => [state.id, index]));
    cards.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

    return bounded(cards, tray);
}

const bounded = (cards: FlowCard[], tray?: Point): FlowLayout => ({
    cards,
    tray,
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
        })),
        layout.tray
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

const clear = (points: Point[], cards: readonly FlowCard[]) =>
    points.slice(1).every((to, index) => cards.every((card) => !crosses(points[index], to, card)));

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
    // Bound the search to the blocking corridor and the whole board. Testing a lane
    // for every card against every other card made routing quadratic while dragging.
    const corridor = cards.filter((card) =>
        direct.slice(1).some((point, index) => crosses(direct[index], point, card))
    );
    const lanes = (obstacles: readonly FlowCard[]) => {
        const left = Math.min(...obstacles.map((card) => card.x)) - FLOW.routeClearance;
        const right =
            Math.max(...obstacles.map((card) => card.x + card.width)) + FLOW.routeClearance;
        const top = Math.min(...obstacles.map((card) => card.y)) - FLOW.routeClearance;
        const bottom =
            Math.max(...obstacles.map((card) => card.y + card.height)) + FLOW.routeClearance;

        return [
            ...[top, bottom].map((y) => compact([start, a, { x: a.x, y }, { x: b.x, y }, b, end])),
            ...[left, right].map((x) => compact([start, a, { x, y: a.y }, { x, y: b.y }, b, end]))
        ];
    };
    const candidates = [...lanes(corridor), ...lanes(cards)];
    const local = candidates
        .filter((points) => clear(points, cards))
        .sort((first, second) => distance(first) - distance(second))[0];
    if (local) {
        return { points: local, path: rounded(local) };
    }
    // Overlapping manual placements can block a port; retain a visible connection.
    const y = Math.min(...cards.map((card) => card.y)) - FLOW.routeClearance;
    const points = compact([start, a, { x: a.x, y }, { x: b.x, y }, b, end]);

    return { points, path: rounded(points) };
}

type ReservedPort = { point: Point; radius: number };

/** Leave room for the visible handle, not just for the line's one-pixel origin. */
function reservePort(
    card: FlowCard,
    side: Side,
    at: Point,
    radius: number,
    occupied: Map<string, ReservedPort[]>
): Point {
    const key = `${card.id}:${side}`;
    const taken = occupied.get(key) ?? [];
    const axis = side === 'left' || side === 'right' ? 'y' : 'x';
    const desired = port(card, side, at);
    const candidates = [
        desired,
        ...taken.flatMap((item) =>
            [-1, 1].map((sign) =>
                port(card, side, {
                    ...desired,
                    [axis]: item.point[axis] + sign * (radius + item.radius)
                })
            )
        )
    ].sort((a, b) => Math.abs(a[axis] - desired[axis]) - Math.abs(b[axis] - desired[axis]));
    const clearance = (point: Point) =>
        Math.min(
            ...taken.map((item) => Math.abs(point[axis] - item.point[axis]) - radius - item.radius)
        );
    // Dense cards retain every action; choose the least crowded spot if the edge is full.
    const point =
        candidates.find((candidate) => clearance(candidate) >= 0) ??
        candidates.sort((a, b) => clearance(b) - clearance(a))[0];
    taken.push({ point, radius });
    occupied.set(key, taken);

    return point;
}

/** Allocate every outgoing handle before any arrowheads, including local actions. */
export function controlPorts(
    machine: Machine,
    layout: FlowLayout,
    anchors: ReadonlyMap<string, Point> = new Map()
): Map<string, Point> {
    const cards = new Map(layout.cards.map((card) => [card.id, card]));
    const occupied = new Map<string, ReservedPort[]>();
    const result = new Map<string, Point>();
    for (const state of machine.states) {
        const source = cards.get(state.id);
        if (!source) {
            continue;
        }
        state.transitions.forEach((transition, index) => {
            const target =
                transition.effect.kind === 'go' ? cards.get(transition.effect.to) : undefined;
            const side = target && target !== source ? facing(source, target)[0] : 'right';
            const at = anchors.get(transition.key) ?? {
                x: source.x + source.width / 2,
                y: source.y + (FLOW.thumbHeight * (index + 1)) / (state.transitions.length + 1)
            };
            result.set(transition.key, reservePort(source, side, at, FLOW.handleRadius, occupied));
        });
    }

    return result;
}

/** Facing ports keep return links local; authored control positions are optional fallbacks. */
export function routeLinks(
    machine: Machine,
    layout: FlowLayout,
    anchors: ReadonlyMap<string, Point> = new Map(),
    departures: ReadonlyMap<string, Point> = controlPorts(machine, layout, anchors),
    drag?: { moving: string; previous: ReadonlyMap<string, FlowLink> }
): FlowLink[] {
    const cards = new Map(layout.cards.map((card) => [card.id, card]));
    const occupied = new Map<string, ReservedPort[]>();
    // Arrivals cannot cover an outgoing handle, even if its transition is visited later.
    for (const state of machine.states) {
        const source = cards.get(state.id);
        if (!source) {
            continue;
        }
        for (const transition of state.transitions) {
            const point = departures.get(transition.key);
            if (!point) {
                continue;
            }
            const target =
                transition.effect.kind === 'go' ? cards.get(transition.effect.to) : undefined;
            const side = target && target !== source ? facing(source, target)[0] : 'right';
            const key = `${source.id}:${side}`;
            const taken = occupied.get(key) ?? [];
            taken.push({ point, radius: FLOW.handleRadius });
            occupied.set(key, taken);
        }
    }
    const links: FlowLink[] = [];
    for (const state of machine.states) {
        const source = cards.get(state.id);
        if (!source) {
            continue;
        }
        for (const transition of state.transitions) {
            const target =
                transition.effect.kind === 'go' ? cards.get(transition.effect.to) : undefined;
            const start = departures.get(transition.key);
            if (!target || !start) {
                continue;
            }
            const [from, to] =
                target === source ? (['right', 'right'] as const) : facing(source, target);
            const end = reservePort(target, to, start, FLOW.arrowRadius, occupied);
            const kept =
                drag && source.id !== drag.moving && target.id !== drag.moving
                    ? drag.previous.get(transition.key)
                    : undefined;
            const previousStart = kept?.points[0];
            const previousEnd = kept?.points.at(-1);
            if (
                kept &&
                kept.from === source.id &&
                kept.to === target.id &&
                previousStart?.x === start.x &&
                previousStart.y === start.y &&
                previousEnd?.x === end.x &&
                previousEnd.y === end.y
            ) {
                links.push(kept);

                continue;
            }
            if (source === target) {
                const reach = start.x + FLOW.portLead * 2;
                const points = compact([
                    start,
                    { x: reach, y: start.y },
                    { x: reach, y: end.y },
                    end
                ]);
                links.push({
                    key: transition.key,
                    from: source.id,
                    to: target.id,
                    points,
                    path: rounded(points)
                });

                continue;
            }
            links.push({
                key: transition.key,
                from: source.id,
                to: target.id,
                ...between(start, end, from, to, layout.cards)
            });
        }
    }

    return links;
}
