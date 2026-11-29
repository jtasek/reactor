import React, { FC } from 'react';
import { useActions, usePlacedCommands, useCommandsEnabled } from 'src/app/hooks';
import { ItemMenu, commandAction } from '../ItemMenu';
import styles from './styles.css';

const ROWS = [
    { category: 'align', name: 'Align' },
    { category: 'space', name: 'Space' }
];

const SECTION_CATEGORIES = new Set(ROWS.map(({ category }) => category));

/**
 * The align and space commands, for two selected items or more: when Align can
 * run. Read from the commands' availability, not the items, so a press does not
 * place every selected item again here.
 */
export const AlignSection: FC = () => {
    const commands = usePlacedCommands('inspector').filter(({ category }) =>
        SECTION_CATEGORIES.has(category)
    );
    const enabled = useCommandsEnabled(commands);
    const { runCommand } = useActions();

    if (!commands.some((command, index) => command.category === 'align' && enabled[index])) {
        return null;
    }

    return (
        <section className={styles.align} aria-label="Align">
            <h3 className={styles.heading}>Align</h3>
            {ROWS.map(({ category, name }) => (
                <div key={category} className={styles.alignRow}>
                    <ItemMenu
                        itemName={name}
                        actions={commands.flatMap((command, index) =>
                            command.category === category
                                ? [
                                      commandAction(
                                          command,
                                          () => runCommand(command),
                                          !enabled[index]
                                      )
                                  ]
                                : []
                        )}
                    />
                </div>
            ))}
        </section>
    );
};
