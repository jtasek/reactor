import { Sparkles } from 'lucide-react';
import React, { FC } from 'react';
import { aiOffered } from 'src/app/aiAccess';
import { renderedFrame } from 'src/app/frameLayout';
import { useActions, useAppState } from 'src/app/hooks';
import { selectionButtons } from 'src/app/selectionMenu';
import type { Size } from 'src/app/types';
import { rectToBox } from 'src/app/utils';
import { takesEditorInput } from 'src/events/input';
import styles from './styles.css';

interface Props {
    position?: { left: number; top: number };
    viewport: Size;
}

/**
 * A button by the selected object that opens the AI bar over the canvas, shown while AI is
 * offered, nothing is being dragged and the chat is closed.
 */
export const AiSelectionButton: FC<Props> = ({ position, viewport }) => {
    const { requestAiEdit } = useActions();
    const place = useAppState((state) => {
        const document = state.currentDocument;

        if (
            !aiOffered(state) ||
            !takesEditorInput(state) ||
            document.locked ||
            state.aiEditDocumentId === state.currentDocumentId ||
            state.events.pointer.dragging
        ) {
            return null;
        }

        if (position) {
            return position;
        }

        const id = document.selectedFrameId;

        if (!id || !document.frames[id]) {
            return null;
        }

        const frame = renderedFrame(document, id);
        const box = rectToBox({ ...frame.position, ...frame.size });

        return selectionButtons({ box, rotation: 0 }, document.camera, viewport).ai;
    });

    if (!place) {
        return null;
    }

    return (
        <button
            type="button"
            className={styles.selectionButton}
            aria-label="Ask AI about the selection"
            title="Ask AI about the selection"
            style={place}
            onClick={() => requestAiEdit('bar')}
        >
            <Sparkles aria-hidden="true" size={15} strokeWidth={1.75} />
        </button>
    );
};
