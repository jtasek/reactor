import React, { useEffect, useRef, useState } from 'react';
import { Play, X, CornerDownLeft, MousePointerClick, ChevronRight } from 'lucide-react';
import {
    effectText,
    type Machine,
    type FlowState,
    type IdleControl,
    type Transition
} from 'src/app/flowMachine';
import { Button, Field } from 'src/ui/components/Controls';
import { Icon } from 'src/ui/components/Icon';
import styles from './FlowInspector.css';

function isTransition(control: IdleControl): control is Transition {
    return 'effect' in control;
}

/** Page selection and unassigned-control discovery share one focused panel. */
export function FlowScreenPanel({
    machine,
    screen,
    choosing,
    disabled,
    onInspect,
    onStart,
    onClose
}: {
    machine: Machine;
    screen?: FlowState;
    choosing: boolean;
    disabled: boolean;
    onInspect: (key: string) => void;
    onStart: (id: string) => void;
    onClose: () => void;
}) {
    const [query, setQuery] = useState('');
    const panel = useRef<HTMLElement>(null);
    const sourceSearch = query.trim().toLowerCase();
    const hasControls = machine.states.some(
        (item) => item.transitions.length + item.idle.length > 0
    );
    const sources = machine.states
        .filter((item) => !screen || item.id === screen.id)
        .map((item) => ({
            ...item,
            controls: (choosing ? item.idle : [...item.transitions, ...item.idle]).filter(
                (control) =>
                    !choosing ||
                    `${item.name} ${control.control}`.toLowerCase().includes(sourceSearch)
            )
        }))
        .filter((item) => !choosing || item.controls.length > 0);
    useEffect(() => {
        if (choosing) {
            panel.current?.querySelector<HTMLInputElement>('input')?.focus();
        }
    }, [choosing]);

    return (
        <aside
            ref={panel}
            className={styles.inspector}
            aria-label={choosing ? 'Choose a control' : `Page ${screen?.name}`}
        >
            <header className={styles.header}>
                <div>
                    <span className={styles.eyebrow}>{choosing ? 'Add interaction' : 'Page'}</span>
                    <h2>{screen?.name ?? 'Choose a control'}</h2>
                </div>
                <Button kind="quiet" aria-label="Close Inspector" onClick={onClose}>
                    <Icon icon={{ component: X, size: 18 }} />
                </Button>
            </header>
            {choosing ? (
                <Field
                    label="Find a control"
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                />
            ) : (
                <>
                    {machine.initial === screen?.id ? (
                        <span className={styles.status}>
                            <Icon icon={{ component: Play, size: 14 }} />
                            Start page
                        </span>
                    ) : (
                        <Button
                            disabled={disabled || !screen?.available}
                            onClick={() => screen && onStart(screen.id)}
                        >
                            Start here
                        </Button>
                    )}

                    <h3>Interactions</h3>
                </>
            )}
            {sources.map((source) => (
                <section key={source.id} className={styles.task}>
                    {!screen && <h3>{source.name}</h3>}
                    {source.controls.map((item) => (
                        <button
                            key={item.key}
                            className={styles.choice}
                            onClick={() => onInspect(item.key)}
                        >
                            <Icon
                                icon={{
                                    component:
                                        item.event === 'enter' ? CornerDownLeft : MousePointerClick,
                                    size: 16
                                }}
                            />
                            <span>
                                {item.control}
                                <small>
                                    {isTransition(item) ? effectText(item.effect) : 'No action'}
                                </small>
                            </span>
                            <Icon icon={{ component: ChevronRight, size: 14 }} />
                        </button>
                    ))}
                    {source.transitions.length + source.idle.length === 0 && (
                        <p className={styles.note}>
                            Add a button or input on the canvas to connect this page.
                        </p>
                    )}
                </section>
            ))}
            {choosing && sources.every((screen) => screen.controls.length === 0) && (
                <p className={styles.note}>
                    {sourceSearch
                        ? 'No matching controls without an interaction.'
                        : hasControls
                          ? 'All controls have an interaction. Select a connector to edit it.'
                          : 'Add a button or input on the canvas to create an interaction.'}
                </p>
            )}
        </aside>
    );
}
