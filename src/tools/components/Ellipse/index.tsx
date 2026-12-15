import { Label } from 'src/ui/components/Label';
import { Ellipse as EllipseIcon } from 'lucide-react';
import React, { FC } from 'react';

import styles from '../../styles.css';
import type { Command, Point, Size } from 'src/app/types';
import type { Tool } from 'src/tools/types';
import { Pointer } from 'src/events/types';
import { useAppState, usePointer } from 'src/app/hooks';
import { drawnDrag } from '../../equalSides';
import { Context } from 'src/app';

/**
 * Draws an ellipse based on input coords and size

<ellipse 
    cx="the x-axis center of the ellipse"
    cy="the y-axis center of the ellipse"
    rx="the length of the ellipse's radius along the x-axis. Required."
    ry="the length of the ellipse's radius along the y-axis. Required." 
/>
**/

interface Props {
    name?: string;
    position: Point;
    size: Size;
    selected: boolean;
    type: 'ellipse';
}

export const createEllipseProps = ({ topLeft, size }: Pointer, designMode = false): Props => {
    const name = designMode ? 'Ellipse x' : undefined;

    return {
        position: topLeft,
        size,
        name,
        selected: true,
        type: 'ellipse'
    };
};

export const DesignEllipse: FC = () => {
    const pointer = usePointer();
    const shiftKey = useAppState((state) => state.events.keyboard.shiftKey);
    if (!pointer.dragging) {
        return null;
    }

    const props = createEllipseProps(drawnDrag(pointer, shiftKey), true);

    return (
        <>
            <Ellipse {...props} />
            <Label shape={props} />
        </>
    );
};

export const Ellipse: FC<Props> = ({ name, position, size, selected }) => {
    const className = selected ? `${styles.shape} ${styles.selected}` : styles.shape;
    const rx = size.width / 2;
    const ry = size.height / 2;

    return (
        <ellipse
            className={className}
            cx={position.x + rx}
            cy={position.y + ry}
            data-cy={name}
            rx={rx}
            ry={ry}
        />
    );
};

export const EllipseCommand: Command = {
    id: 'ellipse',
    name: 'Ellipse',
    category: 'shapes',
    description: 'Draws an ellipse or circle',
    icon: {
        component: EllipseIcon,
        color: 'rgb(144, 254, 214)',
        size: 24
    },
    regex: /(?<toolCode>ellipse)\((?<cx>\d+),(?<cy>\d+),(?<rx>\d+),(?<ry>\d+)\)/,
    shortcut: 'e',
    canExecute: ({ state }) =>
        state.events.pointer.size.width > 0 || state.events.pointer.size.height > 0,
    execute: ({ actions, state }) => {
        const shape = createEllipseProps(
            drawnDrag(state.events.pointer, state.events.keyboard.shiftKey)
        );

        actions.drawShape(shape);
    },
    shouldDeactivate: function (context: Context): boolean {
        return !context.state.events.pointer.dragging;
    }
};

export const EllipseTool: Tool = {
    ...EllipseCommand,
    component: Ellipse,
    designComponent: DesignEllipse
};
