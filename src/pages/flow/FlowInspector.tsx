import React, { useEffect, useRef, useState } from 'react';
import {
    ArrowLeft,
    ArrowRight,
    Check,
    ChevronRight,
    CornerDownLeft,
    Database,
    Eye,
    Info,
    Layers,
    MousePointerClick,
    Plus,
    Search,
    ToggleRight,
    X
} from 'lucide-react';
import { useActions, useAppState, useEffects } from 'src/app/hooks';
import { useRoleEditor } from 'src/app/roleHooks';
import { isShapeLocked } from 'src/app/utils';
import type { ActivationAction, InteractionSettings, StateAction, StateValue } from 'src/app/types';
import { Button, Field, Problem, Select } from 'src/ui/components/Controls';
import { Icon } from 'src/ui/components/Icon';
import styles from './FlowInspector.css';

type Choice = {
    id: string;
    label: string;
    detail?: string;
    keywords?: string;
    checked?: boolean;
    disabled?: boolean;
    keepOpen?: boolean;
    onRun: () => unknown;
};
type Item = Choice | { heading: string };

type Page = 'link' | 'here' | 'shown' | 'newState' | 'value';

/** Search action names and targets while keeping each result's category. */
function filterChoices(items: Item[], query: string): Item[] {
    const result: Item[] = [];
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    let heading: Item | undefined;
    for (const item of items) {
        if ('heading' in item) {
            heading = item;

            continue;
        }
        const text = `${item.label} ${item.detail ?? ''} ${item.keywords ?? ''}`.toLowerCase();
        if (!terms.every((term) => text.includes(term))) {
            continue;
        }
        if (heading) {
            result.push(heading);
            heading = undefined;
        }
        result.push(item);
    }

    return result;
}

/** Contextual authoring, using the same guarded interaction actions as the canvas Inspector. */
export function FlowInspector({
    instanceId,
    name,
    screenName,
    shared,
    readOnly,
    note,
    onClose
}: {
    instanceId: string;
    name: string;
    screenName: string;
    shared: boolean;
    readOnly: boolean;
    note?: string;
    onClose: () => void;
}) {
    const [page, setPage] = useState<Page>('link');
    const [query, setQuery] = useState('');
    const [problem, setProblem] = useState<string>();
    const [valueStateId, setValueStateId] = useState<string>();
    const [value, setValue] = useState('');
    const [stateChange, setStateChange] = useState<StateAction['change']>('set');
    const [eventHelp, setEventHelp] = useState(false);
    const data = useRoleEditor(undefined, instanceId);
    const { editInteractions, unselectShapes, selectShape } = useActions();
    const effects = useEffects();
    const panel = useRef<HTMLElement>(null);
    const task = useRef<HTMLDivElement>(null);
    const opener = useRef<Page | undefined>(undefined);
    useEffect(() => {
        if (page === 'link') {
            if (opener.current) {
                panel.current
                    ?.querySelector<HTMLElement>(`[data-flow-task="${opener.current}"]`)
                    ?.focus();

                return;
            }
            if (document.activeElement === document.body) {
                panel.current?.querySelector<HTMLElement>('[data-flow-task]')?.focus();
            }

            return;
        }
        (
            task.current?.querySelector<HTMLElement>('input') ??
            task.current?.querySelector<HTMLElement>('button')
        )?.focus();
    }, [page]);
    useEffect(() => {
        const element = panel.current;
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (page !== 'link') {
                setQuery('');
                setProblem(undefined);
                setPage('link');

                return;
            }
            if (eventHelp) {
                setEventHelp(false);

                return;
            }
            onClose();
        };
        element?.addEventListener('keydown', escape);

        return () => element?.removeEventListener('keydown', escape);
    }, [page, eventHelp, onClose]);
    // How the thing this control shows or hides starts, to set both in one place.
    const target = useAppState((state) => {
        const action = data?.activation;
        const shape =
            action?.type === 'toggleVisibility'
                ? state.currentDocument.shapes[action.instanceId]
                : undefined;

        return shape?.type === 'instance' && !shape.prototypeVisibleWhen
            ? {
                  id: shape.id,
                  name: shape.name,
                  hidden: shape.prototypeVisible === false,
                  locked: isShapeLocked(state.currentDocument, shape.id)
              }
            : undefined;
    });

    if (!data) {
        return (
            <aside className={styles.inspector} aria-label={`Interaction from ${name}`}>
                <header className={styles.header}>
                    <h2>{name}</h2>
                    <Button kind="quiet" aria-label="Close Inspector" onClick={onClose}>
                        <Icon icon={{ component: X, size: 18 }} />
                    </Button>
                </header>
                <p className={styles.note}>
                    {readOnly
                        ? 'This control belongs to the proposal. Accept or discard it before editing.'
                        : 'This control is no longer available.'}
                </p>
            </aside>
        );
    }

    // A control inside another component changes only at its source, on the canvas.
    const off = data.disabled || shared || readOnly;
    const action = data.activation;
    const explicit = data.actionInherited ? undefined : action;
    const update = (settings: InteractionSettings) => {
        if (off) {
            return 'This interaction cannot be edited right now.';
        }
        const result = editInteractions({ target: 'instance', id: instanceId, settings });
        setProblem(typeof result === 'string' ? result : undefined);

        return result;
    };
    const act = (activate: ActivationAction) => update({ activate });
    const stateName = (id: string) =>
        data.states.find((value) => value.id === id)?.name ?? 'a missing state';
    /** What the value field starts with: the control's own value or amount, else a usable one. */
    const startValue = (
        state: { id: string; initial: StateValue },
        change: StateAction['change']
    ) => {
        const current =
            action?.type === 'state' && action.stateId === state.id && action.change === change
                ? action
                : undefined;

        return String(
            change === 'add' ? (current?.amount ?? 1) : (current?.value ?? state.initial)
        );
    };
    const describe = (value: ActivationAction | null | undefined) => {
        switch (value?.type) {
            case 'navigate':
                return `Go to ${data.screens.find((screen) => screen.id === value.screenId)?.name ?? 'a missing page'}`;
            case 'changeVariant': {
                const target = data.variantTargets.find((item) => item.id === value.instanceId);
                const variant = target?.variants.find((item) => item.id === value.variantId);

                return `Show ${target?.name ?? 'missing component'} · ${variant?.name ?? 'missing variant'}`;
            }
            case 'toggleVisibility':
                return `Show or hide ${data.visibilityTargets.find((item) => item.id === value.instanceId)?.name ?? 'missing component'}`;
            case 'state':
                return value.change === 'toggle'
                    ? `Switch ${stateName(value.stateId)}`
                    : value.change === 'reset'
                      ? `Reset ${stateName(value.stateId)}`
                      : value.change === 'add'
                        ? value.amount < 0
                            ? `Subtract ${Math.abs(value.amount)} from ${stateName(value.stateId)}`
                            : `Add ${value.amount} to ${stateName(value.stateId)}`
                        : typeof value.value === 'boolean'
                          ? `Turn ${stateName(value.stateId)} ${value.value ? 'on' : 'off'}`
                          : `Set ${stateName(value.stateId)} to ${typeof value.value === 'string' ? `“${value.value}”` : value.value}`;
            case 'recordField':
                return data.recordChange ?? 'Change record';
            default:
                return 'No action';
        }
    };
    const follows = data.followed?.stateId;
    const shown = data.visibilityText
        ? `When ${data.visibilityText}`
        : data.prototypeVisible === false
          ? 'Hidden at start'
          : 'Always';
    const pages: Record<'link' | 'here' | 'shown', Item[]> = {
        link: [
            { heading: 'Go to' },
            ...data.screens.map(
                (screen): Item => ({
                    id: `go:${screen.id}`,
                    label: screen.name,
                    keywords: 'go to navigate navigation',
                    checked: explicit?.type === 'navigate' && explicit.screenId === screen.id,
                    disabled: off,
                    onRun: () => act({ type: 'navigate', screenId: screen.id })
                })
            ),
            {
                id: 'inherit',
                label: 'Component’s action',
                detail: describe(data.sourceActivation),
                checked: data.actionInherited,
                disabled: off,
                onRun: () => update({})
            }
        ],
        here: [
            ...data.variantTargets.flatMap((item): Item[] => [
                { heading: `Show ${item.name} as` },
                ...item.variants.map(
                    (variant): Item => ({
                        id: `variant:${item.id}:${variant.id}`,
                        label: variant.name,
                        keywords: `change show variant ${item.name}`,
                        checked:
                            explicit?.type === 'changeVariant' &&
                            explicit.instanceId === item.id &&
                            explicit.variantId === variant.id,
                        disabled: off,
                        onRun: () =>
                            act({
                                type: 'changeVariant',
                                instanceId: item.id,
                                variantId: variant.id
                            })
                    })
                )
            ]),
            ...(data.visibilityTargets.length > 0 ? [{ heading: 'Show or hide' }] : []),
            ...data.visibilityTargets.map(
                (item): Item => ({
                    id: `visibility:${item.id}`,
                    label: item.name,
                    keywords: 'show hide visibility',
                    checked:
                        explicit?.type === 'toggleVisibility' && explicit.instanceId === item.id,
                    disabled: off,
                    onRun: () => act({ type: 'toggleVisibility', instanceId: item.id })
                })
            ),
            { heading: 'Change state' },
            ...data.states
                .filter((state) => state.id !== follows)
                .map(
                    (state): Item => ({
                        id: `state:${state.id}`,
                        label: state.name,
                        keywords: `change set reset state ${state.type === 'number' ? 'add subtract' : state.type ? '' : 'switch toggle turn on off'}`,
                        checked: explicit?.type === 'state' && explicit.stateId === state.id,
                        disabled: off,
                        keepOpen: true,
                        onRun: () => {
                            const change =
                                action?.type === 'state' && action.stateId === state.id
                                    ? action.change
                                    : state.type
                                      ? 'set'
                                      : 'toggle';
                            setValueStateId(state.id);
                            setStateChange(change);
                            setValue(startValue(state, change));
                            setPage('value');
                        }
                    })
                ),
            {
                id: 'new-state',
                label: 'New state…',
                disabled: off,
                keepOpen: true,
                onRun: () => setPage('newState')
            }
        ],
        shown: [
            { heading: `${name} is shown` },
            {
                id: 'shown:always',
                label: 'Always',
                checked: !data.visibleWhen && data.prototypeVisible !== false,
                disabled: off,
                onRun: () =>
                    editInteractions({
                        target: 'state',
                        kind: 'bind',
                        instanceId,
                        stateId: null,
                        visible: true
                    })
            },
            {
                id: 'shown:hidden',
                label: 'Hidden at start',
                checked: !data.visibleWhen && data.prototypeVisible === false,
                disabled: off,
                onRun: () =>
                    editInteractions({
                        target: 'state',
                        kind: 'bind',
                        instanceId,
                        stateId: null,
                        visible: false
                    })
            },
            ...data.states
                .filter(
                    (value) =>
                        !value.type &&
                        (value.id === follows || !data.blockedStateIds.includes(value.id))
                )
                .flatMap((value) =>
                    [true, false].map(
                        (when): Item => ({
                            id: `shown:${value.id}:${when}`,
                            label: `When ${value.name} is ${when ? 'on' : 'off'}`,
                            checked: follows === value.id && data.followed?.when === when,
                            disabled: off,
                            onRun: () =>
                                editInteractions({
                                    target: 'state',
                                    kind: 'bind',
                                    instanceId,
                                    stateId: value.id,
                                    when
                                })
                        })
                    )
                )
        ]
    };

    const open = (next: Page) => {
        if (page === 'link') {
            opener.current = next;
        }
        setQuery('');
        setProblem(undefined);
        setPage(next);
    };
    const finish = (item: Choice) => {
        const result = item.onRun();
        if (typeof result === 'string') {
            setProblem(result);

            return;
        }
        if (!item.keepOpen) {
            setPage('link');
        }
    };
    const actionItems: Item[] = [
        ...pages.link.filter(
            (item) => typeof item === 'object' && (!('id' in item) || item.id !== 'inherit')
        ),
        ...pages.here,
        { heading: 'Defaults' },
        ...pages.link.filter(
            (item) =>
                'id' in item &&
                item.id === 'inherit' &&
                Boolean(data.sourceActivation || !data.actionInherited)
        ),
        {
            id: 'none',
            label: 'No action',
            checked: !data.actionInherited && !action,
            disabled: off,
            onRun: () => update({ activate: null })
        }
    ];
    const items = page === 'shown' ? pages.shown : actionItems;
    const visibleItems = filterChoices(items, query);
    const currentEvent = data.settings?.role === 'input' ? 'Enter' : 'Tap / Click';
    const valueState = data.states.find((item) => item.id === valueStateId);
    const invalidValue =
        (stateChange === 'add' && (!value.trim() || !Number.isFinite(Number(value)))) ||
        (stateChange === 'set' &&
            (valueState?.type === 'number'
                ? !value.trim() || !Number.isFinite(Number(value))
                : valueState && !valueState.type && value !== 'true' && value !== 'false'));

    return (
        <aside className={styles.inspector} aria-label={`Interaction from ${name}`} ref={panel}>
            <header className={styles.header}>
                <div>
                    <span className={styles.eyebrow}>{screenName}</span>
                    <h2>{name}</h2>
                </div>
                <Button kind="quiet" aria-label="Close Inspector" onClick={onClose}>
                    <Icon icon={{ component: X, size: 18 }} />
                </Button>
            </header>
            {note && <Problem>{note}</Problem>}
            {data.visibilityProblems.map((message) => (
                <Problem key={message}>{message}</Problem>
            ))}
            {problem && <Problem>{problem}</Problem>}
            {off && (
                <p className={styles.note}>
                    {readOnly
                        ? 'Previewing a proposal. Accept or discard it before editing.'
                        : shared
                          ? 'Part of another component. Edit its source on the canvas.'
                          : 'Locked or view only.'}
                </p>
            )}
            {page === 'link' ? (
                <>
                    <div className={styles.properties}>
                        <div className={styles.property} role="group" aria-label="When">
                            <span>When</span>
                            <strong>
                                <Icon
                                    icon={{
                                        component:
                                            currentEvent === 'Enter'
                                                ? CornerDownLeft
                                                : MousePointerClick,
                                        size: 16
                                    }}
                                />
                                {currentEvent}
                            </strong>
                            <button
                                className={styles.eventHelp}
                                aria-label="About events"
                                aria-expanded={eventHelp}
                                onClick={() => setEventHelp(!eventHelp)}
                            >
                                <Icon icon={{ component: Info, size: 16 }} />
                            </button>
                        </div>
                        {eventHelp && (
                            <p className={styles.eventNote}>
                                Buttons use Tap / Click. Text inputs use Enter. The control’s role
                                determines its event.
                            </p>
                        )}
                        <button
                            className={styles.property}
                            data-flow-task="here"
                            onClick={() => open('here')}
                        >
                            <span>Do</span>
                            <strong>
                                <Icon
                                    icon={{
                                        component:
                                            action?.type === 'navigate'
                                                ? ArrowRight
                                                : action?.type === 'changeVariant'
                                                  ? Layers
                                                  : action?.type === 'toggleVisibility'
                                                    ? Eye
                                                    : action?.type === 'recordField'
                                                      ? Database
                                                      : ToggleRight,
                                        size: 16
                                    }}
                                />
                                {describe(action)}
                            </strong>
                            <Icon icon={{ component: ChevronRight, size: 14 }} />
                        </button>
                    </div>
                    {target && (
                        <label className={styles.targetSetting}>
                            <input
                                type="checkbox"
                                checked={target.hidden}
                                disabled={off || target.locked}
                                title={target.locked ? 'This control is locked.' : undefined}
                                onChange={(event) => {
                                    const result = editInteractions({
                                        target: 'state',
                                        kind: 'bind',
                                        instanceId: target.id,
                                        stateId: null,
                                        visible: !event.target.checked
                                    });
                                    setProblem(typeof result === 'string' ? result : undefined);
                                }}
                            />
                            {target.name} starts hidden{target.locked && ' · Locked'}
                        </label>
                    )}
                    {action?.type === 'recordField' && !data.actionInherited && (
                        <label className={styles.targetSetting}>
                            On success
                            <select
                                aria-label="On success"
                                value={action.then?.screenId ?? ''}
                                disabled={off}
                                onChange={(event) => {
                                    const nextScreen = event.target.value;
                                    const { then: _dropped, ...base } = action;
                                    void _dropped;
                                    act(
                                        nextScreen
                                            ? {
                                                  ...base,
                                                  then: { type: 'navigate', screenId: nextScreen }
                                              }
                                            : base
                                    );
                                }}
                            >
                                <option value="">Stay on this page</option>
                                {action.then &&
                                    !data.screens.some(
                                        (screen) => screen.id === action.then?.screenId
                                    ) && (
                                        <option value={action.then.screenId}>
                                            Unavailable page
                                        </option>
                                    )}
                                {data.screens.map((screen) => (
                                    <option key={screen.id} value={screen.id}>
                                        Navigate to {screen.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    {data.actionInherited && (
                        <p className={styles.note}>Uses the component’s action.</p>
                    )}
                    {data.prototypeVisible !== undefined && (
                        <Button kind="quiet" data-flow-task="shown" onClick={() => open('shown')}>
                            <Icon icon={{ component: Eye, size: 16 }} />
                            Visibility<span className={styles.detail}>{shown}</span>
                            <Icon icon={{ component: ChevronRight, size: 14 }} />
                        </Button>
                    )}
                    <div className={styles.footer}>
                        <Button
                            kind="quiet"
                            onClick={() => {
                                unselectShapes();
                                selectShape(instanceId);
                                effects.navigate('/');
                            }}
                        >
                            Show on canvas
                            <Icon icon={{ component: ArrowRight, size: 16 }} />
                        </Button>
                        {action && (
                            <Button
                                kind="quiet"
                                disabled={off}
                                onClick={() => update({ activate: null })}
                            >
                                Turn off interaction
                            </Button>
                        )}
                    </div>
                </>
            ) : (
                <div ref={task} className={styles.task}>
                    <Button kind="quiet" onClick={() => open('link')}>
                        <Icon icon={{ component: ArrowLeft, size: 16 }} />
                        Back
                    </Button>
                    <h3>
                        {page === 'shown'
                            ? 'Visibility'
                            : page === 'newState'
                              ? 'New state'
                              : page === 'value'
                                ? `Change ${valueState?.name ?? 'state'}`
                                : 'Choose an action'}
                    </h3>
                    {page === 'newState' ? (
                        <NewState
                            instanceId={instanceId}
                            disabled={off}
                            onDone={() => open('link')}
                        />
                    ) : page === 'value' ? (
                        <form
                            onSubmit={(event) => {
                                event.preventDefault();
                                if (!valueState || off || invalidValue) {
                                    return;
                                }
                                const activate: StateAction =
                                    stateChange === 'set'
                                        ? {
                                              type: 'state',
                                              change: 'set',
                                              stateId: valueState.id,
                                              value:
                                                  valueState.type === 'number'
                                                      ? Number(value)
                                                      : valueState.type === 'text'
                                                        ? value
                                                        : value === 'true'
                                          }
                                        : stateChange === 'add'
                                          ? {
                                                type: 'state',
                                                change: 'add',
                                                stateId: valueState.id,
                                                amount: Number(value)
                                            }
                                          : {
                                                type: 'state',
                                                change: stateChange,
                                                stateId: valueState.id
                                            };
                                const error = act(activate);
                                if (typeof error !== 'string') {
                                    open('link');
                                }
                            }}
                        >
                            {!valueState && <Problem>This state is no longer available.</Problem>}
                            <Select
                                label="Change"
                                aria-label="Change"
                                disabled={off || !valueState}
                                value={stateChange}
                                onChange={(event) => {
                                    const change = event.target.value as StateAction['change'];
                                    setStateChange(change);
                                    if (valueState) {
                                        setValue(startValue(valueState, change));
                                    }
                                }}
                            >
                                {!valueState?.type && (
                                    <option value="toggle">Toggle on / off</option>
                                )}
                                <option value="set">Set value</option>
                                {valueState?.type === 'number' && (
                                    <option value="add">Add amount</option>
                                )}
                                <option value="reset">Reset to initial value</option>
                            </Select>
                            {stateChange === 'add' && valueState?.type === 'number' && (
                                <Field
                                    label="Amount"
                                    aria-label="Amount"
                                    disabled={off || !valueState}
                                    value={value}
                                    type="number"
                                    step="any"
                                    onChange={(event) => setValue(event.target.value)}
                                />
                            )}
                            {stateChange === 'set' &&
                                (valueState?.type ? (
                                    <Field
                                        label="Value"
                                        aria-label="Value"
                                        disabled={off || !valueState}
                                        value={value}
                                        type={valueState.type === 'number' ? 'number' : 'text'}
                                        step="any"
                                        onChange={(event) => setValue(event.target.value)}
                                    />
                                ) : (
                                    <Select
                                        label="Value"
                                        aria-label="Value"
                                        disabled={off || !valueState}
                                        value={value}
                                        onChange={(event) => setValue(event.target.value)}
                                    >
                                        <option value="true">On</option>
                                        <option value="false">Off</option>
                                    </Select>
                                ))}
                            <Button
                                type="submit"
                                disabled={off || !valueState || Boolean(invalidValue)}
                            >
                                Apply
                            </Button>
                        </form>
                    ) : (
                        <>
                            <Field
                                label={
                                    <span className={styles.searchLabel}>
                                        <Icon icon={{ component: Search, size: 14 }} />
                                        Search {page === 'shown' ? 'visibility' : 'actions'}
                                    </span>
                                }
                                type="search"
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                            />
                            <div className={styles.choices}>
                                {visibleItems.length === 0 && (
                                    <p className={styles.note}>No matching actions.</p>
                                )}
                                {visibleItems.map((item, index) => {
                                    if ('heading' in item) {
                                        return <h4 key={`heading:${index}`}>{item.heading}</h4>;
                                    }

                                    return (
                                        <button
                                            key={item.id}
                                            className={styles.choice}
                                            disabled={item.disabled}
                                            aria-pressed={item.checked}
                                            onClick={() => finish(item)}
                                        >
                                            <Icon
                                                icon={{
                                                    component: item.id.startsWith('go:')
                                                        ? ArrowRight
                                                        : item.id.startsWith('variant:')
                                                          ? Layers
                                                          : item.id.startsWith('visibility:') ||
                                                              item.id.startsWith('shown:')
                                                            ? Eye
                                                            : item.id === 'new-state'
                                                              ? Plus
                                                              : ToggleRight,
                                                    size: 16
                                                }}
                                            />
                                            <span>
                                                {item.label}
                                                {item.detail && <small>{item.detail}</small>}
                                            </span>
                                            {item.checked ? (
                                                <Icon icon={{ component: Check, size: 16 }} />
                                            ) : item.keepOpen ? (
                                                <Icon
                                                    icon={{ component: ChevronRight, size: 14 }}
                                                />
                                            ) : null}
                                        </button>
                                    );
                                })}
                                {page !== 'shown' &&
                                    data.variantTargets.length === 0 &&
                                    visibleItems.length === 0 &&
                                    /variant|component/i.test(query) && (
                                        <p className={styles.note}>
                                            Component variants require a component family on this
                                            page.
                                        </p>
                                    )}
                                {page !== 'shown' &&
                                    data.visibilityTargets.length === 0 &&
                                    visibleItems.length === 0 &&
                                    /show|hide|visibility/i.test(query) && (
                                        <p className={styles.note}>
                                            Show or hide requires another compatible component on
                                            this page.
                                        </p>
                                    )}
                            </div>
                        </>
                    )}
                </div>
            )}
        </aside>
    );
}

function NewState({
    instanceId,
    disabled,
    onDone
}: {
    instanceId: string;
    disabled: boolean;
    onDone: () => void;
}) {
    const [name, setName] = useState('');
    const [problem, setProblem] = useState<string>();
    const { editInteractions } = useActions();

    return (
        <form
            className={styles.task}
            aria-label="New state"
            onSubmit={(event) => {
                event.preventDefault();
                if (!name.trim() || disabled) {
                    return;
                }
                const error = editInteractions({
                    target: 'state',
                    kind: 'add',
                    name: name.trim(),
                    initial: false,
                    switchedBy: instanceId
                });
                if (typeof error === 'string') {
                    setProblem(error);

                    return;
                }
                onDone();
            }}
        >
            <Field
                label="State name"
                disabled={disabled}
                maxLength={100}
                value={name}
                placeholder="Help is open"
                onChange={(event) => {
                    setName(event.target.value);
                    setProblem(undefined);
                }}
            />
            {problem && <Problem>{problem}</Problem>}
            <Button type="submit" kind="primary" disabled={disabled || !name.trim()}>
                Add state
            </Button>
        </form>
    );
}
