import React, { FC, useEffect, useMemo } from 'react';
import { flowDocumentContext } from 'src/ai/context';
import type { Document } from 'src/app/types';
import { AffectedBindings } from './AffectedBindings';
import { CanvasBar, type BarPage } from './CanvasBar';
import type { ProposalView } from './Reply';
import styles from './styles.css';
import { useProposalPreview } from './useProposalPreview';

/** A proposal as Flow draws it: the document as it would be, and the controls it changes. */
export interface FlowPreview {
    document: Document;
    changed: ReadonlySet<string>;
}

const SCOPE = {
    label: 'Flow',
    title: 'Shares the pages, their controls and what each does, and the prototype’s states.',
    whole: true
};

/**
 * The proposal's card on Flow: the board draws the change, so the card lists it and offers
 * Discard and Accept while it applies.
 */
function flowProposal(onPreview: (preview?: FlowPreview) => void): ProposalView {
    return function FlowProposal({ operations, revision, onDiscard, onAccept, children }) {
        const preview = useProposalPreview(operations, revision);

        useEffect(() => {
            if (!preview.valid) {
                return undefined;
            }
            const draft = preview.document;
            // A draft is a plain copy: Flow reads the record lists the store would derive.
            onPreview({
                document: {
                    ...draft,
                    groupsIds: Object.keys(draft.groups),
                    layersIds: Object.keys(draft.layers),
                    componentsIds: Object.keys(draft.components)
                },
                changed: preview.changes.ids
            });

            return () => onPreview(undefined);
        }, [preview]);

        return (
            <>
                {preview.valid && <AffectedBindings bindings={preview.bindings} />}
                <p className={preview.valid ? styles.barPrompt : styles.problem} role="status">
                    {preview.valid
                        ? 'Not applied yet. Changed links and the start page have dashed outlines.'
                        : `This no longer applies: ${preview.problem}`}
                </p>
                {children}
                <div className={styles.actions}>
                    <button type="button" className={styles.button} onClick={onDiscard}>
                        Discard
                    </button>
                    <button
                        type="button"
                        className={styles.button}
                        data-variant="primary"
                        disabled={!preview.valid || operations.length === 0}
                        onClick={onAccept}
                    >
                        Accept
                    </button>
                </div>
            </>
        );
    };
}

/** The canvas bar resting at the foot of Flow, for links and the start page in words. */
export const FlowBar: FC<{
    documentId: string;
    onPreview: (preview?: FlowPreview) => void;
}> = ({ documentId, onPreview }) => {
    const page = useMemo<BarPage>(
        () => ({
            pageScope: 'flow',
            scope: SCOPE,
            context: (document) => flowDocumentContext(document),
            placeholder: 'Describe a link, like “Open Details when I click Continue”',
            proposal: flowProposal(onPreview)
        }),
        [onPreview]
    );

    return <CanvasBar documentId={documentId} page={page} />;
};
