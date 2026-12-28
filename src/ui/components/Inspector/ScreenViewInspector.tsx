import React, { useLayoutEffect, useRef, useState } from 'react';
import {
    CopyPlus,
    Ellipsis,
    HelpCircle,
    PanelsTopLeft,
    Plus,
    Settings2,
    Trash2
} from 'lucide-react';
import { useActions, useAppState } from 'src/app/hooks';
import { isReadOnly } from 'src/app/documentAccess';
import { frameParents, isFrameLocked } from 'src/app/frameState';
import {
    MISSING_SCREEN_LAYOUT,
    screenLayouts,
    screenLayoutRules,
    screenLayoutRoot,
    viewLayoutId
} from 'src/app/screenLayouts';
import { screenViewName } from 'src/app/screenViews';
import { MIN_FRAME_SIZE } from 'src/app/services/documentStorage';
import { Button, Field as FormField, Select } from '../Controls';
import controlStyles from '../Controls/styles.css';
import { Dialog } from '../Dialog';
import { ExplorerMenu } from '../Explorer/ExplorerMenu';
import { Icon } from '../Icon';
import { InspectorTable } from './PropertyGroup';
import { ModeFields } from './ModeFields';
import { ResponsiveLayouts } from './ResponsiveLayouts';
import styles from './styles.css';

type Task = 'settings' | 'create' | 'add' | 'usage' | 'remove' | 'help';

/** A committed field keeps unfinished typing local and lets Escape discard it. */
function ViewInput({
    label,
    value,
    disabled,
    minimum,
    name,
    className,
    onCommit
}: {
    label: string;
    value: string | number;
    disabled: boolean;
    minimum?: number;
    name?: boolean;
    className?: string;
    onCommit: (value: string) => void;
}) {
    const [edit, setEdit] = useState<string | null>(null);
    const cancelled = useRef(false);
    useLayoutEffect(() => setEdit(null), [value]);
    const input = (
        <input
            className={name ? styles.viewName : className}
            aria-label={label}
            type={typeof value === 'number' ? 'number' : 'text'}
            step={typeof value === 'number' ? 'any' : undefined}
            min={minimum}
            disabled={disabled}
            value={edit ?? value}
            onChange={(event) => setEdit(event.target.value)}
            onFocus={(event) => {
                cancelled.current = false;
                event.currentTarget.select();
            }}
            onBlur={() => {
                const draft = edit?.trim();
                if (
                    cancelled.current ||
                    !draft ||
                    (typeof value === 'number' &&
                        (!Number.isFinite(Number(draft)) ||
                            (minimum !== undefined && Number(draft) < minimum)))
                ) {
                    setEdit(null);

                    return;
                }
                if (draft !== String(value)) {
                    onCommit(draft);
                }
                setEdit(null);
            }}
            onKeyDownCapture={(event) => {
                if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    cancelled.current = true;
                    setEdit(null);
                    event.currentTarget.blur();

                    return;
                }
                if (event.key === 'Enter') {
                    event.preventDefault();
                    event.currentTarget.blur();
                }
            }}
        />
    );

    if (name) {
        return input;
    }

    return (
        <label>
            {label.replace('Shown ', '')}
            {input}
        </label>
    );
}

export function ScreenViewInspector({ id }: { id: string }) {
    const data = useAppState((state) => {
        const document = state.currentDocument;
        const view = document.frames[id];
        const page = document.frames[view?.screenId ?? ''];
        const parents = frameParents(document.frames);
        const layoutOf = (frame: typeof view) =>
            screenLayoutRoot(
                document,
                frame?.screenId ?? '',
                viewLayoutId(document, frame),
                parents
            );
        const root = layoutOf(view);
        const views = Object.values(document.frames).filter(
            (frame) => frame.kind === 'view' && frame.screenId === page?.id
        );
        const used = views.filter((frame) => layoutOf(frame)?.id === root?.id);
        const gesture = state.events.pointer.gesture;

        return {
            view,
            page,
            root,
            used,
            layouts: page ? screenLayouts(document, page.id, parents) : [],
            disabled:
                isReadOnly(state) ||
                document.locked ||
                isFrameLocked(document, id) ||
                (gesture.kind === 'editingFrame' &&
                    (gesture.frameId === id || Object.hasOwn(gesture.childFrames, id))),
            pageLocked: page?.kind !== 'screen' || isFrameLocked(document, page.id),
            presets: state.config.viewportPresets,
            rules: page ? screenLayoutRules(document, page.id) : [],
            problem:
                document.screenViewGeometry.find((item) => item.view.id === id)?.problem ??
                (page?.kind === 'screen'
                    ? undefined
                    : 'Its page is missing. Restore the page or remove this view from the canvas.'),
            viewNames: used.map((frame) => ({
                id: frame.id,
                name: screenViewName(document, frame)
            }))
        };
    });
    const { editFrame } = useActions();
    const [task, setTask] = useState<Task>();
    const [menu, setMenu] = useState<{ x: number; y: number }>();
    const menuButton = useRef<HTMLButtonElement>(null);
    const [newName, setNewName] = useState('');
    const [preset, setPreset] = useState('same');
    const [chosenLayout, setChosenLayout] = useState('');
    const [showRules, setShowRules] = useState(false);
    const layoutName = useRef<HTMLInputElement>(null);
    useLayoutEffect(() => {
        if (task === 'create') {
            layoutName.current?.focus();
        }
    }, [task]);
    const { view, page, root, disabled, pageLocked } = data;

    if (!view) {
        return null;
    }
    const missingLayout = Boolean(
        view.layoutId && !data.layouts.some((layout) => layout.id === view.layoutId)
    );
    const canManage = !disabled && !pageLocked;
    const choices = page ? [{ id: page.id, name: 'Main design' }, ...data.layouts] : [];
    const close = () => setTask(undefined);
    const open = (next: Task) => {
        setNewName('');
        setChosenLayout(root?.id ?? page?.id ?? '');
        setTask(next);
    };
    const selectLayout = (id: string) => {
        close();
        editFrame({ kind: 'select', id });
    };
    const setLayout = (value: string) =>
        editFrame({
            kind: 'update',
            id,
            changes: {
                layoutId: value === '__auto' ? null : value || null,
                layoutMode: value === '__auto' ? 'auto' : null
            }
        });
    const taskTitle =
        task === 'settings'
            ? `Page & design settings · ${page?.name ?? 'Missing page'}`
            : task === 'create'
              ? 'Create separate design'
              : task === 'add'
                ? 'Add Screen view'
                : task === 'usage'
                  ? 'Where edits appear'
                  : task === 'remove'
                    ? `Remove ${view.name} from canvas?`
                    : 'About Screen views';

    return (
        <div className={styles.inspector} aria-label="Screen view properties">
            <header className={`${styles.inspectorHeader} ${styles.viewHeader}`}>
                <div className={styles.viewIdentity}>
                    <span>{page?.name ?? 'Missing page'} ·</span>
                    <ViewInput
                        name
                        label="Shown name"
                        value={view.name}
                        disabled={disabled}
                        onCommit={(name) => editFrame({ kind: 'update', id, changes: { name } })}
                    />
                    <small>Screen view</small>
                </div>
                <button
                    ref={menuButton}
                    className={styles.iconButton}
                    type="button"
                    aria-label="Screen view actions"
                    aria-haspopup="menu"
                    aria-expanded={Boolean(menu)}
                    onClick={() => {
                        const box = menuButton.current?.getBoundingClientRect();
                        setMenu(menu ? undefined : { x: box?.left ?? 0, y: box?.bottom ?? 0 });
                    }}
                >
                    <Icon icon={{ component: Ellipsis, size: 16 }} />
                </button>
            </header>
            <div className={styles.viewFields}>
                {data.problem && data.problem !== MISSING_SCREEN_LAYOUT && (
                    <p role="status" className={styles.viewProblem}>
                        {data.problem}
                    </p>
                )}
                {missingLayout && (
                    <p role="status" className={styles.viewProblem}>
                        The chosen design is missing. Showing the main design; choose another design
                        to repair it.
                    </p>
                )}
                <div className={styles.viewPair}>
                    {(['width', 'height'] as const).map((axis) => (
                        <ViewInput
                            key={axis}
                            label={`Shown ${axis}`}
                            value={Math.round(view.size[axis])}
                            minimum={MIN_FRAME_SIZE}
                            disabled={disabled}
                            onCommit={(value) =>
                                editFrame({
                                    kind: 'update',
                                    id,
                                    changes: { size: { ...view.size, [axis]: Number(value) } }
                                })
                            }
                        />
                    ))}
                </div>
                <div className={styles.viewPair}>
                    {(['x', 'y'] as const).map((axis) => (
                        <ViewInput
                            key={axis}
                            label={`Shown ${axis}`}
                            value={Math.round(view.position[axis])}
                            disabled={disabled}
                            onCommit={(value) =>
                                editFrame({
                                    kind: 'update',
                                    id,
                                    changes: {
                                        position: { ...view.position, [axis]: Number(value) }
                                    }
                                })
                            }
                        />
                    ))}
                </div>
                {page && (
                    <section className={styles.viewLayout} aria-label="Design">
                        <label>
                            Design
                            <select
                                aria-label="Design at this size"
                                value={
                                    view.layoutId ?? (view.layoutMode === 'auto' ? '__auto' : '')
                                }
                                disabled={!canManage}
                                onChange={(event) => setLayout(event.target.value)}
                            >
                                <option value="">Main design</option>
                                <option value="__auto">Automatic · Width</option>
                                {missingLayout && (
                                    <option value={view.layoutId}>Missing design</option>
                                )}
                                {data.layouts.map((layout) => (
                                    <option key={layout.id} value={layout.id}>
                                        {layout.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <button
                            type="button"
                            className={styles.viewUsage}
                            disabled={!root}
                            onClick={() => open('usage')}
                        >
                            <Icon icon={{ component: PanelsTopLeft, size: 16 }} />
                            {`Used in ${data.used.length} ${data.used.length === 1 ? 'view' : 'views'}`}
                        </button>
                    </section>
                )}
            </div>
            <InspectorTable>
                <ModeFields target={{ frameId: id }} />
            </InspectorTable>
            {menu && (
                <ExplorerMenu
                    label="Screen view actions"
                    position={menu}
                    anchor={menuButton.current}
                    onClose={() => setMenu(undefined)}
                    items={[
                        {
                            id: 'add',
                            label: 'Add view…',
                            icon: { component: CopyPlus, size: 16 },
                            disabled: !canManage,
                            onRun: () => open('add')
                        },
                        {
                            id: 'settings',
                            label: 'Page & design settings…',
                            icon: { component: Settings2, size: 16 },
                            disabled: !page,
                            onRun: () => open('settings')
                        },
                        'separator',
                        {
                            id: 'help',
                            label: 'Help',
                            icon: { component: HelpCircle, size: 16 },
                            onRun: () => open('help')
                        },
                        {
                            id: 'remove',
                            label: 'Remove view…',
                            icon: { component: Trash2, size: 16 },
                            disabled,
                            danger: true,
                            onRun: () => open('remove')
                        }
                    ]}
                />
            )}
            <Dialog
                title={taskTitle}
                visible={Boolean(task)}
                onClose={close}
                actions={
                    task === 'create' ? (
                        <>
                            <Button onClick={close}>Cancel</Button>
                            <Button
                                kind="primary"
                                disabled={
                                    !canManage ||
                                    !newName.trim() ||
                                    choices.some((layout) => layout.name === newName.trim())
                                }
                                onClick={() => {
                                    const created = editFrame({
                                        kind: 'addLayout',
                                        viewId: id,
                                        name: newName
                                    });
                                    if (created) {
                                        close();
                                    }
                                }}
                            >
                                <Icon icon={{ component: Plus, size: 16 }} />
                                Create
                            </Button>
                        </>
                    ) : task === 'add' ? (
                        <>
                            <Button onClick={close}>Cancel</Button>
                            <Button
                                kind="primary"
                                disabled={!canManage || !newName.trim()}
                                onClick={() => {
                                    const size =
                                        data.presets.find((item) => item.id === preset)?.size ??
                                        view.size;
                                    editFrame({
                                        kind: 'addView',
                                        screenId: page!.id,
                                        name: newName.trim(),
                                        size: { ...size },
                                        position: {
                                            x: view.position.x + view.size.width + 40,
                                            y: view.position.y
                                        }
                                    });
                                    close();
                                }}
                            >
                                <Icon icon={{ component: Plus, size: 16 }} />
                                Add view
                            </Button>
                        </>
                    ) : task === 'remove' ? (
                        <>
                            <Button onClick={close}>Cancel</Button>
                            <Button
                                kind="destructive"
                                disabled={disabled}
                                onClick={() => {
                                    editFrame({ kind: 'delete', id });
                                    close();
                                }}
                            >
                                <Icon icon={{ component: Trash2, size: 16 }} />
                                Remove view
                            </Button>
                        </>
                    ) : (
                        <Button onClick={close}>Done</Button>
                    )
                }
            >
                <div className={styles.viewTask}>
                    {task === 'settings' && page && (
                        <>
                            <ViewInput
                                className={controlStyles.input}
                                label="Page name"
                                value={page.name}
                                disabled={!canManage}
                                onCommit={(name) =>
                                    editFrame({ kind: 'update', id: page.id, changes: { name } })
                                }
                            />
                            <Select
                                label="Edit design"
                                aria-label="Edit design"
                                value={chosenLayout}
                                onChange={(event) => setChosenLayout(event.target.value)}
                            >
                                {choices.map((layout) => (
                                    <option key={layout.id} value={layout.id}>
                                        {layout.name}
                                    </option>
                                ))}
                            </Select>
                            <Button
                                disabled={!choices.some((layout) => layout.id === chosenLayout)}
                                onClick={() => selectLayout(chosenLayout)}
                            >
                                <Icon icon={{ component: Settings2, size: 16 }} />
                                Edit selected design settings
                            </Button>
                            {showRules || data.rules.length > 0 ? (
                                <div className={styles.inspector}>
                                    <InspectorTable>
                                        <ResponsiveLayouts
                                            screenId={page.id}
                                            disabled={!canManage}
                                        />
                                    </InspectorTable>
                                </div>
                            ) : (
                                <Button onClick={() => setShowRules(true)}>
                                    <Icon icon={{ component: Settings2, size: 16 }} />
                                    Configure automatic designs…
                                </Button>
                            )}
                            <Button disabled={!canManage} onClick={() => open('create')}>
                                <Icon icon={{ component: CopyPlus, size: 16 }} />
                                New design…
                            </Button>
                        </>
                    )}
                    {task === 'create' && (
                        <>
                            <FormField
                                label="Design name"
                                ref={layoutName}
                                value={newName}
                                onChange={(event) => setNewName(event.target.value)}
                                disabled={!canManage}
                            />
                            <p>Starts as a copy of the design this view shows.</p>
                        </>
                    )}
                    {task === 'add' && (
                        <>
                            <FormField
                                label="View name"
                                value={newName}
                                disabled={!canManage}
                                onChange={(event) => setNewName(event.target.value)}
                            />
                            <Select
                                label="Size"
                                aria-label="Size"
                                value={preset}
                                disabled={!canManage}
                                onChange={(event) => setPreset(event.target.value)}
                            >
                                <option value="same">Same size</option>
                                {data.presets.map((item) => (
                                    <option key={item.id} value={item.id}>
                                        {item.name} · {item.size.width} × {item.size.height}
                                    </option>
                                ))}
                            </Select>
                        </>
                    )}
                    {task === 'usage' && (
                        <>
                            <strong>{root?.screenLayout ? root.name : 'Main design'}</strong>
                            <ul>
                                {data.viewNames.map((item) => (
                                    <li key={item.id}>{item.name}</li>
                                ))}
                            </ul>
                            <Button disabled={!canManage} onClick={() => open('create')}>
                                <Icon icon={{ component: CopyPlus, size: 16 }} />
                                Create a separate design…
                            </Button>
                        </>
                    )}
                    {task === 'remove' && <p>The page and its artwork stay in the document.</p>}
                    {task === 'help' && (
                        <>
                            <p>
                                A Screen view places a page on the canvas at a chosen size. Its
                                position and size belong to this view.
                            </p>
                            <p>
                                A design’s artwork is shared by every view that shows it. “Used in…”
                                shows where artwork edits appear.
                            </p>
                        </>
                    )}
                </div>
            </Dialog>
        </div>
    );
}
