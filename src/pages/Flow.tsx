import { Play, Plus } from 'lucide-react';
import { snapshot as json } from 'src/store';
import { Icon } from 'src/ui/components/Icon';
import { ApplicationBar } from 'src/ui/components/ApplicationBar';
import { APPLICATION_BAR_STYLE } from 'src/ui/components/PanelLayout/geometry';
import { PageBar, PageBarHistory, pageBarStyles } from 'src/ui/components/PageBar';
import { registerEditor } from './registerEditor';
import React, {
    Suspense,
    lazy,
    useEffect,
    useLayoutEffect,
    useMemo,
    useReducer,
    useRef,
    useState
} from 'react';
import { useAiAvailable } from 'src/app/aiHooks';
import type { FlowPreview } from 'src/ui/components/EditWithWords/FlowBar';
import {
    useActions,
    useAppState,
    useDocumentHistory,
    useEffects,
    useReaction,
    useVariableContext
} from 'src/app/hooks';
import {
    destinationOf,
    flowMachine,
    sentence,
    type FlowRef,
    type Transition,
    type IdleControl
} from 'src/app/flowMachine';
import {
    layoutFlow,
    offsetLayout,
    controlPorts,
    routeLinks,
    pictureScale,
    type FlowLayout,
    type FlowLink
} from 'src/app/flowLayout';
import { isOutdated, isReadOnly } from 'src/app/documentAccess';
import { withNextPage } from 'src/app/prototypeState';
import { effectiveActivation } from 'src/app/screenInteractions';
import type { Document, InteractionSettings, Point } from 'src/app/types';
import {
    drawingDocument,
    drawScreen,
    type ScreenDrawing
} from 'src/ui/components/DocumentList/DocumentThumbnail';
import { useMediaQuery } from 'src/ui/useMediaQuery';
import { ExplorerMenu, type ExplorerMenuItem } from 'src/ui/components/Explorer/ExplorerMenu';
import { FlowBoard, type FlowSelection } from './flow/FlowBoard';
import { FlowCheck } from './flow/FlowCheck';
import { FlowInspector } from './flow/FlowInspector';
import { FlowScreenPanel } from './flow/FlowScreenPanel';
import { FlowList } from './flow/FlowList';
import { readFlowPositions } from './flow/flowPositions';
import styles from './Flow.css';
import { Viewer } from './Viewer';

registerEditor();

const FlowBar = lazy(() =>
    import(/* webpackChunkName: "ai" */ 'src/ui/components/EditWithWords/FlowBar').then(
        (module) => ({ default: module.FlowBar })
    )
);

/** How long edits pause before the pictures are drawn again. */
const REDRAW_AFTER_MS = 150;
const DRAWN_FROM = ['shapes', 'frames', 'components', 'variables', 'dimensions'] as const;

type Menu = { kind: 'screen'; screenId: string; at: Point } | { kind: 'board'; at: Point };

/** Below this the map gives way to a list. */
const NARROW = '(max-width: 699px)';

/** A row on a card, to give focus back to. */
type Place = { key: string; screenId: string };

/** Returns focus to the connector, or its screen when the interaction was removed. */
function focusPlace(root: HTMLElement | null, place: Place) {
    (
        root?.querySelector<HTMLElement>(`[data-flow-control="${CSS.escape(place.key)}"]`) ??
        root?.querySelector<HTMLElement>(
            `[data-flow-screen="${CSS.escape(place.screenId)}"] [data-flow-stop]`
        )
    )?.focus({ preventScroll: true });
}

function focusScreen(root: HTMLElement | null, screenId?: string) {
    const screen = screenId
        ? root?.querySelector<HTMLElement>(
              `[data-flow-screen="${CSS.escape(screenId)}"] [data-flow-stop]`
          )
        : undefined;
    (
        screen ??
        root?.querySelector<HTMLElement>('[aria-label="Add interaction"]:not(:disabled)') ??
        root?.querySelector<HTMLElement>('[aria-current="page"]')
    )?.focus({ preventScroll: true });
}

export function FlowPage() {
    const documentId = useAppState((state) => state.currentDocumentId);
    const outdated = useAppState((state) => isOutdated(state, state.currentDocumentId));

    if (outdated) {
        return <Viewer checking={false} />;
    }

    return <FlowWorkspace key={documentId} />;
}

/**
 * A number that changes when the document does: at once for all of it, or, given `parts`,
 * once edits to those have paused.
 */
function useRevision(documentId: string, parts?: readonly (keyof Document)[]) {
    const reaction = useReaction();
    const [revision, next] = useReducer((count: number) => count + 1, 0);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const schedule = () => {
            clearTimeout(timer);
            timer = setTimeout(next, REDRAW_AFTER_MS);
        };
        const stops = parts
            ? parts.map((key) =>
                  reaction((state) => state.documents[documentId]?.[key], schedule, {
                      nested: true
                  })
              )
            : [reaction((state) => state.documents[documentId], next, { nested: true })];

        return () => {
            clearTimeout(timer);
            stops.forEach((stop) => stop());
        };
    }, [reaction, documentId, parts]);

    return revision;
}

function FlowWorkspace() {
    const workspace = useRef<HTMLElement>(null);
    const [selection, setSelection] = useState<FlowSelection>();
    const [menu, setMenu] = useState<Menu>();
    const narrow = useMediaQuery(NARROW);
    const [choosing, setChoosing] = useState(false);
    // Set by the map: brings a Screen's card into view.
    const reveal = useRef<((screenId: string) => void) | undefined>(undefined);
    const { editFrame, editInteractions } = useActions();
    const effects = useEffects();
    const document = useAppState((state) => state.currentDocument);
    // Read once per edit, not once per render: a drag renders every frame.
    const edited = useRevision(document.id);
    // A proposal from the AI bar, drawn on the board until it is accepted or discarded.
    const [preview, setPreview] = useState<FlowPreview>();
    const machine = useMemo(
        () => flowMachine(preview?.document ?? document),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `edited` stands for the document.
        [edited, document.id, preview]
    );
    const aiAvailable = useAiAvailable();
    const editable = useAppState((state) => !isReadOnly(state) && !state.currentDocument.locked);
    const simulation = useVariableContext(document.id);
    const disabled = useAppState(
        (state) =>
            isReadOnly(state) ||
            state.currentDocument.locked ||
            state.events.pointer.gesture.kind !== 'idle'
    );
    const history = useDocumentHistory(document.id);
    const canUndo = !disabled && history.canUndo;
    const canRedo = !disabled && history.canRedo;

    // Device-local arrangement, apart from the shared document and canvas positions.
    const storageKey = `reactor:flow:${document.id}`;
    const [offsets, setOffsets] = useState<Record<string, Point>>(() => {
        try {
            return readFlowPositions(effects.loadState(storageKey));
        } catch {
            return {};
        }
    });
    const [saveFailed, setSaveFailed] = useState(false);
    const dragStart = useRef<Point | undefined>(undefined);
    const [moving, setMoving] = useState<{ id: string; previous: ReadonlyMap<string, FlowLink> }>();
    const keep = (next: Record<string, Point>) => {
        setOffsets(next);
        try {
            effects.saveState(storageKey, next);
            setSaveFailed(false);
        } catch {
            setSaveFailed(true);
        }
    };
    const move = (id: string, by: Point, done: boolean) => {
        const origin = (dragStart.current ??= offsets[id] ?? { x: 0, y: 0 });
        const next = { ...offsets, [id]: { x: origin.x + by.x, y: origin.y + by.y } };
        if (done) {
            dragStart.current = undefined;
            setMoving(undefined);
            keep(next);

            return;
        }
        if (moving?.id !== id) {
            setMoving({ id, previous: new Map(links.map((link) => [link.key, link])) });
        }
        setOffsets(next);
    };

    // The last automatic layout, so a new link moves only the Screens it has to.
    const base = useRef<FlowLayout | undefined>(undefined);
    const shape = JSON.stringify(
        machine.states.map((state) => [
            state.id,
            state.reachable,
            state.transitions.map((transition) =>
                transition.inactive ? '' : (destinationOf(transition.effect) ?? '')
            )
        ])
    );
    // Counts each Tidy up, which starts the layout over.
    const [tidied, tidy] = useReducer((count: number) => count + 1, 0);
    const laidOut = useMemo(
        () => (base.current = layoutFlow(machine, base.current)),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `shape` is the machine's outline.
        [shape, machine.initial, tidied]
    );
    // A Screen someone moved stays where they put it, whatever the layout under it does.
    const under = useRef(laidOut);
    useLayoutEffect(() => {
        const before = new Map(under.current.cards.map((card) => [card.id, card]));
        under.current = laidOut;
        let next: Record<string, Point> | undefined;
        for (const card of laidOut.cards) {
            const was = before.get(card.id);
            const offset = offsets[card.id];
            if (was && offset && (was.x !== card.x || was.y !== card.y)) {
                next = {
                    ...(next ?? offsets),
                    [card.id]: { x: offset.x + was.x - card.x, y: offset.y + was.y - card.y }
                };
            }
        }
        if (next) {
            keep(next);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the layout changes.
    }, [laidOut]);
    // Tidy up has something to do: a Screen was moved, or the layout kept gaps to stay still.
    const canTidy = useMemo(() => {
        const fresh = new Map(layoutFlow(machine).cards.map((card) => [card.id, card]));

        return (
            Object.keys(offsets).some((id) => fresh.has(id)) ||
            laidOut.cards.some((card) => {
                const clean = fresh.get(card.id);

                return clean?.x !== card.x || clean.y !== card.y;
            })
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `laidOut` follows the machine.
    }, [laidOut, offsets]);
    const layout = useMemo(() => offsetLayout(laidOut, offsets), [laidOut, offsets]);

    const revision = useRevision(document.id, DRAWN_FROM);
    const pictures = useMemo(() => {
        if (narrow) {
            // The list shows no pictures.
            return { document, drawings: new Map<string, ScreenDrawing>() };
        }
        // Untracked: drawing reads every shape, and tracked reads cost several times more.
        const plain = json(document);
        const drawn = drawingDocument(plain, simulation);
        const drawings = new Map<string, ScreenDrawing>();
        for (const state of machine.states) {
            const drawing = drawScreen(plain, drawn, state.id, simulation);
            if (drawing) {
                drawings.set(state.id, drawing);
            }
        }

        return { document: drawn, drawings };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- drawn again when edits settle.
    }, [revision, document.id, simulation, narrow]);

    const anchors = useMemo(() => {
        const result = new Map<string, Point>();
        const states = new Map(machine.states.map((state) => [state.id, state]));
        for (const card of layout.cards) {
            const drawing = pictures.drawings.get(card.id);
            const screen = states.get(card.id);
            if (!drawing || !screen) {
                continue;
            }
            const scale = pictureScale(drawing);
            for (const transition of screen.transitions) {
                const box = drawing.boxes[transition.instanceId];
                if (box) {
                    result.set(transition.key, {
                        x: card.x + (box.topLeft.x + box.width / 2 - drawing.x) * scale,
                        y: card.y + (box.topLeft.y + box.height / 2 - drawing.y) * scale
                    });
                }
            }
        }

        return result;
    }, [layout, pictures, machine]);
    const ports = useMemo(() => controlPorts(machine, layout, anchors), [machine, layout, anchors]);
    const links = useMemo(
        () =>
            routeLinks(
                machine,
                layout,
                anchors,
                ports,
                moving && { moving: moving.id, previous: moving.previous }
            ),
        [machine, layout, anchors, ports, moving]
    );

    useEffect(() => {
        // The designer's shortcuts run only on the canvas page.
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const key = event.key.toLowerCase();
            if (
                !(event.metaKey || event.ctrlKey) ||
                event.altKey ||
                (key !== 'z' && key !== 'y') ||
                target?.closest('input, textarea, select, [contenteditable="true"]')
            ) {
                return;
            }
            event.preventDefault();
            const redo = key === 'y' || event.shiftKey;
            if (redo && canRedo) {
                effects.collaboration.redo(document.id);
            } else if (!redo && canUndo) {
                effects.collaboration.undo(document.id);
            }
        };
        // Capturing, so undo also works while a task in the Inspector is open.
        window.addEventListener('keydown', onKeyDown, true);

        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [canUndo, canRedo, effects, document.id]);

    const selected = selection !== undefined || choosing;
    useEffect(() => {
        if (!selected) {
            return;
        }
        // Menus and popovers keep their Escape to themselves, so one that gets here deselects.
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
                setChoosing(false);
                setSelection(undefined);
                if (selection?.kind === 'link') {
                    const source = machine.states.find((item) =>
                        item.transitions.some((link) => link.key === selection.key)
                    );
                    if (source) {
                        focusPlace(workspace.current, { key: selection.key, screenId: source.id });
                    }
                } else {
                    focusScreen(
                        workspace.current,
                        selection?.kind === 'screen' ? selection.id : undefined
                    );
                }
            }
        };
        window.addEventListener('keydown', onKeyDown);

        return () => window.removeEventListener('keydown', onKeyDown);
    }, [selected, selection, machine]);

    // Idle controls are never shared ones: those gain an action only at their source.
    const controls: Array<
        (Transition | (IdleControl & { effect?: undefined })) & {
            screenId: string;
            shared: boolean;
        }
    > = machine.states.flatMap((state) => [
        ...state.transitions.map((control) => ({ ...control, screenId: state.id })),
        ...state.idle.map((control) => ({ ...control, screenId: state.id, shared: false }))
    ]);
    const control = (key: string) => controls.find((item) => item.key === key);
    // Where focus goes back to when a menu closes: its row, or, once the row is gone, its card.
    const returnTo = useRef<Place | undefined>(undefined);
    const focusRow = (place: Place) => focusPlace(workspace.current, place);
    useEffect(() => {
        const place = returnTo.current;
        returnTo.current = undefined;
        const active = window.document.activeElement;
        if (place && (!active || active === window.document.body)) {
            focusPlace(workspace.current, place);
        }
    }, [machine]);
    const changeInteraction = (instanceId: string, settings: InteractionSettings) => {
        if (disabled || preview) {
            return;
        }
        editInteractions({ target: 'instance', id: instanceId, settings });
    };
    // ⌫ removes an interaction; focus returns to its screen once the connector is gone.
    const remove = (key: string) => {
        const link = control(key);
        if (!link || disabled || preview || !link.editable || link.shared) {
            return;
        }
        returnTo.current = { key, screenId: link.screenId };
        changeInteraction(link.instanceId, { activate: null });
    };
    // Selects what a remark is about, brings it into view and puts the keyboard on it.
    const show = (ref: FlowRef) => {
        setSelection(
            ref.key ? { kind: 'link', key: ref.key } : { kind: 'screen', id: ref.screenId }
        );
        reveal.current?.(ref.screenId);
        const screen = workspace.current?.querySelector<HTMLElement>(
            `[data-flow-screen="${CSS.escape(ref.screenId)}"]`
        );
        (
            (ref.key
                ? screen?.querySelector<HTMLElement>(`[data-flow-control="${CSS.escape(ref.key)}"]`)
                : undefined) ?? screen?.querySelector<HTMLElement>('[data-flow-stop]')
        )?.focus({ preventScroll: !narrow });
    };
    // What changed, said aloud: a link added, changed or removed, by anyone.
    const [announcement, setAnnouncement] = useState('');
    const said = useRef<Map<string, string> | undefined>(undefined);
    useEffect(() => {
        const now = new Map(
            machine.states.flatMap((state) =>
                state.transitions.map((link) => [link.key, sentence(link)] as const)
            )
        );
        const before = said.current;
        said.current = now;
        if (!before) {
            return;
        }
        const lines: string[] = [];
        for (const [key, text] of now) {
            if (before.get(key) !== text) {
                lines.push(`${before.has(key) ? 'Link changed' : 'Link added'}: ${text}`);
            }
        }
        for (const [key, text] of before) {
            if (!now.has(key)) {
                lines.push(`Link removed: ${text}`);
            }
        }
        if (lines.length > 0) {
            // A renamed Screen changes many sentences at once; a few say enough.
            setAnnouncement(lines.slice(0, 3).join('. '));
        }
    }, [machine]);
    // Screens as the map lays them out: by column, then down each column.
    const order = useMemo(
        () => [...laidOut.cards].sort((a, b) => a.x - b.x || a.y - b.y).map((card) => card.id),
        [laidOut]
    );
    const tidyUp = () => {
        base.current = undefined;
        keep({});
        tidy();
    };
    // Play opens on the start screen, or on the Screen that is selected.
    const playFrom = selection?.kind === 'screen' ? selection.id : undefined;
    const linkCount = machine.states.reduce((sum, state) => sum + state.transitions.length, 0);
    const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;
    const menuScreen = machine.states.find(
        (state) => menu && 'screenId' in menu && state.id === menu.screenId
    );
    const selectedControl = selection?.kind === 'link' ? control(selection.key) : undefined;
    const selectedScreen = machine.states.find(
        (item) => selection?.kind === 'screen' && item.id === selection.id
    );
    const inspect = (key: string) => {
        returnTo.current = undefined;
        setChoosing(false);
        setSelection({ kind: 'link', key });
        setMenu(undefined);
    };
    const choose = (screenId?: string) => {
        setSelection(screenId ? { kind: 'screen', id: screenId } : undefined);
        setChoosing(true);
    };
    const closeInspector = () => {
        const place = selectedControl
            ? { key: selectedControl.key, screenId: selectedControl.screenId }
            : undefined;
        setChoosing(false);
        setSelection(undefined);
        if (place) {
            focusRow(place);

            return;
        }
        focusScreen(workspace.current, selectedScreen?.id);
    };
    const screenItems = (): ExplorerMenuItem[] =>
        menuScreen
            ? [
                  {
                      id: 'start',
                      label: 'Start here',
                      checked: machine.initial === menuScreen.id,
                      disabled:
                          disabled ||
                          Boolean(preview) ||
                          !menuScreen.available ||
                          machine.initial === menuScreen.id,
                      onRun: () => editFrame({ kind: 'start', id: menuScreen.id })
                  },
                  {
                      id: 'play',
                      label: 'Play from here',
                      disabled: !menuScreen.available,
                      onRun: () =>
                          effects.navigate(`/prototype?screen=${encodeURIComponent(menuScreen.id)}`)
                  },
                  // The board's right-click menu has it too; this one the keyboard reaches.
                  ...(canTidy && !narrow
                      ? ['separator' as const, { id: 'tidy', label: 'Tidy up', onRun: tidyUp }]
                      : [])
              ]
            : [];

    return (
        <main ref={workspace} className={styles.flow} style={APPLICATION_BAR_STYLE}>
            <ApplicationBar page="flow" />
            <PageBar
                className={styles.toolbar}
                back={{ href: '/', label: 'Canvas' }}
                name={document.name}
                title="Flow"
                detail={
                    machine.states.length > 0
                        ? `${count(machine.states.length, 'page')} · ${count(linkCount, 'link')}`
                        : undefined
                }
                glass
            >
                <button
                    className={pageBarStyles.action}
                    aria-label="Add interaction"
                    disabled={disabled || Boolean(preview)}
                    onClick={() => choose()}
                >
                    <Icon icon={{ component: Plus, size: 18 }} />
                    <span className={styles.addLabel}>Add interaction</span>
                </button>
                <PageBarHistory
                    canUndo={canUndo}
                    canRedo={canRedo}
                    onUndo={() => effects.collaboration.undo(document.id)}
                    onRedo={() => effects.collaboration.redo(document.id)}
                />
                {machine.states.length > 0 && (
                    <FlowCheck
                        machine={machine}
                        disabled={disabled || Boolean(preview)}
                        onStart={(id) => editFrame({ kind: 'start', id })}
                        onShow={show}
                        onFix={(ref) => {
                            show(ref);
                            if (ref.key) {
                                inspect(ref.key);
                            } else {
                                choose(ref.screenId);
                            }
                        }}
                    />
                )}
                <a
                    className={pageBarStyles.primary}
                    aria-label="Play prototype"
                    href={`/prototype${playFrom ? `?screen=${encodeURIComponent(playFrom)}` : ''}`}
                >
                    <Icon icon={{ component: Play, size: 16 }} />
                    <span>Play</span>
                </a>
            </PageBar>
            <p role="status" aria-live="polite" className={styles.hidden} data-flow-announce="">
                {announcement}
            </p>
            {saveFailed && (
                <p role="status" className={styles.notice}>
                    Arrangement could not be saved on this device.
                </p>
            )}
            <div
                className={styles.workspace}
                data-inspecting={Boolean(selectedControl || selectedScreen || choosing)}
            >
                <div className={styles.map}>
                    {machine.states.length === 0 ? (
                        <p className={styles.empty}>
                            Create a page on the canvas to begin connecting your application.
                        </p>
                    ) : narrow ? (
                        <FlowList
                            proposed={preview?.changed}
                            machine={machine}
                            order={order}
                            selection={selection}
                            canEdit={!disabled && !preview}
                            onSelect={(next) => {
                                setChoosing(false);
                                setSelection(next);
                            }}
                            onRemove={remove}
                            onInspect={inspect}
                            onScreenMenu={(screenId, at) => {
                                setSelection({ kind: 'screen', id: screenId });
                                setMenu({ kind: 'screen', screenId, at });
                            }}
                        />
                    ) : (
                        <FlowBoard
                            handle={reveal}
                            onRemove={remove}
                            machine={machine}
                            layout={layout}
                            links={links}
                            ports={ports}
                            document={pictures.document}
                            drawings={pictures.drawings}
                            selection={selection}
                            proposed={preview?.changed}
                            canArrange
                            canConnect={!disabled && !preview}
                            canTidy={canTidy}
                            onConnect={(instanceId, screenId) => {
                                if (disabled || preview) {
                                    return;
                                }
                                const instance = document.shapes[instanceId];
                                const component =
                                    instance?.type === 'instance'
                                        ? document.components[instance.componentId]
                                        : undefined;
                                const action =
                                    instance?.type === 'instance' && component
                                        ? effectiveActivation(component, instance)
                                        : null;
                                changeInteraction(instanceId, {
                                    activate:
                                        action?.type === 'recordField'
                                            ? withNextPage(json(action), screenId)
                                            : { type: 'navigate', screenId }
                                });
                                const linked = controls.find(
                                    (item) => item.instanceId === instanceId
                                );
                                if (linked) {
                                    setSelection({ kind: 'link', key: linked.key });
                                }
                            }}
                            onBoardMenu={(at) => setMenu({ kind: 'board', at })}
                            onSelect={(next) => {
                                setChoosing(false);
                                setSelection(next);
                            }}
                            onMove={move}
                            onInspect={inspect}
                            onScreenMenu={(screenId, at) => {
                                setSelection({ kind: 'screen', id: screenId });
                                setMenu({ kind: 'screen', screenId, at });
                            }}
                        />
                    )}
                </div>
                {selectedControl && !choosing ? (
                    <FlowInspector
                        key={selectedControl.key}
                        instanceId={selectedControl.instanceId}
                        name={selectedControl.control}
                        screenName={
                            machine.states.find((screen) => screen.id === selectedControl.screenId)
                                ?.name ?? 'Page'
                        }
                        shared={selectedControl.shared}
                        readOnly={Boolean(preview)}
                        note={
                            selectedControl.effect !== undefined
                                ? [
                                      selectedControl.broken,
                                      selectedControl.inactive === 'hidden'
                                          ? 'Hidden in Prototype.'
                                          : selectedControl.inactive === 'unusedVariant'
                                            ? 'In an unused component variant.'
                                            : undefined
                                  ]
                                      .filter(Boolean)
                                      .join(' ')
                                : undefined
                        }
                        onClose={closeInspector}
                    />
                ) : (
                    (selectedScreen || choosing) && (
                        <FlowScreenPanel
                            key={`${selectedScreen?.id ?? 'all'}:${choosing}`}
                            machine={machine}
                            screen={selectedScreen}
                            choosing={choosing}
                            disabled={disabled || Boolean(preview)}
                            onInspect={inspect}
                            onStart={(id) => editFrame({ kind: 'start', id })}
                            onClose={closeInspector}
                        />
                    )
                )}
            </div>
            {aiAvailable && editable && machine.states.length > 0 && (
                <Suspense fallback={null}>
                    <FlowBar documentId={document.id} onPreview={setPreview} />
                </Suspense>
            )}
            {menu?.kind === 'board' && (
                <ExplorerMenu
                    label="Board"
                    position={menu.at}
                    items={[
                        {
                            id: 'tidy',
                            label: 'Tidy up',
                            onRun: tidyUp
                        }
                    ]}
                    onClose={() => setMenu(undefined)}
                />
            )}
            {menu?.kind === 'screen' && menuScreen && (
                <ExplorerMenu
                    label={`Page ${menuScreen.name}`}
                    position={menu.at}
                    sheet={narrow}
                    items={screenItems()}
                    onClose={() => setMenu(undefined)}
                />
            )}
        </main>
    );
}
