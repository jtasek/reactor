import { isScreenLayout, viewLayoutRoot } from 'src/app/screenLayouts';
import { screenOwners } from 'src/app/screenViews';
import { DEVICE_SIZES, deviceOfSize } from 'src/app/services/deviceSizes';
import React, {
    FC,
    MouseEvent,
    ReactNode,
    Ref,
    createContext,
    memo,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import {
    AppWindow,
    Eye,
    EyeOff,
    Frame as FrameIcon,
    Layers,
    ListFilter,
    Monitor,
    Plus,
    SlidersHorizontal,
    Smartphone,
    Tablet,
    X
} from 'lucide-react';
import styles from './styles.css';
import { OpenItems, Dragged, ExplorerItem, acceptsDragged, readDragged } from './ExplorerItem';
import { ExplorerMenu, type ExplorerMenuItem } from './ExplorerMenu';
import { LayerManager } from './LayerManager';
import { SearchBoxContainer } from '../SearchBox';
import { hideAction, lockAction, useItemCommandActions } from '../ItemMenu';
import { Icon } from '../Icon';
import { ObjectTypeSymbol } from '../ObjectTypeSymbol';
import { SourceItem } from './SourceItem';
import { Section } from './Section';
import { REVEAL_ROW, focusOutlineRow } from './outlineKeys';
import { ComponentFocus, type Press } from './ComponentFocus';
import { byDrawingOrder } from 'src/app/drawOrder';
import {
    explorerKeep,
    explorerKey,
    explorerRevealKeys,
    type ExplorerStatusFilter
} from 'src/app/explorerTree';
import { isShapeLocked } from 'src/app/utils';
import { isFrameLocked } from 'src/app/frameState';
import { containerStatesOf } from 'src/app/containerState';
import { useSettled } from 'src/app/shapeState';
import { NewLayerCommand } from 'src/commands';
import {
    useExplorerTree,
    useFrameRows,
    usePageOrder,
    useSelectedFrameId,
    useShapesFrameState
} from 'src/app/frameHooks';
import {
    useActions,
    useAppState,
    useCommandEnabled,
    useComponents,
    useControls,
    useCurrentDocument,
    useDocumentFilter,
    useGroup,
    useIsShapeHovered,
    useShape,
    useShapesIds,
    useScopedCommands,
    useShownLayerId
} from 'src/app/hooks';
import { useSourceSelected, useEditingComponentForShape } from 'src/app/componentHooks';

type ExplorerLayer = { id: string; name: string; locked: boolean };
const ExplorerLayers = createContext<readonly ExplorerLayer[]>([]);

/** "Move to layer" choices for a row's context menu, while the document has layers. */
const useMoveToLayerItems = (shapeIds: string[], disabled: boolean): ExplorerMenuItem[] => {
    const layers = useContext(ExplorerLayers);
    const { moveShapesToLayer } = useActions();

    if (layers.length === 0) {
        return [];
    }

    return [
        { heading: 'Move to layer' },
        ...layers.map((layer) => ({
            id: `layer:${layer.id}`,
            label: layer.name,
            disabled: disabled || layer.locked,
            onRun: () => moveShapesToLayer({ shapeIds, layerId: layer.id })
        })),
        {
            id: 'layer:none',
            label: 'No layer',
            disabled,
            onRun: () => moveShapesToLayer({ shapeIds, layerId: null })
        }
    ];
};

/**
 * The shapes their groups and components lock, read once for the whole
 * outline: each row asking would track every container of the document.
 */
const LockedShapes = createContext<ReadonlySet<string>>(new Set());

/** A shape's row; memoized so a list rendering again does not render every row. */
const ShapeItem = memo<{
    shapeId: string;
    sourceId?: string;
    viewId?: string;
    rowRef?: Ref<HTMLLIElement>;
    position?: number;
    setSize?: number;
}>(function ShapeItem({ shapeId, sourceId, viewId, rowRef, position, setSize }) {
    const shape = useShape(shapeId);
    const inherited = useShapesFrameState([shapeId]);
    const sourceSelected = useSourceSelected(sourceId ?? null);
    const focusedId = useEditingComponentForShape(shapeId);
    const active = useIsShapeHovered(shapeId);
    // Double-clicking an instance edits its component; the variant it shows, if it has one.
    const { documentLocked, editedId, layerLocked, layerHidden } = useAppState((state) => {
        const instance = state.currentDocument.shapes[shapeId];
        const layer = instance?.layerId
            ? state.currentDocument.layers[instance.layerId]
            : undefined;
        let target: string | null = null;

        if (instance?.type === 'instance') {
            const { components } = state.currentDocument;
            const id =
                instance.variantId && components[instance.variantId]
                    ? instance.variantId
                    : instance.componentId;
            target = components[id] && !components[id].library ? id : null;
        }

        return {
            documentLocked: state.currentDocument.locked,
            editedId: target,
            layerLocked: Boolean(layer?.locked),
            layerHidden: layer !== undefined && !layer.visible
        };
    });
    const {
        selectShape,
        unselectShapes,
        toggleShapeSelected,
        toggleShapeLocked,
        toggleShapeVisible,
        selectComponentChild,
        setShapesProperty,
        editComponentSource,
        events
    } = useActions();
    const lockedByContainer = useContext(LockedShapes).has(shapeId);
    const locked =
        shape.locked || documentLocked || inherited.locked || lockedByContainer || layerLocked;
    const commands = useItemCommandActions(
        [shapeId],
        locked || !shape.visible || inherited.hidden || layerHidden
    );
    const layerItems = useMoveToLayerItems([shapeId], locked);

    const handleSelect = ({ shiftKey }: MouseEvent<HTMLButtonElement>) => {
        // A child of the component being edited keeps the view it is being edited in.
        if (viewId || !focusedId) {
            events.setScreenView(viewId ?? null);
        }

        if (shiftKey) {
            toggleShapeSelected(shapeId);

            return;
        }
        const componentId = sourceId ?? focusedId;

        if (componentId) {
            selectComponentChild({ componentId, shapeId });

            return;
        }
        unselectShapes();
        selectShape(shapeId);
    };

    return (
        <ExplorerItem
            kind={shape.type === 'instance' ? 'instance' : 'shape'}
            name={shape.name}
            icon={<ObjectTypeSymbol type={shape.type} />}
            dragged={sourceId ? undefined : { kind: 'shape', id: shapeId }}
            selected={shape.selected && !sourceSelected}
            active={active}
            visible={shape.visible && !inherited.hidden}
            onClick={handleSelect}
            onDoubleClick={editedId ? () => editComponentSource(editedId) : undefined}
            onRename={
                documentLocked || inherited.locked
                    ? undefined
                    : (name) => setShapesProperty({ shapeIds: [shapeId], key: 'name', value: name })
            }
            rowRef={rowRef}
            place={position && setSize ? [position, setSize] : undefined}
            menuActions={[
                {
                    ...hideAction(!shape.visible, () => toggleShapeVisible(shapeId)),
                    disabled: inherited.locked
                },
                {
                    ...lockAction(shape.locked, () => toggleShapeLocked(shapeId)),
                    disabled: inherited.locked
                },
                ...commands(useScopedCommands('shape'))
            ]}
            menuItems={sourceId ? undefined : layerItems}
        />
    );
});

/** A list this long draws only the rows in or near view; shorter lists draw every row. */
const LAZY_ROWS_FROM = 100;
/** How far outside the Explorer a row is already drawn, so scrolling shows no gaps. */
const LAZY_ROW_MARGIN = '600px 0px';

type RowWatcher = { observer: IntersectionObserver; rows: Map<Element, (near: boolean) => void> };
const rowWatchers = new WeakMap<Element, RowWatcher>();

/** Tells `report` as `row` comes near the view of the Explorer it is in, or leaves it. */
function watchRow(row: Element, report: (near: boolean) => void) {
    const page = row.ownerDocument.documentElement;
    let root: Element = page;

    // The panel that scrolls the list, which is not always the Explorer itself.
    for (let parent = row.parentElement; parent && parent !== page; parent = parent.parentElement) {
        const { overflowY } = getComputedStyle(parent);

        if (
            (overflowY === 'auto' || overflowY === 'scroll') &&
            parent.scrollHeight > parent.clientHeight
        ) {
            root = parent;
            break;
        }
    }

    let watcher = rowWatchers.get(root);

    if (!watcher) {
        const rows: RowWatcher['rows'] = new Map();

        watcher = {
            rows,
            observer: new IntersectionObserver(
                (entries) =>
                    entries.forEach((entry) => rows.get(entry.target)?.(entry.isIntersecting)),
                { root: root === page ? null : root, rootMargin: LAZY_ROW_MARGIN }
            )
        };
        rowWatchers.set(root, watcher);
    }

    watcher.rows.set(row, report);
    watcher.observer.observe(row);

    return () => {
        watcher.rows.delete(row);
        watcher.observer.unobserve(row);
    };
}

/**
 * A shape's row in a long list: an empty row of the same height until it comes
 * near the view. A row out of view then reads nothing from the store, so a
 * document of thousands of shapes costs the Explorer only the rows it shows.
 * A drawn row says where it is in the whole list, for a reader that counts rows.
 */
const LazyShapeItem = memo<{
    shapeId: string;
    viewId?: string;
    position: number;
    setSize: number;
}>(function LazyShapeItem(props) {
    const [near, setNear] = useState(false);
    const stop = useRef<() => void>(undefined);
    const currentRow = useRef<HTMLLIElement | null>(null);
    const focusPending = useRef(false);
    const reveal = useCallback(() => {
        focusPending.current = true;
        setNear(true);
    }, []);
    useLayoutEffect(() => {
        if (near && focusPending.current) {
            focusPending.current = false;
            focusOutlineRow(currentRow.current?.querySelector<HTMLElement>('[data-explorer-row]'));
        }
    }, [near]);
    const rowRef = useCallback(
        (row: HTMLLIElement | null) => {
            stop.current?.();
            currentRow.current?.removeEventListener(REVEAL_ROW, reveal);
            currentRow.current = row;
            row?.addEventListener(REVEAL_ROW, reveal);
            stop.current = row
                ? watchRow(row, (isNear) =>
                      // The row holding the keyboard focus stays, so focus is not lost on scroll.
                      setNear(isNear || row.contains(row.ownerDocument.activeElement))
                  )
                : undefined;
        },
        [reveal]
    );

    return near ? (
        <ShapeItem {...props} rowRef={rowRef} />
    ) : (
        <li
            ref={rowRef}
            className={styles.placeholder}
            aria-hidden="true"
            data-shape-row={props.shapeId}
            data-explorer-placeholder=""
        />
    );
});

interface GroupItemProps {
    groupId: string;
    shapesIds: string[];
    /** Read once for the whole list: each row asking would read every group. */
    selected: boolean;
    viewId?: string;
    /** Whether its shapes draw only near the view, as in a long list. */
    lazy: boolean;
}

/**
 * A group's row; memoized, as its list renders again whenever a row opens or the
 * selection changes, and its shapes come sorted in a new list each time.
 */
const GroupItem = memo<GroupItemProps>(
    function GroupItem({ groupId, shapesIds, selected, viewId, lazy }) {
        const group = useGroup(groupId);
        const inherited = useShapesFrameState(group.shapesIds);
        const { documentLocked, layerLocked, layerHidden } = useAppState((state) => {
            const first = state.currentDocument.shapes[group.shapesIds[0]];
            const layer = first?.layerId ? state.currentDocument.layers[first.layerId] : undefined;

            return {
                documentLocked: state.currentDocument.locked,
                layerLocked: Boolean(layer?.locked),
                layerHidden: layer !== undefined && !layer.visible
            };
        });
        const {
            addShapesToGroup,
            unselectShapes,
            toggleGroupSelected,
            toggleGroupLocked,
            toggleGroupVisible,
            updateGroup,
            events
        } = useActions();
        const locked = group.locked || documentLocked || inherited.locked || layerLocked;
        const commands = useItemCommandActions(
            group.shapesIds,
            locked || !group.visible || inherited.hidden || layerHidden
        );
        const layerItems = useMoveToLayerItems(group.shapesIds, locked);

        const handleSelect = ({ shiftKey }: MouseEvent<HTMLButtonElement>) => {
            events.setScreenView(viewId ?? null);

            if (!shiftKey) {
                unselectShapes();
            }
            toggleGroupSelected(groupId);
        };

        return (
            <ExplorerItem
                kind="group"
                name={group.name}
                icon={<ObjectTypeSymbol type="group" />}
                dragged={{ kind: 'group', id: groupId }}
                collapseId={explorerKey('group', groupId)}
                selected={selected}
                visible={group.visible && !inherited.hidden}
                onClick={handleSelect}
                onRename={
                    group.locked || inherited.locked || documentLocked
                        ? undefined
                        : (name) => updateGroup({ id: groupId, name })
                }
                menuActions={[
                    {
                        ...hideAction(!group.visible, () => toggleGroupVisible(groupId)),
                        disabled: inherited.locked
                    },
                    {
                        ...lockAction(group.locked, () => toggleGroupLocked(groupId)),
                        disabled: inherited.locked
                    },
                    ...commands(useScopedCommands('group'))
                ]}
                menuItems={layerItems}
                onDrop={({ kind, id }) => {
                    // Only shapes join a group; a group dropped on a group stays as it is.
                    if (kind === 'shape') {
                        addShapesToGroup({ shapeIds: [id], groupId });
                    }
                }}
            >
                {shapesIds.map((shapeId, index) =>
                    lazy ? (
                        <LazyShapeItem
                            key={shapeId}
                            shapeId={shapeId}
                            viewId={viewId}
                            position={index + 1}
                            setSize={shapesIds.length}
                        />
                    ) : (
                        <ShapeItem key={shapeId} shapeId={shapeId} viewId={viewId} />
                    )
                )}
            </ExplorerItem>
        );
    },
    (before, after) =>
        before.groupId === after.groupId &&
        before.selected === after.selected &&
        before.viewId === after.viewId &&
        before.lazy === after.lazy &&
        before.shapesIds.length === after.shapesIds.length &&
        before.shapesIds.every((id, index) => after.shapesIds[index] === id)
);

interface Contents {
    groups: { groupId: string; shapesIds: string[] }[];
    shapesIds: string[];
}

const ObjectContents: FC<Contents & { viewId?: string }> = ({ groups, shapesIds, viewId }) => {
    const drawOrder = new Map(useShapesIds().map((id, index) => [id, index]));
    // A list without groups never reads which are selected, so selecting leaves it be.
    const selectedGroups = useAppState((state) =>
        groups.length > 0 ? state.currentDocument.selectedGroupsIds : []
    );
    const items = [
        ...groups.map((group) => ({
            kind: 'group' as const,
            id: group.groupId,
            shapesIds: [...group.shapesIds].sort(
                (a, b) => (drawOrder.get(b) ?? -1) - (drawOrder.get(a) ?? -1)
            ),
            rank: Math.max(...group.shapesIds.map((id) => drawOrder.get(id) ?? -1))
        })),
        ...shapesIds.map((id) => ({
            kind: 'shape' as const,
            id,
            rank: drawOrder.get(id) ?? -1
        }))
    ].sort((a, b) => b.rank - a.rank);
    const rows = items.length + groups.reduce((count, group) => count + group.shapesIds.length, 0);
    const lazy = rows >= LAZY_ROWS_FROM && typeof IntersectionObserver !== 'undefined';

    return (
        <>
            {items.map((item, index) =>
                item.kind === 'group' ? (
                    <GroupItem
                        key={item.id}
                        groupId={item.id}
                        shapesIds={item.shapesIds}
                        selected={selectedGroups.includes(item.id)}
                        viewId={viewId}
                        lazy={lazy}
                    />
                ) : lazy ? (
                    <LazyShapeItem
                        key={item.id}
                        shapeId={item.id}
                        viewId={viewId}
                        position={index + 1}
                        setSize={items.length}
                    />
                ) : (
                    <ShapeItem key={item.id} shapeId={item.id} viewId={viewId} />
                )
            )}
        </>
    );
};

const noContents: Contents = { groups: [], shapesIds: [] };
const hasContents = (contents: Contents | undefined) =>
    contents !== undefined && contents.groups.length + contents.shapesIds.length > 0;

const OPEN_KEY = 'reactor:explorer-open:';

/** Which rows someone opened or closed, kept per document on this device. */
function useOpenRows(documentId: string) {
    const read = (id: string): Record<string, boolean> => {
        try {
            const value = JSON.parse(localStorage.getItem(OPEN_KEY + id) ?? '{}');

            return value && typeof value === 'object' ? value : {};
        } catch {
            return {};
        }
    };
    const [rows, setRows] = useState(() => ({ documentId, open: read(documentId) }));
    const current = rows.documentId === documentId ? rows.open : read(documentId);

    if (rows.documentId !== documentId) {
        setRows({ documentId, open: current });
    }

    return useMemo(() => {
        // Several rows may open before the next render: each adds to what the last one left.
        let latest = current;

        return {
            isOpen: (key: string, fallback: boolean) => current[key] ?? fallback,
            setOpen: (entries: Record<string, boolean>) => {
                const changed = Object.entries(entries).some(([key, open]) => latest[key] !== open);

                if (!changed) {
                    return;
                }
                latest = { ...latest, ...entries };
                setRows({ documentId, open: latest });
                try {
                    localStorage.setItem(OPEN_KEY + documentId, JSON.stringify(latest));
                } catch {
                    // The rows still open and close; they just start as they were next time.
                }
            }
        };
    }, [current, documentId]);
}

/** One tab stop for the outline: the row with the focus, or else the selected or first one. */
function placeTabStop(outline: HTMLElement | null) {
    const rows = [...(outline?.querySelectorAll<HTMLElement>('[data-explorer-row]') ?? [])];
    const focused = rows.find((row) => row === window.document.activeElement);
    const target =
        focused ?? rows.find((row) => row.getAttribute('aria-pressed') === 'true') ?? rows[0];

    rows.forEach((row) => (row.tabIndex = row === target ? 0 : -1));
}

/**
 * Opens and scrolls to the rows of what is selected. It reads the selection on its
 * own, so selecting something renders only this and the rows whose state changed,
 * not the whole outline, which reads every shape of the document.
 */
const RevealSelection: FC<{
    openRows: ReturnType<typeof useOpenRows>;
    outline: React.RefObject<HTMLDivElement | null>;
    focused: boolean;
}> = ({ openRows, outline, focused }) => {
    const revealKeys = useAppState((state) =>
        explorerRevealKeys(state.currentDocument, state.events.pointer.screenView?.viewId).join(' ')
    );
    const selection = useAppState(({ currentDocument }) =>
        [
            currentDocument.selectedFrameId ?? '',
            ...currentDocument.selectedGroupsIds,
            ...currentDocument.selectedShapesIds
        ].join(' ')
    );
    const shapeId = useAppState(({ currentDocument }) => currentDocument.selectedShapesIds[0]);

    useEffect(() => {
        // The whole outline opens nothing for selections made while a component is edited.
        if (revealKeys && !focused) {
            openRows.setOpen(Object.fromEntries(revealKeys.split(' ').map((key) => [key, true])));
        }
        // Each new selection reveals its rows; closing one afterwards keeps it closed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [revealKeys, selection, focused]);

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            // A selected row not drawn yet is scrolled to by its place, which draws it.
            const target =
                outline.current?.querySelector('[aria-selected="true"]') ??
                (shapeId
                    ? outline.current?.querySelector(`[data-shape-row="${CSS.escape(shapeId)}"]`)
                    : null);

            target?.scrollIntoView?.({ block: 'nearest' });
        });

        return () => cancelAnimationFrame(frame);
    }, [outline, revealKeys, selection, shapeId]);

    // The selected row may have changed without the outline rendering again.
    useLayoutEffect(() => placeTabStop(outline.current), [outline, selection]);

    return null;
};

const noShapes: ReadonlySet<string> = new Set();

/** What every row of the outline reads from the whole outline. */
const OutlineState: FC<{
    openRows: ReturnType<typeof useOpenRows>;
    lockedShapes: ReadonlySet<string>;
    layers: readonly ExplorerLayer[];
    children: ReactNode;
}> = ({ openRows, lockedShapes, layers, children }) => (
    <OpenItems.Provider value={openRows}>
        <ExplorerLayers.Provider value={layers}>
            <LockedShapes.Provider value={lockedShapes}>{children}</LockedShapes.Provider>
        </ExplorerLayers.Provider>
    </OpenItems.Provider>
);

/**
 * Tells the outline which page view is being edited. A press inside a page can
 * write where it was without changing the view, so the outline, which reads
 * every shape, renders again only when the view itself changes.
 */
const EditedView: FC<{ onChange: (viewId: string | undefined) => void }> = ({ onChange }) => {
    const viewId = useAppState((state) => state.events.pointer.screenView?.viewId);

    useLayoutEffect(() => onChange(viewId), [onChange, viewId]);

    return null;
};

/** Memoized: it has no props, and reads every shape, so a panel around it rendering costs it nothing. */
export const Explorer = memo(function Explorer() {
    const [status, setStatus] = useState<ExplorerStatusFilter>('all');
    const [filterMenu, setFilterMenu] = useState<{ x: number; y: number } | null>(null);
    const [managingLayers, setManagingLayers] = useState(false);
    const [chosenViews, setChosenViews] = useState<Record<string, string>>({});
    const outline = useRef<HTMLDivElement>(null);
    const panel = useRef<HTMLElement>(null);
    const frames = useFrameRows();
    const pageRank = new Map(usePageOrder().map((id, index) => [id, index]));
    const selectedFrameId = useSelectedFrameId();
    const actions = useActions();
    const {
        editFrame,
        showFrame,
        events,
        selectExplorerLayer,
        showOnlyLayer,
        showAllLayers,
        runCommand
    } = actions;
    const tree = useExplorerTree(status);
    const document = useCurrentDocument();
    const components = useComponents() ?? {};
    const filter = useDocumentFilter().trim().toLowerCase();
    const shownLayerId = useShownLayerId();
    const canAddLayer = useCommandEnabled(NewLayerCommand);
    const [editedViewId, setEditedViewId] = useState<string>();
    const lockedShapes = useAppState(
        (state) => containerStatesOf(state.currentDocument)?.locked ?? noShapes
    );
    const explorerLayers = useSettled<readonly ExplorerLayer[]>(
        document.layersIds.map((id) => ({
            id,
            name: document.layers[id]?.name ?? id,
            locked: Boolean(document.layers[id]?.locked)
        }))
    );
    const filterButton = useRef<HTMLButtonElement>(null);
    const openRows = useOpenRows(document.id);
    const { explorer } = useControls();
    const drawOrder = new Map(useShapesIds().map((id, index) => [id, index]));
    const focusedId = useAppState((state) =>
        state.enteredComponentId && state.currentDocument.components[state.enteredComponentId]
            ? state.enteredComponentId
            : null
    );
    const outlineScroll = useRef(0);
    const lastPress = useRef<Press | null>(null);
    const wasFocused = useRef(focusedId);
    // Whether the keyboard focus was in the component's view, to bring it back to the outline.
    const focusInside = useRef(false);

    // The whole outline's scroll, kept while a component is edited and put back after.
    useEffect(() => {
        if (focusedId) {
            return;
        }
        const keep = () => {
            outlineScroll.current = scrollParent(panel.current)?.scrollTop ?? 0;
        };

        keep();
        window.document.addEventListener('scroll', keep, { capture: true, passive: true });

        return () => window.document.removeEventListener('scroll', keep, { capture: true });
    }, [focusedId]);

    useLayoutEffect(() => {
        const scroller = scrollParent(panel.current);

        if (wasFocused.current && !focusedId && scroller) {
            scroller.scrollTop = outlineScroll.current;
        }
        let frame = 0;

        // The row that had the focus is gone; the selected row takes it, after its rows open.
        if (wasFocused.current && !focusedId && focusInside.current) {
            const lost = window.document.activeElement;

            if (!lost || lost === window.document.body) {
                frame = requestAnimationFrame(() =>
                    outline.current
                        ?.querySelector<HTMLElement>('[data-explorer-row][aria-pressed="true"]')
                        ?.focus({ preventScroll: true })
                );
            }
        }
        focusInside.current = false;
        wasFocused.current = focusedId;

        return () => cancelAnimationFrame(frame);
    }, [focusedId]);

    // A component someone just made opens, so its parts show where they went.
    const componentIds = Object.keys(components).join(' ');
    const knownComponents = useRef({ documentId: document.id, ids: componentIds });

    useEffect(() => {
        const known = knownComponents.current;
        const added =
            known.documentId === document.id
                ? componentIds.split(' ').filter((id) => id && !known.ids.split(' ').includes(id))
                : [];

        knownComponents.current = { documentId: document.id, ids: componentIds };
        if (added.length > 0) {
            openRows.setOpen(
                Object.fromEntries(added.map((id) => [explorerKey('component', id), true]))
            );
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [componentIds, document.id]);

    useLayoutEffect(() => placeTabStop(outline.current));

    if (!explorer.visible) {
        return null;
    }

    if (focusedId) {
        const component = components[focusedId];
        const members = component.shapesIds
            .filter((id) => document.shapes[id])
            .sort((a, b) => (drawOrder.get(b) ?? -1) - (drawOrder.get(a) ?? -1));

        return (
            <OutlineState openRows={openRows} lockedShapes={lockedShapes} layers={explorerLayers}>
                <RevealSelection openRows={openRows} outline={outline} focused />
                <section
                    ref={panel}
                    className={styles.explorer}
                    aria-label="Explorer"
                    onFocus={() => (focusInside.current = true)}
                    onBlur={(event) => {
                        const next = event.relatedTarget;

                        if (next && !event.currentTarget.contains(next)) {
                            focusInside.current = false;
                        }
                    }}
                >
                    <ComponentFocus
                        componentId={focusedId}
                        lastPress={lastPress}
                        outlineRef={outline}
                    >
                        {members.map((shapeId) => (
                            <ShapeItem key={shapeId} shapeId={shapeId} sourceId={focusedId} />
                        ))}
                    </ComponentFocus>
                </section>
            </OutlineState>
        );
    }

    const keep = explorerKeep(document, shownLayerId, status);
    const narrowed = filter !== '' || Boolean(keep.shape || keep.frame);
    const frameContents = new Map(tree.frames.map((frame) => [frame.id, frame]));
    const shownFrames = frames.flatMap((frame) => {
        const contents = frameContents.get(frame.id);

        return contents ? [{ ...frame, ...contents }] : [];
    });
    const owners = screenOwners(document.frames);
    const views = frames.filter(
        (frame) => frame.kind === 'view' && frame.screenId && document.frames[frame.screenId]
    );
    const screens = frames
        .filter((frame) => owners.get(frame.id) === frame.id)
        .sort((a, b) => pageRank.get(a.id)! - pageRank.get(b.id)!);
    const shapesOf = ({ kind, id }: Dragged) =>
        kind === 'shape' ? [id] : (document.groups[id]?.shapesIds ?? []);
    // Same as the Parent picker: a group moves whole, positions stay where they are.
    const moveIntoFrame = (dragged: Dragged, parentFrameId: string | null) => {
        const ids = shapesOf(dragged).filter(
            (id) =>
                !isShapeLocked(document, id) &&
                (document.shapes[id]?.parentFrameId ?? null) !== parentFrameId
        );

        if (ids.length > 0) {
            editFrame({ kind: 'reparentShapes', ids, parentFrameId });
        }
    };
    const frameActions = (frame: (typeof frames)[number]) => [
        {
            ...hideAction(!frame.visible, () =>
                editFrame({ kind: 'toggle', id: frame.id, flag: 'visible' })
            ),
            disabled: frame.inheritedLock
        },
        {
            ...lockAction(frame.locked, () =>
                editFrame({ kind: 'toggle', id: frame.id, flag: 'locked' })
            ),
            disabled: frame.inheritedLock
        }
    ];
    const renameFrame = (frame: (typeof frames)[number]) =>
        document.locked || frame.locked || frame.inheritedLock
            ? undefined
            : (name: string) => editFrame({ kind: 'update', id: frame.id, changes: { name } });
    /** Frames drawn inside `rootId`, apart from root screens and other screen layouts. */
    const childFrames = (rootId: string) =>
        shownFrames.filter(
            (child) =>
                owners.get(child.id) !== child.id &&
                child.parentFrameId === rootId &&
                !isScreenLayout(document.frames, child.id)
        );
    const frameItem = (frame: (typeof shownFrames)[number], viewId?: string): React.ReactNode => {
        // A view whose screen is gone shows as a frame, with the artwork it holds.
        const rootId =
            frame.kind === 'view'
                ? (viewLayoutRoot(document, document.frames[frame.id])?.id ?? frame.id)
                : frame.id;

        const nested = childFrames(rootId);
        const contents = frameContents.get(rootId)?.contents ?? noContents;

        return (
            <ExplorerItem
                key={`frame:${frame.id}`}
                kind="frame"
                name={frame.name}
                icon={
                    <Icon
                        icon={{
                            component:
                                frame.kind === 'frame' || !frame.kind ? FrameIcon : AppWindow,
                            size: 16
                        }}
                    />
                }
                selected={selectedFrameId === frame.id}
                visible={frame.shown}
                collapseId={
                    nested.length > 0 || hasContents(contents)
                        ? explorerKey('frame', frame.id)
                        : undefined
                }
                onClick={() => editFrame({ kind: 'select', id: frame.id })}
                onRename={renameFrame(frame)}
                onDrop={
                    frame.locked || frame.inheritedLock
                        ? undefined
                        : (dragged) => moveIntoFrame(dragged, rootId)
                }
                menuActions={frameActions(frame)}
            >
                {nested.map((child) => frameItem(child, viewId))}
                <ObjectContents {...contents} viewId={viewId} />
            </ExplorerItem>
        );
    };

    const screenItem = (screen: (typeof frames)[number]) => {
        const screenViews = views.filter((view) => view.screenId === screen.id);
        const shownView =
            screenViews.find((view) => view.id === selectedFrameId) ??
            screenViews.find((view) => view.id === editedViewId) ??
            screenViews.find((view) => view.id === chosenViews[screen.id]) ??
            screenViews[0];
        const rootId = shownView
            ? (viewLayoutRoot(document, document.frames[shownView.id])?.id ?? screen.id)
            : screen.id;
        const contents = frameContents.get(rootId)?.contents;
        const nested = childFrames(rootId);
        const named = filter !== '' && screen.name.toLowerCase().includes(filter);

        if (
            narrowed &&
            !named &&
            !hasContents(contents) &&
            nested.length === 0 &&
            !(keep.frame?.(screen.id) ?? false)
        ) {
            return null;
        }

        const chooseView = (viewId: string) => {
            setChosenViews({ ...chosenViews, [screen.id]: viewId });
            events.setScreenView(viewId);
            editFrame({ kind: 'select', id: viewId });
        };

        return (
            <ExplorerItem
                key={screen.id}
                kind="screen"
                name={screen.name}
                icon={<Icon icon={{ component: AppWindow, size: 16 }} />}
                selected={selectedFrameId === screen.id}
                visible={screen.shown}
                collapseId={
                    screenViews.length > 0 || nested.length > 0 || hasContents(contents)
                        ? explorerKey('screen', screen.id)
                        : undefined
                }
                defaultOpen={narrowed || screenViews.some((view) => view.id === editedViewId)}
                onClick={() => showFrame(screen.id)}
                onRename={renameFrame(screen)}
                onDrop={
                    screen.locked || screen.inheritedLock
                        ? undefined
                        : (dragged) => moveIntoFrame(dragged, rootId)
                }
                menuActions={frameActions(screen)}
            >
                {screenViews.map((view) => {
                    const kind = deviceOfSize(DEVICE_SIZES, view.size)?.kind;
                    const Device =
                        kind === 'phone'
                            ? Smartphone
                            : kind === 'tablet'
                              ? Tablet
                              : kind === 'desktop'
                                ? Monitor
                                : view.size.width < 600
                                  ? Smartphone
                                  : view.size.width < 1024
                                    ? Tablet
                                    : Monitor;
                    const shown = view.id === shownView?.id;
                    const layout = viewLayoutRoot(document, document.frames[view.id]);

                    return (
                        <ExplorerItem
                            key={view.id}
                            kind="frame"
                            name={document.frames[view.id]?.name ?? view.name}
                            accessibleName={view.name}
                            description={`${view.name} · ${view.size.width} × ${view.size.height}`}
                            collapseId={
                                shown && (nested.length > 0 || hasContents(contents))
                                    ? explorerKey('frame', view.id)
                                    : undefined
                            }
                            icon={<Icon icon={{ component: Device, size: 16 }} />}
                            selected={selectedFrameId === view.id}
                            visible={view.shown}
                            onClick={() => chooseView(view.id)}
                            onRename={renameFrame(view)}
                            onDrop={
                                view.locked ||
                                view.inheritedLock ||
                                !layout ||
                                isFrameLocked(document, layout.id)
                                    ? undefined
                                    : (dragged) => moveIntoFrame(dragged, layout.id)
                            }
                            menuActions={frameActions(view)}
                        >
                            {shown && (
                                <>
                                    {nested.map((child) => frameItem(child, view.id))}
                                    <ObjectContents
                                        {...(contents ?? noContents)}
                                        viewId={view.id}
                                    />
                                </>
                            )}
                        </ExplorerItem>
                    );
                })}
                {screenViews.length === 0 && (
                    <>
                        {nested.map((child) => frameItem(child))}
                        <ObjectContents {...(contents ?? noContents)} />
                    </>
                )}
            </ExplorerItem>
        );
    };

    const screenRows = screens.map(screenItem).filter(Boolean);
    const canvasFrames = shownFrames.filter(
        (frame) =>
            frame.parentFrameId === undefined &&
            !owners.get(frame.id) &&
            !(frame.kind === 'view' && frame.screenId && document.frames[frame.screenId])
    );
    const scene = tree.canvas;
    const hasCanvasRows = canvasFrames.length > 0 || hasContents(scene);
    const sources = Object.values(components).flatMap((component) => {
        const member = (id: string) => component.sourceShapes?.[id] ?? document.shapes[id];
        const members = component.shapesIds.filter((id) => member(id));

        members.sort((a, b) => {
            if (!component.library) {
                return (drawOrder.get(b) ?? -1) - (drawOrder.get(a) ?? -1);
            }
            const first = member(a);
            const second = member(b);

            return first && second ? byDrawingOrder(second, first) : 0;
        });
        const kept = keep.shape ? members.filter(keep.shape) : members;
        const componentNamed = component.name.toLowerCase().includes(filter);
        const matching = kept.filter((id) => member(id)?.name.toLowerCase().includes(filter));

        if ((keep.shape && kept.length === 0) || (filter && !componentNamed && !matching.length)) {
            return [];
        }

        return [{ component, shapesIds: !filter || componentNamed ? kept : matching }];
    });
    // By name, so 2 comes before 10; a variant goes inside its component, when that is listed.
    sources.sort((a, b) =>
        a.component.name.localeCompare(b.component.name, undefined, { numeric: true })
    );

    const listedVariants = new Set(sources.flatMap(({ component }) => component.variantIds ?? []));
    const sourceItem = ({ component, shapesIds }: (typeof sources)[number]): ReactNode => {
        const variants = sources.filter(({ component: { id } }) =>
            component.variantIds?.includes(id)
        );

        return (
            <SourceItem
                key={component.id}
                componentId={component.id}
                shapesIds={shapesIds}
                variants={variants.length}
            >
                {variants.map(sourceItem)}
                {shapesIds.map((shapeId) =>
                    component.library ? (
                        <ExplorerItem
                            key={shapeId}
                            kind={
                                component.sourceShapes?.[shapeId]?.type === 'instance'
                                    ? 'instance'
                                    : 'shape'
                            }
                            name={component.sourceShapes?.[shapeId]?.name ?? shapeId}
                            icon={
                                component.sourceShapes?.[shapeId] && (
                                    <ObjectTypeSymbol type={component.sourceShapes[shapeId].type} />
                                )
                            }
                        />
                    ) : (
                        <ShapeItem key={shapeId} shapeId={shapeId} sourceId={component.id} />
                    )
                )}
            </SourceItem>
        );
    };
    const layers = document.layersIds.map((id) => document.layers[id]).filter(Boolean);
    const clearFilter = () => {
        showAllLayers();
        setStatus('all');
    };
    const filterLabel =
        [
            shownLayerId && document.layers[shownLayerId]
                ? `Layer: ${document.layers[shownLayerId].name}`
                : null,
            status === 'hiddenOrLocked' ? 'Hidden and locked' : null
        ]
            .filter(Boolean)
            .join(' · ') || null;
    const filterItems: ExplorerMenuItem[] = [
        { heading: 'Show' },
        {
            id: 'status:all',
            label: 'Everything',
            icon: { component: Eye, size: 16 },
            checked: status === 'all',
            onRun: () => setStatus('all')
        },
        {
            id: 'status:flagged',
            label: 'Hidden and locked only',
            icon: { component: EyeOff, size: 16 },
            checked: status === 'hiddenOrLocked',
            onRun: () => setStatus('hiddenOrLocked')
        },
        ...(layers.length > 0
            ? [
                  'separator' as const,
                  { heading: 'Layer' },
                  ...layers.map((layer) => ({
                      id: `layer:${layer.id}`,
                      label: layer.name,
                      icon: { component: Layers, size: 16 },
                      checked: shownLayerId === layer.id,
                      // Shown alone, the layer also takes what is drawn; choosing it again shows all.
                      onRun: () => showOnlyLayer(layer.id)
                  }))
              ]
            : []),
        'separator',
        {
            id: 'new-layer',
            label: 'New layer',
            icon: { component: Plus, size: 16 },
            disabled: !canAddLayer,
            onRun: () => runCommand(NewLayerCommand)
        },
        {
            id: 'manage-layers',
            label: 'Manage layers…',
            icon: { component: SlidersHorizontal, size: 16 },
            onRun: () => setManagingLayers(true)
        }
    ];
    const empty = screenRows.length === 0 && !hasCanvasRows && sources.length === 0;

    return (
        <OutlineState openRows={openRows} lockedShapes={lockedShapes} layers={explorerLayers}>
            <RevealSelection openRows={openRows} outline={outline} focused={false} />
            <EditedView onChange={setEditedViewId} />
            <section
                ref={panel}
                className={styles.explorer}
                aria-label="Explorer"
                onPointerDownCapture={(event) => {
                    lastPress.current = {
                        x: event.clientX,
                        y: event.clientY,
                        time: performance.now()
                    };
                }}
            >
                <div className={styles.header}>
                    <SearchBoxContainer label="Search" />
                    <button
                        ref={filterButton}
                        type="button"
                        className={styles.filterButton}
                        aria-label="Filter"
                        title="Filter"
                        aria-haspopup="menu"
                        aria-expanded={filterMenu !== null}
                        data-active={filterLabel !== null}
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect();

                            setFilterMenu(filterMenu ? null : { x: box.left, y: box.bottom + 4 });
                        }}
                    >
                        <Icon icon={{ component: ListFilter, size: 16 }} />
                    </button>
                </div>
                {filterLabel && (
                    <div className={styles.filterPill}>
                        <span
                            title={
                                shownLayerId
                                    ? 'Only this layer shows, and new shapes go onto it'
                                    : undefined
                            }
                        >
                            {filterLabel}
                        </span>
                        <button
                            type="button"
                            aria-label="Clear filter"
                            title="Clear filter"
                            onClick={clearFilter}
                        >
                            <Icon icon={{ component: X, size: 12 }} />
                        </button>
                    </div>
                )}
                {filterMenu && (
                    <ExplorerMenu
                        label="Filter"
                        position={filterMenu}
                        items={filterItems}
                        anchor={filterButton.current}
                        onClose={() => setFilterMenu(null)}
                    />
                )}
                {managingLayers && <LayerManager onClose={() => setManagingLayers(false)} />}
                <div ref={outline} className={styles.outline} data-explorer-outline>
                    {empty && (
                        <p className={styles.empty}>
                            {narrowed ? 'No matches' : 'Draw a shape or add a page to start.'}
                        </p>
                    )}
                    {screenRows.length > 0 && <Section title="Pages">{screenRows}</Section>}
                    {hasCanvasRows && (
                        <Section title="Canvas" onDrop={(dragged) => moveIntoFrame(dragged, null)}>
                            {canvasFrames.map((frame) => frameItem(frame))}
                            <ObjectContents {...scene} />
                        </Section>
                    )}
                    {sources.length > 0 && (
                        <Section title="Components">
                            {sources
                                .filter(({ component }) => !listedVariants.has(component.id))
                                .map(sourceItem)}
                        </Section>
                    )}
                    {/* Pressing the space under the outline selects the canvas. */}
                    <div
                        className={styles.rest}
                        aria-hidden="true"
                        onClick={() => selectExplorerLayer(null)}
                        onDragOver={(event) => {
                            if (acceptsDragged(event)) {
                                event.preventDefault();
                            }
                        }}
                        onDrop={(event) => {
                            const dropped = readDragged(event);

                            if (dropped) {
                                event.preventDefault();
                                moveIntoFrame(dropped, null);
                            }
                        }}
                    />
                </div>
            </section>
        </OutlineState>
    );
});

/** The element that scrolls the Explorer: the panel itself, or one holding it. */
function scrollParent(element: HTMLElement | null) {
    for (let current = element; current; current = current.parentElement) {
        const { overflowY } = getComputedStyle(current);

        if (
            (overflowY === 'auto' || overflowY === 'scroll') &&
            current.scrollHeight > current.clientHeight
        ) {
            return current;
        }
    }

    return null;
}
