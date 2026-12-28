import { snapshot as json } from 'src/store';
import type { Context } from './index';
import type { Document } from './types';
import { inDrawingOrder } from './drawOrder';
import { frameParents } from './frameState';
import type { EntityChanges } from './services/collaboration';
import { untracked } from './untracked';
import { COLLECTIONS, type Collection } from './services/documentStorage';

/** One line over the canvas about something that just happened, with a way back. */
export type Notice = { documentId: string } & (
    | { kind: 'moved'; text: string }
    /** What another person deleted while it was selected here. */
    | { kind: 'deleted'; name: string; entities: [Collection, string, object][] }
);

const removedFrom = (document: Document, entities: EntityChanges) =>
    COLLECTIONS.flatMap((collection) => {
        const table: Record<string, object> = untracked(document)[collection];

        return Object.entries(entities[collection]).flatMap(
            ([id, change]): [Collection, string, object][] =>
                change === null && Object.hasOwn(table, id)
                    ? [[collection, id, json(table[id])]]
                    : []
        );
    });

/** Tells of what another person is about to delete, when it is selected or dragged here. */
export function noticeDeletion({ state }: Pick<Context, 'state'>, entities: EntityChanges) {
    const document = state.currentDocument;
    const { gesture } = state.events.pointer;
    const removed = removedFrom(document, entities);
    const shapes = removed.flatMap(([collection, id]) => (collection === 'shapes' ? [id] : []));
    const frames = removed.flatMap(([collection, id]) => (collection === 'frames' ? [id] : []));
    const held = (id: string) =>
        document.shapes[id].selected || ('shapes' in gesture && Object.hasOwn(gesture.shapes, id));

    if (!shapes.some(held) && !frames.includes(document.selectedFrameId ?? '')) {
        return;
    }

    const parents = frameParents(document.frames);
    const root = frames.find((id) => !frames.includes(parents.get(id) ?? ''));
    const name =
        root !== undefined
            ? document.frames[root].name
            : shapes.length === 1
              ? document.shapes[shapes[0]].name
              : `${shapes.length} shapes`;

    state.session.notice = { documentId: document.id, kind: 'deleted', name, entities: removed };
}

/** Undoes what the notice tells of: this person's own move, or another's deletion. */
export function takeBack({ state, effects }: Pick<Context, 'state' | 'effects'>) {
    const notice = state.session.notice;
    const document = state.currentDocument;
    state.session.notice = null;

    if (notice?.documentId !== document.id || document.locked) {
        return;
    }

    if (notice.kind === 'moved') {
        effects.collaboration.undo(document.id);

        return;
    }

    for (const [collection, id, entity] of json(notice.entities)) {
        const table: Record<string, object> = document[collection];

        if (!Object.hasOwn(table, id)) {
            table[id] = 'selected' in entity ? { ...entity, selected: false } : entity;
        }
    }

    document.shapesIds = inDrawingOrder(document.shapes);
}
