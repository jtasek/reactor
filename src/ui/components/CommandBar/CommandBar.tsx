import React, { CSSProperties, FC, Fragment, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { useActions, useCommandsEnabled, useControls, usePlacedCommands } from 'src/app/hooks';
import { RULER_SIZE_PX } from 'src/app/rulers';
import type { Command } from 'src/app/types';
import { shortcutLabel, usesCommandKey } from './shortcutLabel';

import { CommandBarDelimiter } from './CommandBarDelimiter';
import { CommandBarGroup } from './CommandBarGroup';
import { ComponentNavigation } from './ComponentNavigation';
import { Icon } from '../Icon';
import { ExplorerMenu, type ExplorerMenuItem } from '../Explorer/ExplorerMenu';
import styles from './styles.css';
import { DOCK_GEOMETRY_STYLE } from '../PanelLayout/geometry';

function groupCommands(commands: Command[]): Record<string, Command[]> {
    return commands.reduce(
        (result, command) => {
            if (result[command.category]) {
                result[command.category].push(command);
            } else {
                result[command.category] = [command];
            }
            return result;
        },
        {} as Record<string, Command[]>
    );
}

/** The ids of the commands in `list` that wrapped below its first row. */
function wrappedCommands(list: HTMLUListElement) {
    const buttons = [...list.querySelectorAll<HTMLElement>('[data-command]')];
    const top = buttons[0]?.offsetTop ?? 0;

    return buttons
        .filter((button) => button.offsetTop > top)
        .map((button) => button.dataset.command!);
}

/** The commands that don't fit on the bar, by category, for its More menu. */
const OverflowMenu: FC<{ commands: Command[] }> = ({ commands }) => {
    const { runCommand } = useActions();
    const enabled = useCommandsEnabled(commands);
    const button = useRef<HTMLButtonElement>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number }>();
    const mac = usesCommandKey();
    const items = commands.flatMap((command, index): ExplorerMenuItem[] => [
        ...(index > 0 && command.category !== commands[index - 1].category
            ? (['separator'] as const)
            : []),
        {
            id: command.id,
            label: command.name,
            icon: command.icon,
            disabled: !enabled[index],
            detail: command.shortcut && shortcutLabel(command.shortcut, mac),
            onRun: () => runCommand(command)
        }
    ]);

    return (
        <div className={styles.commandBarButton}>
            <button
                ref={button}
                type="button"
                aria-label="More commands"
                title="More commands"
                aria-haspopup="menu"
                aria-expanded={!!menuAt}
                onClick={() => {
                    const box = button.current?.parentElement?.getBoundingClientRect();

                    setMenuAt(menuAt || !box ? undefined : { x: box.left, y: box.bottom + 8 });
                }}
            >
                <Icon icon={{ component: ChevronDown, size: 18 }} />
            </button>
            {menuAt && (
                <ExplorerMenu
                    label="More commands"
                    position={menuAt}
                    items={items}
                    anchor={button.current}
                    onClose={() => setMenuAt(undefined)}
                />
            )}
        </div>
    );
};

export const CommandBar: FC = () => {
    const commands = usePlacedCommands('commandBar');
    const { rulers } = useControls();
    const list = useRef<HTMLUListElement>(null);
    const [wrapped, setWrapped] = useState<string[]>([]);
    const [hovered, setHovered] = useState<Command>();
    const [focused, setFocused] = useState<Command>();
    const shown = hovered ?? focused;
    const description = shown?.description;
    const shortcut = shown?.shortcut;
    const groupProps = { onHover: setHovered, onFocus: setFocused, wrapped };

    useLayoutEffect(() => {
        const node = list.current;

        if (!node) {
            return;
        }

        const observer = new ResizeObserver(() => {
            const next = wrappedCommands(node);

            setWrapped((current) => (current.join() === next.join() ? current : next));
        });

        observer.observe(node);

        return () => observer.disconnect();
        // The list is there once there are commands; a render brings a new array of the same.
    }, [commands.length]);

    if (commands.length === 0) {
        return null;
    }

    const groups = Object.entries(groupCommands(commands));
    const last = groups.pop();

    if (!last || !groups) {
        return null;
    }

    return (
        <div
            className={styles.container}
            style={
                {
                    ...DOCK_GEOMETRY_STYLE,
                    // Below the top ruler while it is shown, so it does not cover the ruler.
                    '--ruler-size': rulers.visible ? `${RULER_SIZE_PX}px` : undefined
                } as CSSProperties
            }
        >
            <ComponentNavigation />
            <div className={styles.commandBar}>
                <ul
                    ref={list}
                    className={styles.commands}
                    aria-label="Commands"
                    onMouseLeave={() => setHovered(undefined)}
                >
                    {groups.map(([key, value]) => (
                        <Fragment key={key}>
                            <CommandBarGroup commands={value} {...groupProps} />
                            <CommandBarDelimiter />
                        </Fragment>
                    ))}
                    <CommandBarGroup commands={last[1]} {...groupProps} />
                </ul>
                {wrapped.length > 0 && (
                    <OverflowMenu
                        commands={commands.filter((command) => wrapped.includes(command.id))}
                    />
                )}
            </div>
            {/* Each button says its own description; this repeats it for the eye. */}
            <p className={styles.info} data-cy="command-info" aria-hidden="true">
                {description}
                {description && shortcut && (
                    <kbd className={styles.shortcut}>
                        {shortcutLabel(shortcut, usesCommandKey())}
                    </kbd>
                )}
            </p>
        </div>
    );
};
