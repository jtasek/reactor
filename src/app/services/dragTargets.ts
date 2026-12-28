import type { CarriedShapes } from '../frameAdoption';
import type { SnapTargets } from '../snapping';

/**
 * The lines the drag in progress snaps to, and the shapes' points along them, kept
 * out of the store: there are three lines for each shape on each axis, set once as
 * the drag begins, so nothing needs to follow their changes. `SnapLines` reads them
 * while the drag lasts to mark the points lined up. `carried` holds the dragged shapes'
 * boxes, which tell the frames they lie in.
 */
export function createDragTargets() {
    let current: SnapTargets | null = null;
    let carried: CarriedShapes[] = [];

    return {
        take(targets: SnapTargets) {
            current = targets;
        },
        current: () => current,
        carry(shapes: CarriedShapes[]) {
            carried = shapes;
        },
        carried: () => carried,
        clear() {
            current = null;
            carried = [];
        }
    };
}

export const dragTargets = createDragTargets();
