import React, { FC, memo, useRef } from 'react';

import { GuideInspector } from './GuideInspector';
import { FrameInspector } from './FrameInspector';
import { useSelectedFrameId } from 'src/app/frameHooks';
import { Inspector } from './Inspector';
import { useActions, useAppState, useGestureInProgress } from 'src/app/hooks';
import { useSelectedShapesProperties } from 'src/app/selectionHooks';
import { useSelectedVariables, useTextTemplateProblems, useVariables } from 'src/app/variableHooks';
import { selectionIdentity, type SelectionIdentity } from '../selectionIdentity';
import { isGuideSelected } from 'src/app/session';
import { untracked } from 'src/app/untracked';

const cannotShow = (names: string[]) => `Cannot show ${names.join(', ')}`;

/** How many gestures have ended while mounted: a press starting one leaves it the same. */
const useGestureEnds = () => {
    const inGesture = useGestureInProgress();
    const ends = useRef({ inGesture, count: 0 });

    if (ends.current.inGesture !== inGesture) {
        ends.current = { inGesture, count: ends.current.count + (inGesture ? 0 : 1) };
    }

    return ends.current.count;
};

/**
 * The Inspector keeps what it shows while a gesture runs, and shows the gesture's
 * result as it ends. It does not read the gesture itself: with a large selection,
 * drawing it again at every press re-read every selected shape.
 */
export const InspectorContainer: FC = () => <HeldInspector gestureEnds={useGestureEnds()} />;

const HeldInspector = memo(function HeldInspector({ gestureEnds }: { gestureEnds: number }) {
    const selectedFrameId = useSelectedFrameId();
    const selectedGuideId = useAppState((state) =>
        state.ui.guides.visible
            ? Object.values(state.currentDocument.guides).find(
                  (guide) => isGuideSelected(state.session, guide.id) && guide.visible
              )?.id
            : undefined
    );
    const rows = useSelectedShapesProperties(gestureEnds);
    const heldSelection = useRef<{ shapeIds: string[]; identity: SelectionIdentity | null }>({
        shapeIds: [],
        identity: null
    });
    const selection = useAppState((state) => {
        if (untracked(state).events.pointer.gesture.kind !== 'idle') {
            return heldSelection.current;
        }

        const document = state.currentDocument;

        heldSelection.current = {
            shapeIds: [...document.selectedShapesIds],
            identity: selectionIdentity(document, state.session.surfaceSelected)
        };

        return heldSelection.current;
    });
    const variables = useVariables();
    const bound = useSelectedVariables();
    const problems = useTextTemplateProblems();
    const { bindProperty, setShapesProperty, unbindProperty } = useActions();

    if (selectedGuideId) {
        return <GuideInspector key={selectedGuideId} id={selectedGuideId} />;
    }

    if (selectedFrameId) {
        return <FrameInspector key={selectedFrameId} id={selectedFrameId} />;
    }

    return (
        <Inspector
            rows={rows}
            shapeIds={selection.shapeIds}
            identity={selection.identity}
            onChange={(shapeIds, key, value) => setShapesProperty({ shapeIds, key, value })}
            variables={variables}
            bound={bound}
            notes={problems.length > 0 ? { text: cannotShow(problems) } : {}}
            onBind={(shapeIds, key, variableId) => bindProperty({ shapeIds, key, variableId })}
            onUnbind={(shapeIds, key) => unbindProperty({ shapeIds, key })}
        />
    );
});
