import { useScreenSourceGroup } from 'src/app/frameHooks';
import type { ContainerStates } from 'src/app/containerState';
import { hasLayoutOffset } from 'src/app/frameLayout';
import type { GroupFrame } from 'src/app/membership';
import type { ResizeHandlerType } from 'src/app/types';
import { useGroupFrames, useHoveredGroupsIds } from 'src/app/selectionHooks';
import { useAppState } from 'src/app/hooks';
import { useSettled } from 'src/app/shapeState';
import React, { FC, memo } from 'react';
import styles from './styles.css';
import { Handles } from '../Selectable/Resizable';
import {
    useGesture,
    useGroupFrame,
    useGroupLocked,
    useContainerStates,
    useSelectedGroupsIds
} from 'src/app/hooks';
import { boxCenter } from 'src/app/utils';

interface Props {
    groupId: string;
}

interface SelectionProps extends Props {
    states?: ContainerStates;
    /** The handle a resize of this group holds. */
    activeHandle?: ResizeHandlerType;
    /** Whether this group is being turned. */
    rotateActive: boolean;
}

/** A selected group's box and handles, turned with the group. */
const GroupSelection: FC<SelectionProps> = memo(function GroupSelection({
    groupId,
    states,
    activeHandle,
    rotateActive
}) {
    const source = useScreenSourceGroup(groupId);
    const frame = useGroupFrame(groupId, states);
    const locked = useGroupLocked(groupId, states);
    const inLayout = useAppState((state) =>
        hasLayoutOffset(
            state.currentDocument,
            state.currentDocument.groups[groupId]?.shapesIds ?? []
        )
    );

    if (!frame || source) {
        return null;
    }

    const { box, rotation } = frame;
    const center = boxCenter(box);

    return (
        <g transform={rotation ? `rotate(${rotation} ${center.x} ${center.y})` : undefined}>
            <rect
                className={styles.groupSelection}
                x={box.topLeft.x}
                y={box.topLeft.y}
                width={box.width}
                height={box.height}
            />
            {/* A locked group, or one with a locked shape, cannot be resized or rotated. */}
            {!locked && !inLayout && (
                <Handles
                    box={box}
                    rotation={rotation}
                    owner={{ groupId }}
                    activeHandle={activeHandle}
                    rotateActive={rotateActive}
                />
            )}
        </g>
    );
});

/** The box of a group the pointer is over, turned with the group. */
const GroupHighlight: FC<Props & { frame: GroupFrame }> = ({ groupId, frame }) => {
    const source = useScreenSourceGroup(groupId);

    if (source) {
        return null;
    }

    const { box, rotation } = frame;
    const center = boxCenter(box);

    return (
        <rect
            className={styles.groupHighlight}
            transform={rotation ? `rotate(${rotation} ${center.x} ${center.y})` : undefined}
            x={box.topLeft.x}
            y={box.topLeft.y}
            width={box.width}
            height={box.height}
        />
    );
};

/**
 * The boxes of the groups under the pointer. On its own, so a pointer move
 * renders only this, not the selected groups too.
 */
const GroupHighlights: FC = () => {
    const frames = useGroupFrames();
    const hoveredIds = useHoveredGroupsIds(frames);

    return hoveredIds.map((groupId) => {
        const frame = frames?.[groupId];

        return frame && <GroupHighlight key={groupId} groupId={groupId} frame={frame} />;
    });
};

interface ActiveGroups {
    /** The group a resize holds, and by which handle. */
    resizedId?: string;
    handle?: ResizeHandlerType;
    /** The group being turned. */
    turnedId?: string;
}

/** Reads the container states once for all selected groups. */
const SelectedGroupsList: FC<ActiveGroups> = memo(function SelectedGroupsList({
    resizedId,
    handle,
    turnedId
}) {
    const groupsIds = useSelectedGroupsIds();
    const states = useSettled(useContainerStates());

    return groupsIds.map((groupId) => (
        <GroupSelection
            key={groupId}
            groupId={groupId}
            states={states}
            activeHandle={groupId === resizedId ? handle : undefined}
            rotateActive={groupId === turnedId}
        />
    ));
});

/**
 * Reads the gesture apart from the selected groups, so a press that resizes or
 * turns no group renders none of them.
 */
const SelectedGroups: FC = () => {
    const gesture = useGesture();

    return (
        <SelectedGroupsList
            resizedId={gesture.kind === 'resizingGroup' ? gesture.groupId : undefined}
            handle={gesture.kind === 'resizingGroup' ? gesture.handle : undefined}
            turnedId={gesture.kind === 'rotatingGroup' ? gesture.groupId : undefined}
        />
    );
};

/** The boxes and handles of the selected groups, and the boxes of those under the pointer. */
export const GroupSelections: FC = () => (
    <g id="group-selections">
        <GroupHighlights />
        <SelectedGroups />
    </g>
);
