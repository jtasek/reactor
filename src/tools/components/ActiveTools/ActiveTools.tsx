import React, { FC } from 'react';
import { useActiveToolsIds } from 'src/app/hooks';
import styles from '../../styles.css';
import { Tool } from './Tool';

export const ActiveTools: FC = () => {
    const activeToolsIds = useActiveToolsIds();

    return (
        <g id="tools" className={styles.draft}>
            {activeToolsIds.map((toolId: string) => (
                <Tool key={toolId} toolId={toolId} />
            ))}
        </g>
    );
};
