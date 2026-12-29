import React, {
    Children,
    FC,
    PointerEvent,
    ReactElement,
    ReactNode,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';
import type { PanelPlacement } from 'src/app/types';
import { CloseButton } from '../Controls';
import { useActions, useControls, usePanelLayout } from 'src/app/hooks';
import { beyondClickSlip } from 'src/events/gestures';
import styles from './styles.css';
import { dockGeometryStyle, EDGE_ZONE_HEIGHT_PX, STATUS_BAR_HEIGHT_PX } from './geometry';

type Dock = PanelPlacement['dock'];
type DockZone = Exclude<Dock, null>;
type Docking = 'horizontal' | 'vertical' | 'both';

const orientationOf = (dock: Dock) =>
    dock === 'top' || dock === 'bottom' ? 'horizontal' : 'vertical';
const allowsDock = (dock: Dock, docking: Docking) =>
    dock === null || docking === 'both' || orientationOf(dock) === docking;

const KEYBOARD_MOVE_STEP_PX = 10;
/** The space between a dragged panel and the dock hint above it. */
const DOCK_HINT_GAP_PX = 6;
/** The room the dock hint takes above a dragged panel; with less, it goes below the pointer. */
const DOCK_HINT_ROOM_PX = 30;
/** The smallest a panel is resized to: room for a few rows under its header. */
const MIN_PANEL_SIZE = { width: 160, height: 80 };
const UNMEASURED_PANEL_SIZE = { width: 320, height: 200 };
const SCREEN_COORDINATE_SCALE = 1;

interface DockablePanelProps {
    id: string;
    title: string;
    children: ReactNode;
    visible?: boolean;
    onClose?: () => void;
    /** Top/bottom are horizontal; side and corner docks are vertical. Floating is always allowed. */
    docking?: Docking;
    /** Optional alternate content for top/bottom docks; children is the vertical/floating view. */
    horizontalView?: ReactNode;
}

interface Drag {
    id: string;
    pointerId: number;
    start: { x: number; y: number };
    moved: boolean;
    pointer: { x: number; y: number };
    offset: { x: number; y: number };
    /** The panel's size as the drag began; it keeps it while it follows the pointer. */
    size: { width: number; height: number };
    dock: Dock;
    /** Where among the other panels in `dock` the panel would go. */
    index: number;
    docking: Docking;
}

/** The bottom corner of a panel a resize drags. */
type Corner = 'left' | 'right';

interface Resize {
    id: string;
    pointerId: number;
    corner: Corner;
    start: { x: number; y: number };
    /** The panel's box when the drag began. */
    from: { x: number; y: number; width: number; height: number };
    size: NonNullable<PanelPlacement['size']>;
    position: { x: number; y: number };
    /** Whether the pointer went beyond a click's slip, so the release resizes. */
    moved: boolean;
}

/** The corners a panel can be resized by: the one away from the edge it is docked to. */
const RESIZE_CORNERS: Record<Exclude<Dock, null> | 'floating', Corner[]> = {
    'top-left': ['right'],
    left: ['right'],
    'bottom-left': ['right'],
    'top-right': ['left'],
    right: ['left'],
    'bottom-right': ['left'],
    top: ['left', 'right'],
    bottom: ['left', 'right'],
    floating: ['left', 'right']
};

const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), Math.max(min, max));

export const DockablePanel: FC<DockablePanelProps> = () => null;

interface SideDockMetrics {
    width: number;
    right: number;
    gap: number;
}

const zoneAt = (
    x: number,
    y: number,
    metrics: SideDockMetrics,
    viewport: { width: number; height: number }
): Dock => {
    const { width: sideWidth, right: leftEnd, gap } = metrics;
    const zoneHeight = EDGE_ZONE_HEIGHT_PX;
    const bottom = viewport.height - STATUS_BAR_HEIGHT_PX;
    const rightStart = viewport.width - sideWidth;
    const topEnd = zoneHeight;
    const bottomStart = bottom - zoneHeight;

    if (x < 0 || x > viewport.width || y < 0 || y > bottom) return null;
    if (x <= leftEnd && y < topEnd) return 'top-left';
    if (x <= leftEnd && y >= bottomStart) return 'bottom-left';
    if (x >= rightStart && y < topEnd) return 'top-right';
    if (x >= rightStart && y >= bottomStart) {
        return 'bottom-right';
    }
    if (x <= leftEnd && y >= zoneHeight + gap && y < bottomStart - gap) {
        return 'left';
    }
    if (x >= rightStart && y >= zoneHeight + gap && y < bottomStart - gap) {
        return 'right';
    }
    if (y < topEnd && x > leftEnd + gap && x < rightStart - gap) {
        return 'top';
    }
    if (y >= bottomStart && x > leftEnd + gap && x < rightStart - gap) {
        return 'bottom';
    }

    return null;
};

const DOCK_ZONES: Array<{ dock: DockZone; className: string; label: string }> = [
    { dock: 'top-left', className: 'zoneTopLeft', label: 'Top left' },
    { dock: 'left', className: 'zoneLeft', label: 'Left' },
    { dock: 'bottom-left', className: 'zoneBottomLeft', label: 'Bottom left' },
    { dock: 'top-right', className: 'zoneTopRight', label: 'Top right' },
    { dock: 'right', className: 'zoneRight', label: 'Right' },
    { dock: 'bottom-right', className: 'zoneBottomRight', label: 'Bottom right' },
    { dock: 'top', className: 'zoneTop', label: 'Top' },
    { dock: 'bottom', className: 'zoneBottom', label: 'Bottom' }
];

const DockZones: FC<{ activeDock: Dock | undefined; docking: Docking }> = ({
    activeDock,
    docking
}) => {
    if (activeDock === undefined) return null;

    return (
        <div className={styles.dockZones} aria-hidden="true">
            {DOCK_ZONES.filter(({ dock }) => allowsDock(dock, docking)).map(
                ({ dock, className, label }) => (
                    <div
                        key={dock}
                        className={`${styles.zone} ${styles[className as keyof typeof styles]} ${
                            dock === activeDock ? styles.activeZone : ''
                        }`}
                        data-zone={dock}
                        title={label}
                    />
                )
            )}
        </div>
    );
};

export const PanelLayout: FC<{ children: ReactNode; toolbar?: ReactNode }> = ({
    children,
    toolbar
}) => {
    const panelLayout = usePanelLayout();
    const controls = useControls();
    const {
        setPanelPlacement,
        ui: { hideControl }
    } = useActions();
    // Floating panels by last use, the most recent last; it sets their stacking order.
    const [floatOrder, setFloatOrder] = useState<string[]>([]);
    const previousFloats = useRef<string[]>([]);
    const [drag, setDrag] = useState<Drag>();
    const [resize, setResize] = useState<Resize>();
    const dragRef = useRef(drag);
    dragRef.current = drag;
    const isDraggingPanel = Boolean(drag);
    const isResizingPanel = Boolean(resize);
    // The layer's box: the window's, less what a page keeps above it. Placements are inside it.
    const [viewport, setViewport] = useState({
        x: 0,
        y: 0,
        width: window.innerWidth,
        height: window.innerHeight
    });
    const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
    const handle = useRef<HTMLButtonElement>(null);
    const panelLayer = useRef<HTMLDivElement>(null);
    const pendingFocus = useRef<string | null>(null);
    /** The docked panels' middles as a drag began; only the drop marker moves them meanwhile. */
    const dockedMiddles = useRef<Array<{ dock?: string; id?: string; middle: number }>>([]);
    const sideDockMetrics = useRef<SideDockMetrics | null>(null);
    const readSideDockMetrics = () => {
        const sideDock = panelLayer.current?.querySelector('[data-dock="left"]');
        if (!sideDock) {
            return null;
        }

        const { width, right } = sideDock.getBoundingClientRect();

        return {
            width,
            right: right - viewport.x,
            gap: Number.parseFloat(getComputedStyle(sideDock).rowGap)
        };
    };
    const dockAtPointer = (x: number, y: number, docking: Docking) => {
        // Read the rendered column so hit testing follows the panel-width token and viewport cap.
        const metrics = sideDockMetrics.current ?? readSideDockMetrics();
        if (!metrics) {
            return null;
        }
        const dock = zoneAt(x - viewport.x, y - viewport.y, metrics, viewport);

        return allowsDock(dock, docking) ? dock : null;
    };
    /** How many of the other panels docked in `dock` lie above `y`, where a drop lands. */
    const dropIndex = (dock: Dock, id: string, y: number) =>
        dockedMiddles.current.filter(
            (panel) => panel.dock === dock && panel.id !== id && panel.middle < y
        ).length;
    const panelDock = ({ props }: ReactElement<DockablePanelProps>): Dock => {
        const dock = panelLayout[props.id]?.dock ?? null;

        // Old saved placements can predate a panel's docking restrictions.
        return allowsDock(dock, props.docking ?? 'both') ? dock : null;
    };
    /** The panels docked in `dock`, in the order they were placed there. */
    const dockedPanels = (dock: DockZone) =>
        visiblePanels
            .filter((panel) => panelDock(panel) === dock)
            .sort(
                (first, second) =>
                    (panelLayout[first.props.id]?.order ?? Infinity) -
                        (panelLayout[second.props.id]?.order ?? Infinity) || 0
            );

    useLayoutEffect(() => {
        const resize = () => {
            const { left = 0, top = 0 } = panelLayer.current?.getBoundingClientRect() ?? {};

            setViewport((current) => {
                const next = {
                    x: left,
                    y: top,
                    width: window.innerWidth - left,
                    height: window.innerHeight - top
                };

                return current.x === next.x &&
                    current.y === next.y &&
                    current.width === next.width &&
                    current.height === next.height
                    ? current
                    : next;
            });
        };
        resize();
        window.addEventListener('resize', resize);

        return () => window.removeEventListener('resize', resize);
    }, []);

    useEffect(() => {
        if (!isDraggingPanel) return;

        const cancel = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopImmediatePropagation();
            const current = dragRef.current;
            if (current) {
                handle.current?.releasePointerCapture(current.pointerId);
            }
            setDrag(undefined);
        };

        const reset = () => setDrag(undefined);
        window.addEventListener('keydown', cancel, true);
        window.addEventListener('blur', reset);
        window.addEventListener('contextmenu', reset, true);

        return () => {
            sideDockMetrics.current = null;
            window.removeEventListener('keydown', cancel, true);
            window.removeEventListener('blur', reset);
            window.removeEventListener('contextmenu', reset, true);
        };
    }, [isDraggingPanel]);

    useEffect(() => {
        if (!isResizingPanel) return;

        const cancel = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopImmediatePropagation();
            setResize(undefined);
        };
        const reset = () => setResize(undefined);

        window.addEventListener('keydown', cancel, true);
        window.addEventListener('blur', reset);

        return () => {
            window.removeEventListener('keydown', cancel, true);
            window.removeEventListener('blur', reset);
        };
    }, [isResizingPanel]);

    const panels = Children.toArray(children) as Array<ReactElement<DockablePanelProps>>;
    const visiblePanels = panels.filter(
        ({ props }) =>
            props.visible ??
            controls[props.id as keyof typeof controls]?.visible ??
            props.id === 'stats'
    );
    const visiblePanelLocations = visiblePanels
        .map((panel) => `${panel.props.id}:${panelDock(panel) ?? 'floating'}`)
        .join('|');

    const raisePanel = useCallback(
        (id: string) =>
            setFloatOrder((order) =>
                order.at(-1) === id ? order : [...order.filter((item) => item !== id), id]
            ),
        []
    );

    const floatingIds = visiblePanels
        .filter((panel) => panelDock(panel) === null)
        .map((panel) => panel.props.id)
        .join('|');

    useLayoutEffect(() => {
        const ids = floatingIds ? floatingIds.split('|') : [];
        const opened = ids.filter((id) => !previousFloats.current.includes(id)).at(-1);

        previousFloats.current = ids;

        if (opened) {
            raisePanel(opened);
        }
    }, [floatingIds, raisePanel]);

    useLayoutEffect(() => {
        if (!pendingFocus.current) return;
        panelLayer.current
            ?.querySelector<HTMLButtonElement>(`[data-panel="${pendingFocus.current}"] > button`)
            ?.focus({ preventScroll: true });
        pendingFocus.current = null;
    }, [visiblePanelLocations]);

    useEffect(() => {
        const layer = panelLayer.current;

        if (!layer) return;

        const observers: ResizeObserver[] = [];
        const updateSize = (id: string, width: number, height: number) => {
            setSizes((current) =>
                current[id]?.width === width && current[id]?.height === height
                    ? current
                    : { ...current, [id]: { width, height } }
            );
        };

        layer.querySelectorAll<HTMLElement>('[data-panel]').forEach((node) => {
            const id = node.dataset.panel;

            if (!id) return;

            const bounds = node.getBoundingClientRect();
            updateSize(id, bounds.width, bounds.height);

            if (typeof ResizeObserver === 'undefined') return;

            const observer = new ResizeObserver(([entry]) => {
                updateSize(id, entry.contentRect.width, entry.contentRect.height);
            });
            observer.observe(node);
            observers.push(observer);
        });

        return () => observers.forEach((observer) => observer.disconnect());
    }, [visiblePanelLocations]);
    const renderPanel = (panel: ReactElement<DockablePanelProps>, dock: Dock) => {
        const { id, title, children, horizontalView, onClose, docking = 'both' } = panel.props;
        // Focus inside a closing panel moves to the header of the panel shown beside it;
        // a panel with its own `onClose` places focus itself.
        const close =
            onClose ??
            (id in controls
                ? (event: React.MouseEvent<HTMLButtonElement>) => {
                      if (
                          event.currentTarget.closest('section')?.contains(document.activeElement)
                      ) {
                          const others = visiblePanels.map((other) => other.props.id);
                          const at = others.indexOf(id);

                          pendingFocus.current = others[at + 1] ?? others[at - 1] ?? null;
                      }
                      hideControl(id);
                  }
                : undefined);
        const orientation = orientationOf(dock);
        const content = orientation === 'horizontal' ? (horizontalView ?? children) : children;
        const placement = panelLayout[id] ?? { dock: null, position: { x: 0, y: 0 } };
        const floating = !dock;
        // A panel docked to a side fills its column, so only its height resizes there; its own
        // width waits until it floats again.
        const resizesWidth = floating || orientation === 'horizontal';
        const size = sizes[id] ?? UNMEASURED_PANEL_SIZE;
        const maxX = Math.max(0, viewport.width - size.width);
        const maxY = Math.max(0, viewport.height - size.height);
        const position = {
            x: Math.max(0, Math.min(placement.position.x, maxX)),
            y: Math.max(0, Math.min(placement.position.y, maxY))
        };
        const isDragging = drag?.id === id;
        const lifted = isDragging && drag.moved ? drag : undefined;
        const resizing = resize?.id === id ? resize : undefined;
        const chosenSize = resizing?.size ?? placement.size;
        const shownPosition = resizing?.position ?? position;
        /** Places the panel; docked, it goes at `index` among the other panels there. */
        const place = (next: Omit<PanelPlacement, 'size' | 'order'>, index = Infinity) => {
            const sized = placement.size ? { ...next, size: placement.size } : next;

            if (!next.dock) {
                setPanelPlacement({ id, placement: sized });
                return;
            }

            const others = dockedPanels(next.dock)
                .map((panel) => panel.props.id)
                .filter((other) => other !== id);
            const orders = others
                .map((other) => panelLayout[other]?.order)
                .filter((order): order is number => order !== undefined);

            // With every other panel ordered, the panel alone takes a place between its neighbors.
            if (orders.length === others.length) {
                const at = Math.min(index, others.length);
                const above = orders[at - 1];
                const below = orders[at];
                const order =
                    above === undefined
                        ? (below ?? 1) - 1
                        : below === undefined
                          ? above + 1
                          : (above + below) / 2;

                setPanelPlacement({ id, placement: { ...sized, order } });
                return;
            }

            [...others.slice(0, index), id, ...others.slice(index)].forEach((panelId, order) => {
                const current: PanelPlacement | undefined =
                    panelId === id ? sized : panelLayout[panelId];

                if (current && (panelId === id || current.order !== order)) {
                    setPanelPlacement({ id: panelId, placement: { ...current, order } });
                }
            });
        };
        const placeWithKeyboard = (next: PanelPlacement) => {
            // Docking where it already is would move it to the end of its dock.
            if (!allowsDock(next.dock, docking) || (next.dock !== null && next.dock === dock)) {
                return;
            }
            if (next.dock !== dock) {
                pendingFocus.current = id;
            }
            place(next);
        };
        /** The box a corner dragged by `dx`, `dy` from `from` leaves the panel, if it changes. */
        const resized = (corner: Corner, from: Resize['from'], dx: number, dy: number) => {
            const width = !resizesWidth
                ? placement.size?.width
                : clamp(
                      from.width + (corner === 'right' ? dx : -dx),
                      MIN_PANEL_SIZE.width,
                      floating
                          ? corner === 'right'
                              ? viewport.width - from.x
                              : from.x + from.width
                          : viewport.width
                  );
            // The height is chosen only once the corner moves up or down, so widening a
            // panel leaves it growing with its content.
            const height = beyondClickSlip({ x: 0, y: 0 }, { x: 0, y: dy }, SCREEN_COORDINATE_SCALE)
                ? clamp(from.height + dy, MIN_PANEL_SIZE.height, viewport.height - from.y)
                : placement.size?.height;

            if (!resizesWidth && height === placement.size?.height) {
                return undefined;
            }

            return {
                size: {
                    ...(width === undefined ? {} : { width }),
                    ...(height === undefined ? {} : { height })
                },
                position: {
                    x:
                        floating && corner === 'left'
                            ? from.x + from.width - (width ?? from.width)
                            : position.x,
                    y: position.y
                }
            };
        };
        const resizeTo = (next: Pick<Resize, 'size' | 'position'>) =>
            setPanelPlacement({
                id,
                placement: {
                    ...placement,
                    position: floating ? next.position : placement.position,
                    size: next.size
                }
            });
        const panelBox = (element: Element) => {
            const bounds = element.closest('[data-panel]')?.getBoundingClientRect();

            return (
                bounds && {
                    x: bounds.left - viewport.x,
                    y: bounds.top - viewport.y,
                    width: bounds.width,
                    height: bounds.height
                }
            );
        };
        // Docked to a side, only the height shown is restored; the width waits for floating.
        const keptWidth = resizesWidth ? undefined : placement.size?.width;
        const restoreSize = () =>
            setPanelPlacement({
                id,
                placement: {
                    dock: placement.dock,
                    position,
                    ...(placement.order === undefined ? {} : { order: placement.order }),
                    ...(keptWidth === undefined ? {} : { size: { width: keptWidth } })
                }
            });

        const grip = (corner: Corner) => (
            <button
                key={corner}
                type="button"
                className={`${styles.grip} ${corner === 'left' ? styles.gripLeft : styles.gripRight}`}
                aria-label={`Resize ${title}. Use ${resizesWidth ? 'arrow keys' : 'the up and down arrow keys'} to resize, Delete to restore the default size.`}
                onPointerDown={(event) => {
                    const from = panelBox(event.currentTarget);

                    if (event.button !== 0 || drag || resize || !from) return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    setResize({
                        id,
                        pointerId: event.pointerId,
                        corner,
                        start: { x: event.clientX, y: event.clientY },
                        from,
                        size: { width: from.width, height: from.height },
                        position: { x: from.x, y: from.y },
                        moved: false
                    });
                }}
                onPointerMove={(event) => {
                    if (!resizing || resizing.pointerId !== event.pointerId) return;
                    event.preventDefault();
                    if (
                        !resizing.moved &&
                        !beyondClickSlip(
                            resizing.start,
                            { x: event.clientX, y: event.clientY },
                            SCREEN_COORDINATE_SCALE
                        )
                    )
                        return;
                    const next = resized(
                        corner,
                        resizing.from,
                        event.clientX - resizing.start.x,
                        event.clientY - resizing.start.y
                    );

                    if (next) setResize({ ...resizing, moved: true, ...next });
                }}
                onPointerUp={(event) => {
                    if (!resizing || resizing.pointerId !== event.pointerId) return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (resizing.moved) resizeTo(resizing);
                    setResize(undefined);
                }}
                onPointerCancel={() => setResize(undefined)}
                onLostPointerCapture={() => setResize(undefined)}
                onDoubleClick={restoreSize}
                onKeyDown={(event) => {
                    const step = {
                        ArrowLeft: { dx: -KEYBOARD_MOVE_STEP_PX, dy: 0 },
                        ArrowRight: { dx: KEYBOARD_MOVE_STEP_PX, dy: 0 },
                        ArrowUp: { dx: 0, dy: -KEYBOARD_MOVE_STEP_PX },
                        ArrowDown: { dx: 0, dy: KEYBOARD_MOVE_STEP_PX }
                    }[event.key];

                    if (event.key === 'Delete' || event.key === 'Backspace') {
                        event.preventDefault();
                        event.stopPropagation();
                        restoreSize();
                        return;
                    }

                    const from = panelBox(event.currentTarget);

                    if (!step || !from || (step.dx && !resizesWidth)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    // The arrow keys say which way the panel grows, whichever corner has focus.
                    const next = resized('right', from, step.dx, step.dy);

                    if (next) resizeTo(next);
                }}
            />
        );

        const begin = (event: PointerEvent<HTMLButtonElement>) => {
            if (event.button !== 0 || drag) return;
            const bounds = event.currentTarget.closest('[data-panel]')?.getBoundingClientRect();
            if (!bounds) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            handle.current = event.currentTarget;
            sideDockMetrics.current = readSideDockMetrics();
            dockedMiddles.current = [
                ...(panelLayer.current?.querySelectorAll<HTMLElement>(
                    '[data-dock] > [data-panel]'
                ) ?? [])
            ].map((element) => {
                const panel = element.getBoundingClientRect();

                return {
                    dock: element.parentElement?.dataset.dock,
                    id: element.dataset.panel,
                    middle: panel.top + panel.height / 2
                };
            });
            setDrag({
                id,
                pointerId: event.pointerId,
                start: { x: event.clientX, y: event.clientY },
                moved: false,
                docking,
                pointer: { x: event.clientX, y: event.clientY },
                offset: { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
                size: { width: bounds.width, height: bounds.height },
                dock: null,
                index: 0
            });
        };

        const move = (event: PointerEvent<HTMLButtonElement>) => {
            if (!isDragging || drag.pointerId !== event.pointerId) return;
            event.preventDefault();
            if (
                !drag.moved &&
                !beyondClickSlip(
                    drag.start,
                    { x: event.clientX, y: event.clientY },
                    SCREEN_COORDINATE_SCALE
                )
            )
                return;
            const dock = dockAtPointer(event.clientX, event.clientY, docking);

            setDrag({
                ...drag,
                moved: true,
                pointer: { x: event.clientX, y: event.clientY },
                dock,
                index: dropIndex(dock, id, event.clientY)
            });
        };

        const finish = (event: PointerEvent<HTMLButtonElement>) => {
            if (!isDragging || drag.pointerId !== event.pointerId) return;
            event.preventDefault();
            event.stopPropagation();
            if (
                !drag.moved &&
                !beyondClickSlip(
                    drag.start,
                    { x: event.clientX, y: event.clientY },
                    SCREEN_COORDINATE_SCALE
                )
            ) {
                setDrag(undefined);
                return;
            }
            const nextDock = dockAtPointer(event.clientX, event.clientY, docking);
            place(
                {
                    dock: nextDock,
                    position: {
                        x: Math.max(0, Math.min(event.clientX - drag.offset.x - viewport.x, maxX)),
                        y: Math.max(0, Math.min(event.clientY - drag.offset.y - viewport.y, maxY))
                    }
                },
                dropIndex(nextDock, id, event.clientY)
            );
            setDrag(undefined);
        };

        return (
            <section
                key={id}
                className={`${styles.panel} ${close ? styles.closable : ''} ${floating ? styles.floating : styles.docked} ${
                    lifted ? styles.lifted : ''
                }`}
                data-panel={id}
                data-floating-panel={floating ? '' : undefined}
                onPointerDownCapture={floating ? () => raisePanel(id) : undefined}
                onFocusCapture={floating ? () => raisePanel(id) : undefined}
                aria-label={onClose ? title : undefined}
                data-orientation={orientation}
                style={{
                    ...(floating
                        ? {
                              left: shownPosition.x,
                              top: shownPosition.y,
                              zIndex: floatOrder.indexOf(id) + 1
                          }
                        : {}),
                    // A size chosen on a larger window shrinks to fit this one.
                    ...(chosenSize?.width !== undefined && resizesWidth
                        ? {
                              width: Math.min(chosenSize.width, viewport.width),
                              // The wider variable editor still leaves navigation reachable.
                              maxWidth:
                                  id === 'variables'
                                      ? 'calc(100vw - var(--application-bar-space))'
                                      : 'none'
                          }
                        : {}),
                    ...(chosenSize?.height === undefined
                        ? {}
                        : {
                              height: Math.min(
                                  chosenSize.height,
                                  viewport.height - STATUS_BAR_HEIGHT_PX
                              ),
                              maxHeight: 'none'
                          }),
                    // Dragged, the panel itself follows the pointer from where it was grabbed.
                    ...(lifted
                        ? {
                              left: lifted.pointer.x - lifted.offset.x - viewport.x,
                              top: lifted.pointer.y - lifted.offset.y - viewport.y,
                              width: lifted.size.width,
                              height: lifted.size.height,
                              maxWidth: 'none',
                              maxHeight: 'none'
                          }
                        : {})
                }}
            >
                <button
                    className={styles.handle}
                    type="button"
                    aria-label={`Move ${title}. Use arrow keys to move, Shift and arrow keys to dock, Alt and up or down to reorder it in its dock, Enter to float.`}
                    title={id === 'sideBar' ? title : undefined}
                    onPointerDown={begin}
                    onPointerMove={move}
                    onPointerUp={finish}
                    onPointerCancel={() => setDrag(undefined)}
                    onLostPointerCapture={() => setDrag(undefined)}
                    onKeyDown={(event) => {
                        if (
                            ![
                                'ArrowUp',
                                'ArrowDown',
                                'ArrowLeft',
                                'ArrowRight',
                                'Enter',
                                'Escape'
                            ].includes(event.key)
                        )
                            return;
                        event.stopPropagation();
                        if (event.key === 'Escape') {
                            if (!drag) return;
                            event.preventDefault();
                            setDrag(undefined);
                            return;
                        }
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            placeWithKeyboard({ dock: null, position });
                            return;
                        }
                        if (event.key.startsWith('Arrow')) {
                            event.preventDefault();
                            if (
                                event.altKey &&
                                dock &&
                                (event.key === 'ArrowUp' || event.key === 'ArrowDown')
                            ) {
                                const at = dockedPanels(dock)
                                    .map((panel) => panel.props.id)
                                    .indexOf(id);

                                place(
                                    { dock, position },
                                    Math.max(0, at + (event.key === 'ArrowUp' ? -1 : 1))
                                );
                                return;
                            }
                            if (event.shiftKey) {
                                const dock =
                                    event.key === 'ArrowLeft'
                                        ? 'left'
                                        : event.key === 'ArrowRight'
                                          ? 'right'
                                          : event.key === 'ArrowUp'
                                            ? 'top'
                                            : 'bottom';
                                placeWithKeyboard({ ...placement, dock });
                                return;
                            }
                            const x =
                                position.x +
                                (event.key === 'ArrowLeft'
                                    ? -KEYBOARD_MOVE_STEP_PX
                                    : event.key === 'ArrowRight'
                                      ? KEYBOARD_MOVE_STEP_PX
                                      : 0);
                            const y =
                                position.y +
                                (event.key === 'ArrowUp'
                                    ? -KEYBOARD_MOVE_STEP_PX
                                    : event.key === 'ArrowDown'
                                      ? KEYBOARD_MOVE_STEP_PX
                                      : 0);
                            placeWithKeyboard({ dock: null, position: { x, y } });
                        }
                    }}
                >
                    {id === 'sideBar' ? <span aria-hidden="true">☰</span> : title}
                </button>
                {close && (
                    // Wrapped, so `> button` stays the panel's header.
                    <div className={styles.closeCorner}>
                        <CloseButton label={`Close ${title}`} onClick={close} />
                    </div>
                )}
                <div className={styles.content}>{content}</div>
                <div className={styles.grips}>{RESIZE_CORNERS[dock ?? 'floating'].map(grip)}</div>
            </section>
        );
    };

    const docked = (dock: DockZone) => {
        const panels = dockedPanels(dock);
        // While a panel is dragged here, a line shows where among the others it would go.
        const marker =
            drag?.moved && drag.dock === dock ? (
                <div key="drop" className={styles.dropMarker} data-drop-marker />
            ) : null;
        const children = panels.map((panel) => renderPanel(panel, dock));
        const liftedAt = drag?.moved ? panels.findIndex((panel) => panel.props.id === drag.id) : -1;

        // A dragged panel leaves its outline behind, so the panels around it stay put.
        if (drag && liftedAt >= 0) {
            children.splice(
                liftedAt,
                0,
                <div
                    key="place"
                    className={styles.liftedPlace}
                    style={{ width: drag.size.width, height: drag.size.height }}
                    data-panel-place
                    aria-hidden="true"
                />
            );
        }

        if (marker && drag) {
            const next = panels.filter((panel) => panel.props.id !== drag.id)[drag.index];

            children.splice(
                next ? children.findIndex((child) => child.key === next.props.id) : children.length,
                0,
                marker
            );
        }

        return (
            <div
                className={styles.dock}
                data-dock={dock}
                style={{
                    minHeight: `calc(${panels.length} * var(--panel-header-height) + ${Math.max(0, panels.length - 1)} * var(--panel-gap))`
                }}
            >
                {children}
            </div>
        );
    };

    const floatingPanels = visiblePanels.filter((panel) => panelDock(panel) === null);
    const floats = floatingPanels.map((panel) => renderPanel(panel, null));
    const floatLifted = drag?.moved && floatingPanels.some((panel) => panel.props.id === drag.id);
    const hintAbove = drag && drag.pointer.y - drag.offset.y >= DOCK_HINT_ROOM_PX;

    return (
        <div
            className={styles.panelLayer}
            ref={panelLayer}
            style={dockGeometryStyle(controls.rulers.visible)}
        >
            <DockZones
                activeDock={drag?.moved ? drag.dock : undefined}
                docking={drag?.docking ?? 'both'}
            />
            <div className={`${styles.column} ${styles.leftColumn}`}>
                {docked('top-left')}
                <div className={styles.dockGap} />
                {docked('left')}
                <div className={styles.spacer} />
                {docked('bottom-left')}
            </div>
            <div className={`${styles.column} ${styles.rightColumn}`}>
                {docked('top-right')}
                <div className={styles.dockGap} />
                {docked('right')}
                <div className={styles.spacer} />
                {docked('bottom-right')}
            </div>
            <div className={`${styles.column} ${styles.centerColumn}`}>
                {docked('top')}
                <div className={styles.spacer} />
                <div className={styles.toolbar}>{toolbar}</div>
                {docked('bottom')}
            </div>
            <div className={`${styles.floatingLayer} ${floatLifted ? styles.liftedLayer : ''}`}>
                {floats}
            </div>
            {drag?.moved && drag.dock && (
                <div
                    className={`${styles.dragPreview} ${hintAbove ? styles.dragPreviewAbove : ''}`}
                    style={{
                        left: Math.max(
                            DOCK_HINT_GAP_PX,
                            drag.pointer.x - drag.offset.x - viewport.x
                        ),
                        top:
                            (hintAbove
                                ? drag.pointer.y - drag.offset.y - DOCK_HINT_GAP_PX
                                : drag.pointer.y + DOCK_HINT_ROOM_PX) - viewport.y
                    }}
                    aria-hidden="true"
                >
                    Dock {DOCK_ZONES.find(({ dock }) => dock === drag.dock)?.label.toLowerCase()}
                </div>
            )}
        </div>
    );
};
