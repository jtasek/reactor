import React, { FC, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Frame, Ruler } from 'lucide-react';

import { useActions, useCommandsEnabled, useCommandsOn, useControls } from 'src/app/hooks';
import type { Command } from 'src/app/types';
import { PasteCommand, ResetDocumentCommand, UndoCommand } from 'src/commands';
import { shortcutLabel, usesCommandKey } from './shortcutLabel';

import { historyCommands, useSelectionBar, type SelectionType } from './selectionCommands';
import { ObjectTypeSymbol } from '../ObjectTypeSymbol';
import { CommandBarDelimiter } from './CommandBarDelimiter';
import { CommandBarGroup } from './CommandBarGroup';
import { ComponentNavigation } from './ComponentNavigation';
import { Icon } from '../Icon';
import { ExplorerMenu, type ExplorerMenuItem } from '../Explorer/ExplorerMenu';
import styles from './styles.css';
import { dockGeometryStyle } from '../PanelLayout/geometry';

function SelectionSymbol({ type }: { type: SelectionType }) {
    if (type === 'frame') {
        return <Frame size={16} />;
    }

    if (type === 'guide') {
        return <Ruler size={16} />;
    }

    return <ObjectTypeSymbol type={type} size={16} />;
}

/** More always has a slot. Collapse the unused tail of the row after wrapping. */
function measureCommands(list: HTMLUListElement) {
    list.style.maxWidth = '';
    const buttons = [...list.querySelectorAll<HTMLElement>('[data-command]')];

    if (buttons.length === 0) {
        return [];
    }

    const firstTop = buttons[0].offsetTop;
    const wrapped = buttons.filter((button) => button.offsetTop !== firstTop);

    if (wrapped.length > 0) {
        const rowItems = Array.from(list.children).filter(
            (child): child is HTMLElement =>
                child instanceof HTMLElement &&
                child.offsetWidth > 0 &&
                child.offsetTop === firstTop &&
                (child.hasAttribute('data-command') || child.classList.contains(styles.selection))
        );
        const last = rowItems[rowItems.length - 1];

        if (last) {
            const end = last.offsetLeft - list.offsetLeft + last.offsetWidth;

            list.style.maxWidth = `${end + parseFloat(getComputedStyle(last).marginRight)}px`;
        }
    }

    return wrapped.map((button) => button.dataset.command!);
}

/** Shown even while they can't run, as people look for them here. */
const ALWAYS_LISTED: Command[] = [UndoCommand, PasteCommand];

/**
 * The commands that aren't on the bar and can run now, by category, for its More menu.
 * Reset document comes last, in red and with no other command beside it.
 */
const OverflowMenu: FC<{ commands: Command[] }> = ({ commands }) => {
    const { runCommand } = useActions();
    const button = useRef<HTMLButtonElement>(null);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number }>();
    const active = menuAt
        ? [
              ...commands.filter((command) => command !== ResetDocumentCommand),
              ...commands.filter((command) => command === ResetDocumentCommand)
          ]
        : [];
    const enabled = useCommandsEnabled(active);
    const on = useCommandsOn(active);
    const mac = usesCommandKey();
    const listed = active
        .map((command, index) => ({ command, enabled: enabled[index], on: on[index] }))
        .filter((item) => item.enabled || ALWAYS_LISTED.includes(item.command));
    const items = listed.flatMap(({ command, enabled, on }, index): ExplorerMenuItem[] => [
        ...(index > 0 &&
        (command.category !== listed[index - 1].command.category ||
            command === ResetDocumentCommand)
            ? (['separator'] as const)
            : []),
        {
            id: command.id,
            label: command.name,
            icon: command.icon,
            disabled: !enabled,
            danger: command === ResetDocumentCommand,
            ...(command.isOn && { checked: on, toggle: true }),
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
    const { selection, primary, visible, other } = useSelectionBar();
    const layoutKey = visible.map(({ id }) => id).join();
    const { rulers } = useControls();
    const list = useRef<HTMLUListElement>(null);
    const [wrapped, setWrapped] = useState<string[]>([]);
    const wrappedSet = new Set(wrapped);
    const overflow = [...visible.filter(({ id }) => wrappedSet.has(id)), ...other];
    const [hovered, setHovered] = useState<Command>();
    const [focused, setFocused] = useState<Command>();
    const shown = [hovered, focused].find(
        (item) => item && visible.includes(item) && !wrappedSet.has(item.id)
    );
    const description = shown?.description;
    const shortcut = shown?.shortcut;
    const groupProps = { onHover: setHovered, onFocus: setFocused, wrapped };

    useLayoutEffect(() => {
        const node = list.current;

        if (!node) {
            return;
        }

        // Removing a focused command can skip blur. Its hint must not return on reselect.
        setFocused(undefined);
        setHovered(undefined);

        const measure = () => {
            const next = measureCommands(node);

            setWrapped((current) => (current.join() === next.join() ? current : next));
        };

        measure();
        window.addEventListener('resize', measure);

        return () => window.removeEventListener('resize', measure);
    }, [layoutKey, rulers.visible]);

    return (
        <div className={styles.container} style={dockGeometryStyle(rulers.visible)}>
            <ComponentNavigation />
            <div className={styles.commandBar}>
                <ul
                    ref={list}
                    className={styles.commands}
                    aria-label="Commands"
                    onMouseLeave={() => setHovered(undefined)}
                >
                    <CommandBarGroup commands={historyCommands} {...groupProps} />
                    <CommandBarDelimiter />
                    <li className={styles.selection} title={selection.name}>
                        <SelectionSymbol type={selection.type} />
                        <span aria-live="polite">{selection.name}</span>
                    </li>
                    <CommandBarGroup commands={primary} {...groupProps} />
                </ul>
                <OverflowMenu key={layoutKey} commands={overflow} />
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
