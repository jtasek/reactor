import React, { FC, useId } from 'react';
import styles from './styles.css';
import { Command } from 'src/app/types';
import { Icon } from '../Icon';
import { useActions, useCommandEnabled, useCommandOn } from 'src/app/hooks';
import { shortcutKeys, usesCommandKey } from './shortcutLabel';

export interface Props {
    command: Command;
    wrapped: boolean;
    onHover: (command: Command | undefined) => void;
    onFocus: (command: Command | undefined) => void;
}

export const CommandBarButton: FC<Props> = ({ command, wrapped, onHover, onFocus }) => {
    const { runCommand } = useActions();
    const enabled = useCommandEnabled(command);
    const on = useCommandOn(command);
    const descriptionId = useId();

    return (
        <li
            className={styles.commandBarButton}
            data-command={command.id}
            data-wrapped={wrapped || undefined}
            data-disabled={!enabled}
            data-on={on || undefined}
            onMouseEnter={() => onHover(command)}
        >
            <button
                type="button"
                disabled={!enabled}
                title={command.name}
                aria-label={command.name}
                aria-pressed={command.isOn ? on : undefined}
                aria-describedby={command.description ? descriptionId : undefined}
                aria-keyshortcuts={
                    command.shortcut ? shortcutKeys(command.shortcut, usesCommandKey()) : undefined
                }
                onFocus={() => onFocus(command)}
                onBlur={() => onFocus(undefined)}
                onClick={() => runCommand(command)}
            >
                <Icon icon={command.icon} />
            </button>
            {command.description && (
                <span id={descriptionId} hidden>
                    {command.description}
                </span>
            )}
        </li>
    );
};
