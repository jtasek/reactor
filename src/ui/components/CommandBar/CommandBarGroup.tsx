import React, { FC, useState } from 'react';

import { Command } from 'src/app/types';

import { CommandBarButton } from './CommandBarButton';

export interface Props {
    commands: Command[];
    onHover: (command: Command | undefined) => void;
    onFocus: (command: Command | undefined) => void;
    /** The commands that don't fit on the bar's row, kept in place but hidden. */
    wrapped: string[];
}

export const CommandBarGroup: FC<Props> = ({ commands, onHover, onFocus, wrapped }) => {
    const [activeCommand, setActiveCommand] = useState<string>();

    return (
        <>
            {commands.map((command) => (
                <CommandBarButton
                    active={command.id === activeCommand}
                    command={command}
                    key={command.id}
                    wrapped={wrapped.includes(command.id)}
                    onHover={onHover}
                    onFocus={onFocus}
                    onClick={() => setActiveCommand(command.id)}
                />
            ))}
        </>
    );
};
