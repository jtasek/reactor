import RBush, { type BBox } from 'rbush';
import { DEFAULT_BORDER_WIDTH } from './border';
import { instanceBox, instanceSource } from './componentSource';
import { renderedShape } from './frameLayout';
import { hitsSelectedBox, hitTestShape, shapeIntersectsBox } from './geometry';
import { drawnBox } from './membership';
import type { Box, Document, Point, Shape } from './types';
import { REACTIVE_NODE } from 'src/store';
import { computed, signal } from 'alien-signals';

export interface SpatialEntry extends BBox {
    id: string;
}

function spatialShape(document: Document, id: string): Shape {
    const shape = renderedShape(document, id) ?? document.shapes[id];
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
        (rendered.type === 'line' && rendered.arrow ? 12 : 0);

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

/**
 * Incremental R-tree spatial index over a document's shapes.
 * Supports O(log N + K) viewport culling, marquee queries, and top-most point hit-testing.
 */
export class SpatialIndex {
    private tree = new RBush<SpatialEntry>();
    private entries = new Map<string, SpatialEntry>();
    private order = new Map<string, number>();
    private readonly cleared = signal(0);
    private bounds = new WeakMap<Shape, () => BBox>();

    private box(document: Document, shape: Shape): BBox {
        if (!(REACTIVE_NODE in shape)) {
            return shapeSpatialBox(document, shape);
        }

        let read = this.bounds.get(shape);
        if (!read) {
            read = computed(() => shapeSpatialBox(document, shape));
            this.bounds.set(shape, read);
        }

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

        if (this.entries.size === 0 && ids.length > 0) {
            const bulk: SpatialEntry[] = [];

            for (let i = 0; i < ids.length; i++) {
                const id = ids[i];
                const shape = document.shapes[id];
                if (!shape) continue;

                const box = this.box(document, shape);
                if (!isFiniteBox(box)) continue;

                const entry: SpatialEntry = { id, ...box };
                this.entries.set(id, entry);
                this.order.set(id, i);
                bulk.push(entry);
            }

            this.tree.load(bulk);
            return;
        }

        const seen = new Set<string>();
        this.order.clear();

        for (let i = 0; i < ids.length; i++) {
            const id = ids[i];
            const shape = document.shapes[id];
            if (!shape) continue;

            const next = this.box(document, shape);
            if (!isFiniteBox(next)) continue;

            seen.add(id);
            this.order.set(id, i);
            const existing = this.entries.get(id);

            if (!existing) {
                const entry: SpatialEntry = { id, ...next };
                this.entries.set(id, entry);
                this.tree.insert(entry);
            } else if (
                existing.minX !== next.minX ||
                existing.minY !== next.minY ||
                existing.maxX !== next.maxX ||
                existing.maxY !== next.maxY
            ) {
                this.tree.remove(existing);
                const entry: SpatialEntry = { id, ...next };
                this.entries.set(id, entry);
                this.tree.insert(entry);
            }
        }

        for (const [id, entry] of this.entries) {
            if (!seen.has(id)) {
                this.tree.remove(entry);
                this.entries.delete(id);
            }
        }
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
        const hits = this.tree.search({
            minX: point.x - tolerance,
            minY: point.y - tolerance,
            maxX: point.x + tolerance,
            maxY: point.y + tolerance
        });

        hits.sort((a, b) => (this.order.get(b.id) ?? 0) - (this.order.get(a.id) ?? 0));

        return hits.map((entry) => entry.id);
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
            if (!shape) continue;
            if (predicate && !predicate(shape)) continue;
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
        const candidates = this.queryPoint(point, tolerance);
        const eligible: Shape[] = [];

        for (const id of candidates) {
            const shape = spatialShape(document, id);
            if (!shape) continue;
            if (predicate && !predicate(shape)) continue;
            eligible.push(shape);
            if (hitTestShape(shape, point, tolerance)) {
                return shape;
            }
        }

        for (const shape of eligible) {
            if (hitsSelectedBox(shape, point, tolerance)) {
                return shape;
            }
        }

        return undefined;
    }
}

const documentIndices = new WeakMap<Document, () => { index: SpatialIndex }>();

/** Track geometry reads so a camera move only queries the existing tree.
 * Plain snapshots have no signals and must always synchronize. */
export function documentSpatialIndex(document: Document): SpatialIndex {
    let read = documentIndices.get(document);

    if (!read) {
        const index = new SpatialIndex();
        const sync = () => {
            index.sync(document);

            // A new result notifies reactive queries even though the tree mutates in place.
            return { index };
        };
        read = REACTIVE_NODE in document ? computed(sync) : sync;
        documentIndices.set(document, read);
    }

    return read().index;
}
