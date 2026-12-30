import React, { FC } from 'react';

import styles from './styles.css';
import { useCameraScale } from 'src/app/hooks';
import { ShapeInput } from 'src/app/types';
import { getShapeBounds } from 'src/app/utils';

/** How far below a box its size label sits, in screen pixels. */
export const LABEL_OFFSET = 20;

interface Props {
    shape: ShapeInput;
}
export const Label: FC<Props> = ({ shape }) => {
    const scale = useCameraScale();
    const box = getShapeBounds(shape);

    const middleBottom = {
        x: box.bottomRight.x - box.width / 2,
        y: box.bottomRight.y + LABEL_OFFSET / scale
    };
    const width = Math.round(box.width);
    const height = Math.round(box.height);

    return (
        <text
            data-size-label
            className={styles.label}
            transform={`translate(${middleBottom.x} ${middleBottom.y}) scale(${1 / scale})`}
            textAnchor="middle"
        >
            {`${width} x ${height}`}
        </text>
    );
};
