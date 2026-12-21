import {
    isScreenLayout,
    viewLayoutRoot,
    viewLayoutId,
    screenLayoutMembers,
    screenLayoutDocument
} from './screenLayouts';
import { sharedProperties, type PropertyRow } from './properties';
import { hasLayoutOffset, projectFrameLayout } from './frameLayout';
import { isShapeLocked, isShapeVisible, rectToBox } from './utils';
import { screenSourceShapes } from './screenViews';
import { isReadOnly } from './documentAccess';
import { groupFrame } from './membership';
import { localComponents } from './componentSelection';
import type { Context } from './index';
import type { Component, Document, Frame, InstanceShape, Point, Shape } from './types';
import { frameParents, isFrameLocked, isFrameVisible } from './frameState';
import { MAX_PROJECTED_NODES, projectScreenViews } from './screenProjection';
import { hasNumericLayout } from './contextualLayout';
import { projectGeometry } from './contextualGeometry';
import { untracked } from './untracked';
import { snapshot as json } from 'src/store';
import { translateShape } from './geometry';
import { componentSource, instanceBox, instanceSource } from './componentSource';
import { transformComponentShape } from './componentViewTransform';
import type { ScreenProjection } from './screenProjection';
import type { HandleOwner, ScreenViewAddress, ScreenViewGesture } from 'src/events/types';

export type ScreenViewContainer = Exclude<HandleOwner, { shapeId: string }>;

/**
 * Keep the focused instance's footprint stable while its master bounds change.
 * An editing action may request one view; focus still resolves the full node budget.
 */
export function componentScreenViews(
    state: Context['state'],
    position?: Point,
    viewId?: string,
    flags = true
) {
    const document = state.currentDocument;
    const focus = state.componentEditingReturn?.componentOrigin;
    const instance = focus ? document.shapes[focus.instanceId] : undefined;

    if (
        state.componentEditingReturn?.documentId !== document.id ||
        document.editingComponentId !== focus?.componentId ||
        instance?.type !== 'instance' ||
        instance.componentId !== focus.componentId
    ) {
        return placedScreenViews(document, position, viewId, flags);
    }

    const views = projectScreenViews(
        {
            ...document,
            shapes: {
                ...document.shapes,
                [instance.id]: {
                    ...instance,
                    layoutSize: focus.size,
                    bounds: rectToBox({ ...instance.position, ...focus.size })
                }
            }
        },
        state.previewModes[document.id],
        position
    );

    return viewId === undefined ? views : views.filter((item) => item.view.id === viewId);
}

/**
 * Reuse local geometry for drawing and hit testing; selection is read separately.
 * Without `flags`, shapes are placed unselected and inactive, so the result does
 * not depend on which shapes are selected: see `pointerViewGeometry`.
 */
function placedScreenViews(document: Document, position?: Point, viewId?: string, flags = true) {
    // Geometry has already enforced the shared node budget. Place only the view an
    // editing action needs, avoiding copies and selection reads for every sibling.
    const geometry = document.screenViewGeometry;
    const views =
        viewId === undefined ? geometry : geometry.filter((item) => item.view.id === viewId);

    return views.map((item) => {
        const view = document.frames[item.view.id];
        const offset = position ?? view.position;
        const projection = item.projection;

        if (!projection || (position && offset.x === 0 && offset.y === 0)) {
            return { ...item, view };
        }

        return {
            ...item,
            view,
            projection: {
                ...projection,
                screen: { ...projection.screen, position: offset },
                frames: projection.frames.map((frame) => ({
                    ...frame,
                    position: {
                        x: frame.position.x + offset.x,
                        y: frame.position.y + offset.y
                    }
                })),
                shapes: projection.shapes.map((source) => {
                    const shape = json(source);
                    translateShape(shape, offset);
                    shape.selected = flags && (document.shapes[shape.id]?.selected ?? false);

                    return shape;
                })
            }
        };
    });
}

function screenViewSource(state: Context['state'], address: ScreenViewAddress | null) {
    const document = state.currentDocument;
    const view = address?.documentId === document.id ? document.frames[address.viewId] : undefined;
    const definition = view?.screenId ? document.frames[view.screenId] : undefined;
    const screen = view ? viewLayoutRoot(document, view) : undefined;
    const component = document.components[document.editingComponentId ?? ''];
    const members = component
        ? screenLayoutMembers(document, definition?.id ?? '', viewLayoutId(document, view))
        : null;
    const focus =
        state.componentEditingReturn?.documentId === document.id
            ? state.componentEditingReturn.componentOrigin
            : undefined;
    const instance =
        focus && component && focus.componentId === component.id
            ? document.shapes[focus.instanceId]
            : undefined;
    const throughInstance =
        component?.sourceOnly &&
        instance?.type === 'instance' &&
        instance.componentId === component.id &&
        members?.has(instance.parentFrameId ?? '') &&
        !isShapeLocked(document, instance.id);

    if (
        isReadOnly(state) ||
        document.locked ||
        view?.kind !== 'view' ||
        definition?.kind !== 'screen' ||
        !screen ||
        (address?.drawingOrigin && address.drawingOrigin.screenId !== screen.id) ||
        frameParents(document.frames).get(definition.id) ||
        !isFrameVisible(document, view.id) ||
        !isFrameVisible(document, screen.id) ||
        isFrameLocked(document, view.id) ||
        isFrameLocked(document, screen.id) ||
        (component &&
            (component.library ||
                (component.sourceOnly
                    ? !throughInstance
                    : !component.shapesIds.every((id) =>
                          members?.has(document.shapes[id]?.parentFrameId ?? '')
                      ))))
    ) {
        return null;
    }

    return { view, screen };
}

/**
 * A placed component edits through its Screen; unplaced definitions use the source editor.
 * Pass `views` when they are already projected, so the views are not projected twice.
 */
export function componentScreenView(
    state: Context['state'],
    views?: ReturnType<typeof projectScreenViews>
) {
    if (!state.currentDocument.editingComponentId) {
        return null;
    }
    const address = state.events.pointer.screenView;

    if (!screenViewSource(state, address)) {
        return null;
    }
    const document = state.currentDocument;
    const component = document.components[document.editingComponentId ?? ''];

    if (component?.sourceOnly) {
        const projected = views ?? componentScreenViews(state);
        const placed = projected.find((item) => item.view.id === address?.viewId)?.projection;
        const extra = component.shapesIds.filter((id) => document.shapes[id]?.visible).length - 1;
        const nodes = projected.reduce(
            (total, item) =>
                total +
                (item.projection
                    ? 1 +
                      item.projection.frames.length +
                      item.projection.shapes.length +
                      (componentFocus(state, item.projection) ? extra : 0)
                    : 0),
            0
        );

        return placed && nodes <= MAX_PROJECTED_NODES && projectComponentView(state, placed)
            ? address
            : null;
    }

    return address;
}

/** Whether presses on a View edit its Screen; one that cannot lets them reach the canvas. */
export function canEditThroughView(state: Context['state'], viewId: string) {
    return screenViewSource(state, { documentId: state.currentDocument.id, viewId }) !== null;
}

/** Resolve a local editing address without putting projection data into the document. */
export function editableScreenView(state: Context['state'], address: ScreenViewAddress | null) {
    return resolveScreenView(state, address, false);
}

/**
 * What starting a gesture needs from a view: its address, member IDs and focused
 * component transform. Member geometry is left out, so shapes are not placed on the
 * canvas and callers cannot read view-local positions or change cached geometry.
 */
export function screenViewGestureTarget(
    state: Context['state'],
    address: ScreenViewAddress | null
) {
    const resolved = resolveScreenView(state, address, true);

    if (!resolved) {
        return null;
    }

    const { projection, ...target } = resolved;

    return {
        ...target,
        memberIds: new Set(projection.shapes.map((shape) => shape.id)) as ReadonlySet<string>
    };
}

/** Focused component editing always keeps canvas placement for its coordinate transform. */
function resolveScreenView(
    state: Context['state'],
    address: ScreenViewAddress | null,
    localGeometry: boolean,
    flags = true
) {
    const source = screenViewSource(state, address);

    if (!source) {
        return null;
    }

    const position =
        localGeometry && !state.currentDocument.editingComponentId ? { x: 0, y: 0 } : undefined;
    const projection = componentScreenViews(state, position, source.view.id, flags)[0]?.projection;

    if (!projection) {
        return null;
    }

    const focused = projectComponentView(state, projection);

    if (state.currentDocument.components[state.enteredComponentId ?? '']?.sourceOnly) {
        return focused
            ? {
                  ...source,
                  projection: {
                      ...projection,
                      shapes: focused.shapes,
                      componentRotation: focused.transform.rotation,
                      layoutOffsets: new Set<string>()
                  },
                  component: focused.transform
              }
            : null;
    }

    return { ...source, projection, component: undefined };
}

/** The instance a source-only master is edited through in this projection, if it can be. */
function componentFocus(state: Context['state'], projection: ScreenProjection) {
    const document = state.currentDocument;
    const focus =
        state.componentEditingReturn?.documentId === document.id
            ? state.componentEditingReturn.componentOrigin
            : undefined;
    const component = document.components[document.editingComponentId ?? ''];
    const instance = projection.shapes.find((shape) => shape.id === focus?.instanceId);

    if (
        !focus ||
        focus.componentId !== component?.id ||
        !component.sourceOnly ||
        instance?.type !== 'instance'
    ) {
        return null;
    }

    return { focus, component, instance };
}

/** Pin the requested definition while retaining the placed instance's mode and width context. */
function componentMasterSource(document: Document, instance: InstanceShape, componentId: string) {
    const context = instance.projectedSource?.context;
    const master = projectGeometry(
        {
            ...instance,
            componentId,
            variantMode: undefined,
            variantId: undefined,
            projectedSource: undefined,
            overrides: {}
        },
        document,
        context?.modes ?? {},
        context?.availableWidth,
        undefined,
        undefined,
        context?.widths
    );

    return master.type === 'instance' ? instanceSource(document, master) : null;
}

/** Master geometry stays unchanged; the chosen instance supplies its local editing placement. */
export function projectComponentView(state: Context['state'], projection: ScreenProjection) {
    const document = state.currentDocument;
    const target = componentFocus(state, projection);

    if (!target) {
        return null;
    }

    const { focus, component, instance } = target;
    const source = componentMasterSource(document, instance, component.id);

    if (!source) {
        return null;
    }

    const transform = {
        instanceId: instance.id,
        origin: { ...focus.position },
        position: { ...instance.position },
        size: { ...focus.size },
        rotation: instance.rotation ?? 0
    };
    const shapes = source.shapes
        .filter((shape) => shape.visible)
        .map((member) => {
            const shape = json(member);
            const nested = shape.type === 'instance' ? instanceSource(document, shape) : null;

            if (shape.type === 'instance' && nested) {
                shape.bounds = instanceBox(shape, nested);
            }

            transformComponentShape(shape, transform);

            return shape;
        });

    return {
        shapes,
        transform
    };
}

/**
 * Screen views currently drawn on the canvas, with focused component-in-view
 * editing replacing the edited instance in place.
 */
export function visibleScreenViews(
    state: Context['state'],
    origin?: Point
): { views: ReturnType<typeof componentScreenViews>; focused: boolean } {
    if (state.currentDocument.editingComponentId && !state.events.pointer.screenView) {
        return { views: [], focused: false };
    }

    const views = componentScreenViews(state, origin);
    const focused = componentScreenView(state, views) !== null;

    if (state.currentDocument.editingComponentId && !focused) {
        return { views: [], focused: false };
    }

    if (!focused) {
        return { views, focused: false };
    }

    return {
        focused: true,
        views: views.map((item) => {
            const component = item.projection ? projectComponentView(state, item.projection) : null;

            if (!component || !item.projection) {
                return item;
            }

            return {
                ...item,
                projection: {
                    ...item.projection,
                    componentRotation: component.transform.rotation,
                    shapes: [
                        ...item.projection.shapes.filter(
                            (shape) => shape.id !== component.transform.instanceId
                        ),
                        ...component.shapes
                    ]
                }
            };
        })
    };
}

/**
 * The cheap checks for a shape's handles in a View: it belongs to the View's Screen,
 * is shown and unlocked, and has no layout offset in its source. `stacked` says
 * whether a stack among its frames could still move it at the View's viewport, so a
 * caller holding the View's projection reuses its layout instead of making one.
 */
export function screenViewTransformTarget(document: Document, viewId: string, shapeId: string) {
    return screenViewMembersTarget(document, viewId, [shapeId], false);
}

function screenViewMembersTarget(
    document: Document,
    viewId: string,
    shapeIds: string[],
    includeHidden: boolean
) {
    const view = document.frames[viewId];
    const definition = view?.screenId ? document.frames[view.screenId] : undefined;
    const screen = view ? viewLayoutRoot(document, view) : undefined;

    if (
        view?.kind !== 'view' ||
        definition?.kind !== 'screen' ||
        !screen ||
        shapeIds.length === 0
    ) {
        return null;
    }

    const members = screenLayoutMembers(document, definition.id, viewLayoutId(document, view));
    const master = document.components[document.editingComponentId ?? ''];

    if (
        shapeIds.some(
            (id) =>
                !document.shapes[id] ||
                (!(master?.sourceOnly && master.shapesIds.includes(id)) &&
                    !members.has(document.shapes[id].parentFrameId ?? '')) ||
                (!includeHidden && !isShapeVisible(document, id)) ||
                isShapeLocked(document, id)
        ) ||
        hasLayoutOffset(document, shapeIds)
    ) {
        return null;
    }

    // Only stack rules place frames, so without a stack between the shape and its
    // Screen no viewport can offset it. The owner check above ends this walk.
    const parents = frameParents(document.frames);
    const stacked = shapeIds.some((shapeId) => {
        for (
            let id = document.shapes[shapeId].parentFrameId;
            id;
            id = id === screen.id ? undefined : parents.get(id)
        ) {
            if (document.frames[id].stack) {
                return true;
            }
        }

        return false;
    });

    return { view, screen, stacked };
}

/** A nested frame can move at this viewport even when its source has no layout offset. */
export function canTransformScreenViewShape(document: Document, viewId: string, shapeId: string) {
    const target = screenViewTransformTarget(document, viewId, shapeId);

    return target !== null && !placedLayoutOffset(document, target, [shapeId]);
}

/** Hidden members follow a container, but every member must belong to this Screen. */
export function screenViewContainerTarget(
    document: Document,
    viewId: string,
    owner: ScreenViewContainer
) {
    const container =
        'groupId' in owner
            ? document.groups[owner.groupId]
            : document.components[owner.componentId];

    if (!container || ('library' in container && container.library)) {
        return null;
    }

    const shapeIds = container.shapesIds.filter((id) => document.shapes[id]);
    const target = screenViewMembersTarget(document, viewId, shapeIds, true);

    return target ? { ...target, shapeIds } : null;
}

export function canTransformScreenViewContainer(
    document: Document,
    viewId: string,
    owner: ScreenViewContainer,
    target = screenViewContainerTarget(document, viewId, owner)
) {
    return target !== null && !placedLayoutOffset(document, target, target.shapeIds);
}

function placedLayoutOffset(
    document: Document,
    target: NonNullable<ReturnType<typeof screenViewTransformTarget>>,
    shapeIds: string[]
) {
    if (!target.stacked) {
        return false;
    }

    const { view } = target;
    const resized = screenLayoutDocument(
        document,
        view.screenId!,
        viewLayoutId(document, view),
        view.size
    );

    return hasLayoutOffset({ ...resized, frameLayout: projectFrameLayout(resized) }, shapeIds);
}

/**
 * A marquee only changes selection, so its placed geometry is projected once per
 * gesture rather than on every pointer move.
 */
const marqueeDocuments = new WeakMap<object, Document>();

/** Hit tests and snapping read the same placed geometry as the renderer. */
export function pointerDocument(state: Context['state']): Document {
    const document = state.currentDocument;
    const address = state.events.pointer.screenView;

    if (!address || address.documentId !== document.id) {
        if (document.editingComponentId) {
            return document;
        }

        const source = screenSourceShapes(document);

        if (source.size === 0) {
            return document;
        }

        const canvas: Document = {
            ...document,
            shapes: Object.fromEntries(
                Object.entries(document.shapes).filter(([id]) => !source.has(id))
            ),
            shapesIds: document.shapesIds.filter((id) => !source.has(id))
        };

        const frames = document.groupFrames;
        const componentFrames = document.componentFrames;

        return {
            ...canvas,
            groupFrames: Object.fromEntries(
                Object.values(document.groups).map((group) => [
                    group.id,
                    group.shapesIds.some((id) => source.has(id))
                        ? (groupFrame(canvas, group) ?? undefined)
                        : frames[group.id]
                ])
            ),
            componentFrames: Object.fromEntries(
                localComponents(document).map((component) => [
                    component.id,
                    component.shapesIds.some((id) => source.has(id))
                        ? (groupFrame(canvas, component) ?? undefined)
                        : componentFrames[component.id]
                ])
            )
        };
    }

    const { gesture } = state.events.pointer;
    // Numeric inputs can change mid-marquee; those views must not keep stale geometry.
    const key =
        gesture.kind === 'marquee' && !hasNumericLayout(document) ? untracked(gesture) : null;
    const cached = key ? marqueeDocuments.get(key) : undefined;

    if (cached) {
        return cached;
    }

    const geometry = state.pointerViewGeometry;
    const placedDocument = geometry
        ? withShapeFlags(geometry, document)
        : placedPointerDocument(state, address);

    if (key) {
        marqueeDocuments.set(key, placedDocument);
    }

    return placedDocument;
}

export function placedPointerDocument(
    state: Context['state'],
    address: ScreenViewAddress,
    flags = true
): Document {
    const document = state.currentDocument;

    const projected = resolveScreenView(state, address, false, flags)?.projection;
    const members = document.components[document.editingComponentId ?? '']?.shapesIds;
    const shapes = (projected?.shapes ?? []).filter(
        (shape) => !members || members.includes(shape.id)
    );

    const placed = placedScreenDocument(
        flags ? document : unselectedFields(document),
        shapes,
        projected?.componentRotation
    );

    return {
        ...placed,
        groupFrames: Object.fromEntries(
            Object.values(document.groups).map((group) => [
                group.id,
                groupFrame(placed, placed.groups[group.id]) ?? undefined
            ])
        ),
        componentFrames: Object.fromEntries(
            localComponents(document).map((component) => [
                component.id,
                groupFrame(placed, placed.components[component.id]) ?? undefined
            ])
        )
    };
}

/** The document fields that change with the selection. */
const SELECTION_FIELDS = [
    'shapeSelection',
    'selectedFrameId',
    'selectedShapesIds',
    'selectedShapes',
    'selectedGroupsIds',
    'selectedLayersIds',
    'selectedComponentsIds',
    'selectionExtent',
    'movableSelectedItems',
    'editableSelectedShapesIds'
] as const satisfies readonly (keyof Document)[];

/**
 * The document without its `SELECTION_FIELDS`, read field by field: spreading
 * the document would read the selection too.
 */
function unselectedFields(document: Document): Document {
    const skipped = new Set<string>(SELECTION_FIELDS);

    return Object.fromEntries(
        Object.keys(untracked(document))
            .filter((key) => !skipped.has(key))
            .map((key) => [key, document[key as keyof Document]])
    ) as unknown as Document;
}

/**
 * `placed` with the document's `SELECTION_FIELDS`, and its shapes drawn selected
 * as the document's are. Reads the selection list, not every shape's `selected`
 * flag, and copies only the shapes it marks.
 */
function withShapeFlags(placed: Document, document: Document): Document {
    const shapes = { ...placed.shapes };

    for (const id of document.shapeSelection) {
        if (shapes[id] && document.shapes[id]?.selected) {
            shapes[id] = { ...shapes[id], selected: true };
        }
    }

    return {
        ...placed,
        ...Object.fromEntries(SELECTION_FIELDS.map((key) => [key, document[key]])),
        shapes
    };
}

/** Projected shapes already contain their layout; do not apply it a second time. */
export function placedScreenDocument(document: Document, shapes: Shape[], rotation = 0): Document {
    const containers = <T extends { rotation?: number }>(table: Record<string, T>) =>
        rotation
            ? Object.fromEntries(
                  Object.entries(table).map(([id, item]) => [
                      id,
                      { ...item, rotation: (item.rotation ?? 0) + rotation }
                  ])
              )
            : table;

    return {
        ...document,
        groups: containers(document.groups),
        components: containers(document.components),
        shapes: Object.fromEntries(shapes.map((shape) => [shape.id, shape])),
        shapesIds: shapes.map((shape) => shape.id),
        frameLayout: {
            shapes: {},
            frames: {},
            managedShapes: new Set(),
            managedFrames: new Set(),
            problems: {},
            frameSizes: {},
            shapeSizes: {},
            slots: {}
        }
    };
}

export function sourceOffset(
    view: Pick<Frame, 'position'>,
    screen: Pick<Frame, 'position'>
): Point {
    return { x: screen.position.x - view.position.x, y: screen.position.y - view.position.y };
}

/** A changed placement invalidates the gesture's coordinate system; never guess a new one. */
export function screenViewGestureBlocked(state: Context['state'], context: ScreenViewGesture) {
    const current = screenViewSource(state, context.address);
    const component = context.component;
    const placed = component ? editableScreenView(state, context.address)?.component : undefined;

    return (
        !current ||
        (component &&
            (!placed ||
                placed.instanceId !== component.instanceId ||
                placed.position.x !== component.position.x ||
                placed.position.y !== component.position.y ||
                placed.rotation !== component.rotation ||
                placed.origin.x !== component.origin.x ||
                placed.origin.y !== component.origin.y)) ||
        current.screen.id !== context.screenId ||
        current.view.position.x !== context.position.x ||
        current.view.position.y !== context.position.y ||
        current.view.size.width !== context.size.width ||
        current.view.size.height !== context.size.height ||
        current.screen.position.x !== context.sourcePosition.x ||
        current.screen.position.y !== context.sourcePosition.y
    );
}

/**
 * Where artwork started through a View is added: its source Screen. A drawing
 * gesture is cancelled when its View changes, but two-phase text commits later,
 * so only the Screen chosen at placement is needed; the View may since have moved,
 * been hidden or removed without losing the typed text.
 */
export function drawingScreen(state: Context['state'], address: ScreenViewAddress | null) {
    const origin = address?.drawingOrigin;
    const document = state.currentDocument;
    const screen = origin ? document.frames[origin.screenId] : undefined;

    if (
        !origin ||
        address?.documentId !== document.id ||
        isReadOnly(state) ||
        document.locked ||
        !screen ||
        (!(screen.kind === 'screen' && !frameParents(document.frames).get(screen.id)) &&
            !isScreenLayout(document.frames, screen.id))
    ) {
        return null;
    }

    if (origin.component) {
        return document.components[origin.component.id] &&
            state.enteredComponentId === origin.component.id
            ? {
                  screen,
                  component: origin.component.transform,
                  offset: { x: 0, y: 0 },
                  componentId: origin.component.id
              }
            : null;
    }

    return {
        screen,
        offset: sourceOffset(origin, screen),
        component: undefined,
        componentId: undefined
    };
}

/** Why a keyboard command did nothing in a view that became locked, hidden or deleted. */
export const UNAVAILABLE_VIEW_MESSAGE =
    'That page is locked, hidden or deleted on the canvas. Click the canvas or another page, then try again.';

/** Explains the refusal once, rather than on every repeat of a held key. */
export function reportUnavailableView({ state, actions }: Pick<Context, 'state' | 'actions'>) {
    if (!state.notifications.some(({ message }) => message === UNAVAILABLE_VIEW_MESSAGE)) {
        actions.displayError(UNAVAILABLE_VIEW_MESSAGE);
    }
}

/** Use placed dimensions for read-only measurements without replacing authored inputs. */
export function selectedViewProperties(state: Context['state'], rows: PropertyRow[]) {
    const placed = pointerDocument(state);
    const selected = state.currentDocument.selectedShapesIds
        .map((id) => placed.shapes[id])
        .filter(Boolean);
    const projected = sharedProperties(selected, placed);

    return rows.map((row) =>
        row.readOnly && ['width', 'height'].includes(row.property.key)
            ? (projected.find((item) => item.property.key === row.property.key) ?? row)
            : row
    );
}

/** Pin the rendered source origin while entering focused editing through an instance. */
export function componentEditingOrigin(state: Context['state'], component: Component) {
    if (!component.sourceOnly) {
        return undefined;
    }
    const document = state.currentDocument;
    const instanceId = document.selectedShapesIds.find((id) => {
        const shape = document.shapes[id];

        return shape.type === 'instance' && shape.componentId === component.id;
    });
    if (!instanceId) {
        return undefined;
    }
    const placed = editableScreenView(
        state,
        state.events.pointer.screenView
    )?.projection.shapes.find((shape) => shape.id === instanceId);
    const source =
        (placed?.type === 'instance' ? placed.projectedSource : undefined) ??
        componentSource(document, component.id);
    if (!source) {
        return undefined;
    }

    const master =
        placed?.type === 'instance' ? componentMasterSource(document, placed, component.id) : null;

    return {
        componentId: component.id,
        instanceId,
        position: { ...(master ?? source).box.topLeft },
        size: { width: source.box.width, height: source.box.height }
    };
}
