import React, { FC, useState } from 'react';
import { getCommands, getTools } from 'src/app/actions/startup';
import { useActions } from 'src/app/hooks';
import { shortcutLabel, usesCommandKey } from '../CommandBar/shortcutLabel';
import { Field } from '../Controls';
import { Dialog } from '../Dialog';
import styles from './styles.css';

interface Item {
    name: string;
    shortcut: string;
}

/** Keys held while the pointer works, which belong to no command. */
const HELD: Item[] = [
    { name: 'Pan the canvas', shortcut: 'space' },
    { name: 'Keep a dropped shape out of a frame', shortcut: 'space' }
];

const GROUPS: { title: string; categories: string[] }[] = [
    { title: 'Edit', categories: ['tools', 'shapes', 'history', 'clipboard'] },
    { title: 'Arrange', categories: ['align', 'arrange', 'space', 'groups'] },
    { title: 'Layers and visibility', categories: ['layers', 'visibility'] },
    { title: 'Canvas and document', categories: [] }
];

const withKeys = (items: { name: string; shortcut?: string }[]) =>
    items.flatMap(({ name, shortcut }) => (shortcut ? [{ name, shortcut }] : []));

function groups(): { title: string; items: Item[] }[] {
    const commands = getCommands().filter((command) => !command.keysOnly);
    const known = GROUPS.flatMap(({ categories }) => categories);

    return [
        { title: 'Tools', items: withKeys(getTools()) },
        ...GROUPS.map(({ title, categories }) => ({
            title,
            items: withKeys(
                commands.filter(({ category }) =>
                    categories.length > 0
                        ? categories.includes(category)
                        : !known.includes(category)
                )
            )
        })),
        { title: 'While dragging', items: HELD }
    ];
}

/** Every shortcut, by what it is for, with a search. */
const ShortcutList: FC = () => {
    const { showShortcuts } = useActions();
    const [query, setQuery] = useState('');
    const mac = usesCommandKey();
    const wanted = query.trim().toLowerCase();
    const found = groups()
        .map(({ title, items }) => ({
            title,
            items: items.filter(({ name }) => name.toLowerCase().includes(wanted))
        }))
        .filter(({ items }) => items.length > 0);

    return (
        <Dialog title="Keyboard shortcuts" visible wide onClose={() => showShortcuts(false)}>
            <Field
                label="Search shortcuts"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
            />
            <div className={styles.groups}>
                <div className={styles.columns}>
                    {found.map(({ title, items }) => (
                        <section key={title} aria-label={title}>
                            <h3>{title}</h3>
                            <dl>
                                {items.map(({ name, shortcut }) => (
                                    <div key={name}>
                                        <dt>{name}</dt>
                                        <dd>
                                            <kbd>{shortcutLabel(shortcut, mac)}</kbd>
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                        </section>
                    ))}
                </div>
                {found.length === 0 && <p>No shortcut matches “{query.trim()}”.</p>}
            </div>
        </Dialog>
    );
};

export default ShortcutList;
