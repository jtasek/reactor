import { Action, ActionWithParam, Application, Guide } from '../types';
import { isReadOnly } from '../documentAccess';
import type { Orientation } from '../types';
import { createGuide } from '../factories';
import { clearSelectedGuides } from '../session';

const getGuide = ({ currentDocument }: Application, guideId: string) => {
    const guide = currentDocument.guides[guideId];

    if (!guide) {
        throw new Error(`Guide ${guideId} not found`);
    }

    return guide;
};

const setGuide = ({ currentDocument }: Application, guide: Guide) => {
    if (currentDocument) {
        currentDocument.guides[guide.id] = guide;
    }
};

const deleteGuide = ({ currentDocument }: Application, guideId: string) =>
    delete currentDocument.guides[guideId];

export const addGuide: ActionWithParam<Partial<Guide>> = ({ state }, options) => {
    if (state.currentDocument.locked) {
        return;
    }
    const guide = createGuide(options);

    setGuide(state, guide);
};

export const removeGuide: ActionWithParam<string> = ({ state }, guideId) => {
    const guide = state.currentDocument.guides[guideId];
    if (!guide || guide.locked || state.currentDocument.locked) {
        return;
    }
    deleteGuide(state, guideId);
    delete state.session.selectedGuideIds[guideId];
};

/** Selects one guide, replacing the canvas selection. */
export const selectGuide: ActionWithParam<string> = ({ state, actions }, guideId) => {
    const guide = state.currentDocument.guides[guideId];
    if (!guide?.visible || !state.ui.guides.visible) {
        return;
    }
    actions.unselectShapes();
    state.enteredGroupId = null;
    state.session.selectedGuideIds[guideId] = true;
};

export const unselectGuides: Action = ({ state }) => {
    clearSelectedGuides(state.session);
};

export const removeSelectedGuides: Action = ({ state, actions }) => {
    if (!state.ui.guides.visible || state.currentDocument.locked) {
        return;
    }
    Object.keys(state.session.selectedGuideIds).forEach((id) => {
        const guide = state.currentDocument.guides[id];
        if (!guide || !guide.visible || guide.locked) {
            return;
        }
        actions.removeGuide(guide.id);
    });
};

export const lockGuide: ActionWithParam<string> = ({ state }, guideId) => {
    const guide = getGuide(state, guideId);

    guide.locked = true;
};

export const hideGuide: ActionWithParam<string> = ({ state }, guideId) => {
    const guide = getGuide(state, guideId);

    guide.visible = false;
};

export const updateGuide: ActionWithParam<Partial<Guide> & { id: string }> = (
    { state },
    options
) => {
    const guide = getGuide(state, options.id);

    if (guide.locked || state.currentDocument.locked) {
        return;
    }

    setGuide(state, { ...guide, ...options });
};

export const setGuideDragActive: ActionWithParam<boolean> = ({ state }, active) => {
    state.guideDragActive = active;
};

type GuideEdit = { id: string } & (
    | { kind: 'position'; orientation: Orientation; value: number }
    | { kind: 'orientation'; value: Orientation }
    | { kind: 'name'; value: string }
    | { kind: 'locked'; value: boolean }
    | { kind: 'delete' }
);

/** Inspector commits are validated and independent undo steps; stored guide geometry stays compatible. */
export const editGuide: ActionWithParam<GuideEdit> = ({ state, actions, effects }, edit) => {
    const document = state.currentDocument;
    const guide = document.guides[edit.id];
    if (
        !guide ||
        isReadOnly(state) ||
        document.locked ||
        state.guideDragActive ||
        state.events.pointer.gesture.kind !== 'idle' ||
        (guide.locked && edit.kind !== 'locked')
    ) {
        return;
    }
    const axis = guide.orientation === 'vertical' ? 'x' : 'y';
    if (
        edit.kind === 'position' &&
        (!Number.isFinite(edit.value) ||
            edit.orientation !== guide.orientation ||
            edit.value === guide.position[axis])
    ) {
        return;
    }
    if (
        edit.kind === 'orientation' &&
        (!['horizontal', 'vertical'].includes(edit.value) || edit.value === guide.orientation)
    ) {
        return;
    }
    if (edit.kind === 'name' && (!edit.value.trim() || edit.value.trim() === guide.name)) {
        return;
    }
    if (edit.kind === 'locked' && edit.value === guide.locked) {
        return;
    }
    effects.collaboration.startBatch(document.id, { kind: 'person' });
    switch (edit.kind) {
        case 'position':
            guide.position[axis] = edit.value;
            break;
        case 'orientation': {
            const position = guide.position[axis];
            guide.orientation = edit.value;
            guide.position[edit.value === 'vertical' ? 'x' : 'y'] = position;
            break;
        }
        case 'name':
            guide.name = edit.value.trim();
            break;
        case 'locked':
            guide.locked = edit.value;
            break;
        case 'delete':
            actions.removeGuide(guide.id);
    }
};
