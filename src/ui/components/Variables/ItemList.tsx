import React, { useState, type FC } from 'react';
import { ChevronRight, Hash, Layers, ToggleLeft, Type } from 'lucide-react';
import type { Variable } from 'src/app/types';
import { Icon } from '../Icon';
import { handleOutlineKeys } from '../Explorer/outlineKeys';
import styles from './styles.css';

const SYMBOLS = { text: Type, number: Hash, boolean: ToggleLeft, color: Type };

export interface Item {
    id: string;
    name: string;
    /** Left out for a dimension. */
    variable?: Variable;
    /** What stands at the end of the row, such as the value used by default. */
    note: string;
}

/** The first part of a name such as color/text/muted, which items are listed under. */
const groupOf = (name: string) => {
    const split = name.indexOf('/');

    return split < 1 ? undefined : name.slice(0, split);
};

/** Groups after the names without one, each in the order people count in: 2 before 10. */
export const inListOrder = <T extends { name: string }>(items: T[]) => {
    const compare = new Intl.Collator(undefined, { numeric: true }).compare;

    return [...items].sort(
        (a, b) => compare(groupOf(a.name) ?? '', groupOf(b.name) ?? '') || compare(a.name, b.name)
    );
};

/** Variables or dimensions, one line each, grouped by the first part of their names. */
export const ItemList: FC<{
    label: string;
    title: string;
    items: Item[];
    selectedId?: string;
    /** While searching, closed groups show what was found in them. */
    searching: boolean;
    onSelect: (id: string) => void;
}> = ({ label, title, items, selectedId, searching, onSelect }) => {
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
    const groups = Map.groupBy(items, ({ name }) => groupOf(name));
    const row = ({ id, name, variable, note }: Item) => {
        const current = id === selectedId;
        const color = variable?.type === 'color' ? variable.values.default : undefined;

        return (
            <li key={id} role="treeitem" aria-label={name} aria-selected={current}>
                <button
                    type="button"
                    className={styles.item}
                    data-explorer-row=""
                    aria-label={`Edit ${title} ${name}`}
                    aria-pressed={current}
                    title={name}
                    onClick={() => onSelect(id)}
                >
                    {color ? (
                        <span className={styles.swatch} style={{ backgroundColor: color }} />
                    ) : (
                        <Icon
                            icon={{
                                component: variable ? SYMBOLS[variable.type] : Layers,
                                size: 16
                            }}
                        />
                    )}
                    <span>{name.slice((groupOf(name)?.length ?? -1) + 1)}</span>
                    <small>{note}</small>
                </button>
            </li>
        );
    };

    return (
        <ul
            className={styles.itemList}
            role="tree"
            aria-label={label}
            onKeyDown={handleOutlineKeys}
        >
            {[...groups].map(([group, members]) => {
                if (group === undefined) {
                    return members.map(row);
                }
                const open = searching || !closed.has(group);

                return (
                    <li
                        key={`group:${group}`}
                        role="treeitem"
                        aria-label={group}
                        aria-expanded={open}
                        aria-selected={false}
                    >
                        <div>
                            <button
                                type="button"
                                className={styles.groupRow}
                                data-explorer-action=""
                                data-explorer-row=""
                                data-open={open}
                                aria-label={`${group}, ${members.length}`}
                                onClick={() =>
                                    setClosed((current) => {
                                        const next = new Set(current);

                                        if (!next.delete(group)) {
                                            next.add(group);
                                        }

                                        return next;
                                    })
                                }
                            >
                                <Icon icon={{ component: ChevronRight, size: 14 }} />
                                <span>{group}</span>
                                <small>{members.length}</small>
                            </button>
                        </div>
                        {open && <ul role="group">{members.map(row)}</ul>}
                    </li>
                );
            })}
        </ul>
    );
};
