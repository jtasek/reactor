import React, { FC } from 'react';
import type { Camera } from 'src/app/types';
import type { UI } from 'src/ui/types';

import styles from './styles.css';

/**
 * A grid tile's path: one line across its middle each way. Lines sit in the
 * middle so each is drawn whole and centred on its canvas position, as the
 * rulers' marks and the guides are. A line along a tile's edge would lose the
 * half of its stroke outside the tile and look shifted off its position.
 */
function getGridPath(width: number, height: number) {
    return `M ${width / 2} 0 V ${height} M 0 ${height / 2} H ${width}`;
}

export interface Props {
    id: string;
    camera: Camera;
    grid: UI['grid'];
}

const DOT_MIN_SPACING_PX = 12;
const DOT_RADIUS = 0.9;
const DOT_OPACITY = 0.22;

export const Grid: FC<Props> = ({ id, grid, camera }) => {
    const smallGridHeight = grid.height * camera.scale;
    const smallGridWidth = grid.width * camera.scale;

    if (smallGridWidth <= 0 || smallGridHeight <= 0) {
        return null;
    }

    // Thin dots at low zoom while keeping them on grid intersections.
    const stride = grid.lines
        ? grid.factor
        : Math.ceil(DOT_MIN_SPACING_PX / Math.min(smallGridHeight, smallGridWidth));
    const gridWidth = smallGridWidth * stride;
    const gridHeight = smallGridHeight * stride;

    // Pattern ids must be unique per instance (canvas vs minimap) so `url(#…)`
    // references never resolve to the other instance's pattern.
    const gridId = `${id}-grid`;
    const smallGridId = grid.lines ? `${id}-small` : '';

    // Center both patterns on the canvas origin so they line up with rulers.
    const transform = `translate(${camera.position.x - gridWidth / 2}, ${camera.position.y - gridHeight / 2})`;

    return (
        <g>
            <defs>
                {grid.lines && (
                    <pattern
                        id={smallGridId}
                        x={(gridWidth - smallGridWidth) / 2}
                        y={(gridHeight - smallGridHeight) / 2}
                        width={smallGridWidth}
                        height={smallGridHeight}
                        patternUnits="userSpaceOnUse"
                    >
                        <path
                            d={getGridPath(smallGridWidth, smallGridHeight)}
                            className={styles['grid-lines-small']}
                        />
                    </pattern>
                )}
                <pattern
                    id={gridId}
                    width={gridWidth}
                    height={gridHeight}
                    patternUnits="userSpaceOnUse"
                    patternTransform={transform}
                >
                    {grid.lines ? (
                        <>
                            <rect
                                width={gridWidth}
                                height={gridHeight}
                                fill={`url(#${smallGridId})`}
                            />
                            <path
                                d={getGridPath(gridWidth, gridHeight)}
                                className={styles['grid-lines-large']}
                            />
                        </>
                    ) : (
                        <circle
                            cx={gridWidth / 2}
                            cy={gridHeight / 2}
                            r={DOT_RADIUS}
                            fill="currentColor"
                            opacity={DOT_OPACITY}
                        />
                    )}
                </pattern>
            </defs>
            <rect className={styles.grid} fill={`url(#${gridId})`} />
        </g>
    );
};
