import { computed, signal } from 'alien-signals';
import { REACTIVE_NODE } from 'src/store';
import RBush, { type BBox } from 'rbush';
import { DEFAULT_BORDER_WIDTH } from './border';
import { instanceBox, instanceSource } from './componentSource';
import { frameLayout, renderedShape } from './frameLayout';
import { hitsSelectedBox, hitTestShape, shapeIntersectsBox } from './geometry';
import { ARROW_HEAD } from './lineGeometry';
import { drawnBox } from './membership';
import type { Box, Document, Point, Shape } from './types';

export interface SpatialEntry extends BBox {
    id: string;
}

function spatialShape(document: Document, id: string, layout = frameLayout(document)): Shape {
    const shape = renderedShape(document, id, layout) ?? document.shapes[id];
    if (shape?.type !== 'instance' || shape.bounds) {
        return shape;
    }

    const source = instanceSource(document, shape);

    return source ? { ...shape, bounds: instanceBox(shape, source) } : shape;
}

function shapeSpatialBox(document: Document, shape: Shape): BBox {
    const rendered = spatialShape(document, shape.id);
    const box = drawnBox(rendered);
    const strokePad =
        (rendered.borderWidth ?? DEFAULT_BORDER_WIDTH) / 2 +
        (rendered.type === 'line' && rendered.arrow ? ARROW_HEAD.length : 0);

    return {
        minX: box.topLeft.x - strokePad,
        minY: box.topLeft.y - strokePad,
        maxX: box.bottomRight.x + strokePad,
        maxY: box.bottomRight.y + strokePad
    };
}

function isFiniteBox(box: BBox): boolean {
    return (
        Number.isFinite(box.minX) &&
        Number.isFinite(box.minY) &&
        Number.isFinite(box.maxX) &&
        Number.isFinite(box.maxY)
    );
}

function sameBox(a: BBox, b: BBox): boolean {
    return a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY;
}

/**
 * Incremental R-tree spatial index over a document's shapes.
 * Queries sort only the matching entries into drawing order.
 */
export class SpatialIndex {
    private readonly tree = new RBush<SpatialEntry>();
    private readonly entries = new Map<string, SpatialEntry>();
    private readonly order = new Map<string, number>();
    private readonly cleared = signal(0);
    private readonly bounds = new WeakMap<Shape, () => BBox>();

    private box(document: Document, shape: Shape): BBox {
        if (!(REACTIVE_NODE in shape)) {
            return shapeSpatialBox(document, shape);
        }

        const cached = this.bounds.get(shape);
        if (cached) {
            return cached();
        }

        const read = computed(() => shapeSpatialBox(document, shape));
        this.bounds.set(shape, read);

        return read();
    }

    get size(): number {
        return this.entries.size;
    }

    clear(): void {
        this.tree.clear();
        this.entries.clear();
        this.order.clear();
        this.cleared(this.cleared() + 1);
    }

    /**
     * Incrementally synchronizes the R-tree with `document`:
     * - Bulk-loads on initial population for optimal tree packing.
     * - Afterwards only inserts added shapes, removes deleted shapes, and updates moved/resized ones.
     */
    sync(document: Document): void {
        this.cleared();
        const ids = document.shapesIds;

        const bulk: SpatialEntry[] | undefined = this.entries.size === 0 ? [] : undefined;
        this.order.clear();

        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            const shape = document.shapes[id];
            if (!shape) {
                continue;
            }

            const box = this.box(document, shape);
            if (!isFiniteBox(box)) {
                continue;
            }

            this.order.set(id, i);
            const existing = this.entries.get(id);
            if (existing && sameBox(existing, box)) {
                continue;
            }

            if (existing) {
                this.tree.remove(existing);
            }

            const entry = { id, ...box };
            this.entries.set(id, entry);
            if (bulk) {
                bulk.push(entry);
            } else {
                this.tree.insert(entry);
            }
        }

        if (bulk) {
            this.tree.load(bulk);

            return;
        }

        // The order map contains exactly the valid shapes from this pass.
        for (const [id, entry] of this.entries) {
            if (!this.order.has(id)) {
                this.tree.remove(entry);
                this.entries.delete(id);
            }
        }
    }

    /** Test live gesture bounds against indexed stationary shapes without resyncing the tree. */
    overlapsHigherShape(document: Document, id: string, activeIds: ReadonlySet<string>): boolean {
        const shape = document.shapes[id];
        const order = this.order.get(id);
        if (!shape || order === undefined) {
            return true;
        }

        return this.tree
            .search(shapeSpatialBox(document, shape))
            .some((entry) => !activeIds.has(entry.id) && this.order.get(entry.id)! > order);
    }

    /** Returns shape IDs intersecting `box` (expanded by `padding`), sorted in painter's order. */
    queryRect(box: Pick<Box, 'topLeft' | 'bottomRight'>, padding = 0): string[] {
        const hits = this.tree.search({
            minX: box.topLeft.x - padding,
            minY: box.topLeft.y - padding,
            maxX: box.bottomRight.x + padding,
            maxY: box.bottomRight.y + padding
        });

        hits.sort((a, b) => (this.order.get(a.id) ?? 0) - (this.order.get(b.id) ?? 0));

        return hits.map((entry) => entry.id);
    }

    /** Returns candidate shape IDs near `point`, sorted top-most first (reverse drawing order). */
    queryPoint(point: Point, tolerance = 0): string[] {
        return this.queryRect({ topLeft: point, bottomRight: point }, tolerance).reverse();
    }

    /**
     * Returns shapes intersecting `area` (exact SAT check for rotated shapes),
     * in ascending drawing order.
     */
    queryMarquee(
        document: Document,
        area: Pick<Box, 'topLeft' | 'bottomRight'>,
        predicate?: (shape: Shape) => boolean
    ): Shape[] {
        const candidates = this.queryRect(area);
        const result: Shape[] = [];

        for (const id of candidates) {
            const shape = spatialShape(document, id);
            if (!shape || (predicate && !predicate(shape))) {
                continue;
            }

            if (shapeIntersectsBox(shape, area)) {
                result.push(shape);
            }
        }

        return result;
    }

    /**
     * Exact top-most shape hit-test at `point` with `tolerance` (in canvas units).
     * Tries exact shape geometry first, then falls back to selected line/path boxes.
     */
    hitTest(
        document: Document,
        point: Point,
        tolerance: number,
        predicate?: (shape: Shape) => boolean
    ): Shape | undefined {
        return topShapeAtPoint(document, point, tolerance, predicate, this);
    }
}

/** A placed Screen view is a short-lived snapshot. Building a tree for one
 * pointer event costs more than walking its local drawing order directly. */
export function editingSpatialIndex(document: Document) {
    return REACTIVE_NODE in document ? documentSpatialIndex(document) : undefined;
}

/** Look through selection boxes for a direct hit before accepting a box drag. */
export function topShapeAtPoint(
    document: Document,
    point: Point,
    tolerance: number,
    predicate?: (shape: Shape) => boolean,
    index = editingSpatialIndex(document)
): Shape | undefined {
    const ids =
        index?.queryRect({ topLeft: point, bottomRight: point }, tolerance) ?? document.shapesIds;
    const layout = frameLayout(document);
    let fallback: Shape | undefined;

    for (let i = ids.length - 1; i >= 0; i--) {
        const shape = spatialShape(document, ids[i], layout);
        if (!shape) {
            continue;
        }

        const direct = hitTestShape(shape, point, tolerance);
        if (!direct && (fallback || !hitsSelectedBox(shape, point, tolerance))) {
            continue;
        }

        if (predicate && !predicate(shape)) {
            continue;
        }

        if (direct) {
            return shape;
        }

        fallback = shape;
    }

    return fallback;
}

const documentIndices = new WeakMap<Document, () => { index: SpatialIndex }>();

/** Track geometry reads so a camera move only queries the existing tree.
 * Plain snapshots have no signals and must always synchronize. */
export function documentSpatialIndex(document: Document): SpatialIndex {
    const cached = documentIndices.get(document);
    if (cached) {
        return cached().index;
    }

    const index = new SpatialIndex();
    const sync = () => {
        index.sync(document);

        // A new result notifies reactive queries even though the tree mutates in place.
        return { index };
    };
    const read = REACTIVE_NODE in document ? computed(sync) : sync;
    documentIndices.set(document, read);

    return read().index;
}
