import { useEffect, useMemo, useState } from 'react';
import { previewProposal } from 'src/ai/preview';
import { STALE_REVISION_PROBLEM } from 'src/app/documentRevision';
import { useCurrentDocument, useDocumentRevision } from 'src/app/hooks';
import type { Operation } from 'src/app/operations';
import { untracked } from 'src/app/untracked';
import { useStore } from 'src/store';

/** How long edits must pause before the draft is built again. */
const PREVIEW_SETTLE_MS = 150;

/**
 * The document's revision once edits to it have paused, so a gesture or a burst
 * of typing builds the draft once rather than on every change.
 */
function useSettledRevision(documentId: string) {
    const store = useStore();
    const getRevision = useDocumentRevision();
    const [settled, setSettled] = useState(() => getRevision(documentId));

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        let seen = getRevision(documentId);

        setSettled(seen);

        const stop = store.addMutationListener(() => {
            const revision = getRevision(documentId);

            if (revision !== seen) {
                seen = revision;
                clearTimeout(timer);
                timer = setTimeout(() => setSettled(revision), PREVIEW_SETTLE_MS);
            }
        });

        return () => {
            clearTimeout(timer);
            stop();
        };
    }, [store, getRevision, documentId]);

    return settled;
}

/**
 * The current document with `operations` applied, or why they no longer apply: the
 * document is past `inspectedRevision`, the one the proposal was made from.
 */
export function useProposalPreview(operations: Operation[], inspectedRevision?: string) {
    // Only the document's identity is tracked here; its edits arrive through the settled revision.
    const document = useCurrentDocument();
    const getRevision = useDocumentRevision();
    const settled = useSettledRevision(document.id);

    return useMemo(
        () =>
            inspectedRevision !== undefined && inspectedRevision !== getRevision(document.id)
                ? { valid: false as const, problem: STALE_REVISION_PROBLEM }
                : previewProposal(untracked(document), operations),
        // `settled` stands for the document's contents, which are read untracked.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [document, operations, inspectedRevision, getRevision, settled]
    );
}
