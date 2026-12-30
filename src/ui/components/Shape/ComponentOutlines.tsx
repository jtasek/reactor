import React, { FC } from 'react';
import { useCanvasComponentFrame } from 'src/app/frameHooks';
import { useCameraScale, useGesture } from 'src/app/hooks';
import {
    useComponent,
    useComponentLocked,
    useHoveredComponentsIds,
    useSelectedComponentsIds
} from 'src/app/componentHooks';
import { boxCenter } from 'src/app/utils';
import { Handles } from '../Selectable/Resizable';
import styles from './componentSelection.css';

/** How far above a component's box its name sits, in screen pixels. */
const NAME_OFFSET = 6;

const ComponentSelection: FC<{ componentId: string; selected: boolean }> = ({
    componentId,
    selected
}) => {
    const component = useComponent(componentId);
    const { frame, split } = useCanvasComponentFrame(componentId);
    const locked = useComponentLocked(componentId);
    const gesture = useGesture();
    const scale = useCameraScale();

    if (!frame) {
        return null;
    }
    const { box, rotation } = frame;
    const center = boxCenter(box);
    const activeHandle =
        gesture.kind === 'resizingComponent' && gesture.componentId === componentId
            ? gesture.handle
            : undefined;
    const rotateActive =
        gesture.kind === 'rotatingComponent' && gesture.componentId === componentId;

    return (
        <g
            data-component-selection={componentId}
            transform={`rotate(${rotation} ${center.x} ${center.y})`}
        >
            <rect
                className={selected ? styles.selected : styles.highlight}
                x={box.topLeft.x}
                y={box.topLeft.y}
                width={box.width}
                height={box.height}
            />
            {!selected && (
                <text
                    className={styles.label}
                    transform={`translate(${box.topLeft.x} ${box.topLeft.y - NAME_OFFSET / scale}) scale(${1 / scale})`}
                >
                    {component.name}
                </text>
            )}
            {selected && !locked && !split && (
                <Handles
                    box={box}
                    rotation={rotation}
                    owner={{ componentId }}
                    activeHandle={activeHandle}
                    rotateActive={rotateActive}
                />
            )}
        </g>
    );
};

/** One bounding box and handle set per component, rather than one per source member. */
export const ComponentOutlines: FC = () => {
    const selectedIds = useSelectedComponentsIds();
    const hoveredIds = useHoveredComponentsIds();

    return (
        <g id="component-selections">
            {hoveredIds.map((componentId) => (
                <ComponentSelection key={componentId} componentId={componentId} selected={false} />
            ))}
            {selectedIds.map((componentId) => (
                <ComponentSelection key={componentId} componentId={componentId} selected />
            ))}
        </g>
    );
};
