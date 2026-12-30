import React, { FC } from 'react';

import styles from './styles.css';
import { useCameraScale } from 'src/app/hooks';
import type { Box, ShapeInput } from 'src/app/types';
import { getShapeBounds } from 'src/app/utils';

/** How far below a box its size label sits, in screen pixels. */
const LABEL_OFFSET = 20;

/** A box's size, below its middle and equally large at every zoom. */
export const BoxLabel: FC<{ box: Box }> = ({ box }) => {
    const scale = useCameraScale();
    const x = box.topLeft.x + box.width / 2;
    const y = box.bottomRight.y + LABEL_OFFSET / scale;

    return (
        <text
            data-size-label
            className={styles.label}
            transform={`translate(${x} ${y}) scale(${1 / scale})`}
            textAnchor="middle"
        >
            {`${Math.round(box.width)} x ${Math.round(box.height)}`}
        </text>
    );
};

export const Label: FC<{ shape: ShapeInput }> = ({ shape }) => (
    <BoxLabel box={getShapeBounds(shape)} />
);
