import React, { FC, ReactNode } from 'react';
import { STATUS_BAR_STYLE } from '../PanelLayout/geometry';
import styles from './styles.css';

export const StatusBar: FC<{ children?: ReactNode }> = ({ children }) => (
    <div className={styles.statusBar} style={STATUS_BAR_STYLE}>
        {children}
    </div>
);
