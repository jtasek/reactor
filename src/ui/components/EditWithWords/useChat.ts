import { useCallback, useSyncExternalStore } from 'react';
import { chatFor } from 'src/ai/chat';
import type { Send } from 'src/ai/client';
import { ContextError, documentContext } from 'src/ai/context';
import { mcpBridgeFor } from 'src/ai/mcpBridge';
import type { ProposedOperation } from 'src/ai/operations';
import type { Document } from 'src/app/types';
import type { AiScope } from 'src/shared/aiScope';
import {
    useActions,
    useAppState,
    useCurrentDocument,
    useDocumentRevision,
    useSelectedShapesIds
} from 'src/app/hooks';
import { useSelectedFrameId } from 'src/app/frameHooks';
import { authoringKeys } from 'src/app/screenAuthoring';
import { selectionIdentity } from '../selectionIdentity';

/** The local test model, loaded only when the chat uses it. */
const sendToLocalModel: Send = (path, body, signal) =>
    import('src/ai/localModel').then(({ localSend }) => localSend(path, body, signal));

/** What a request shares with AI, named for the chip next to the prompt. */
export interface ChatScope {
    label: string;
    title: string;
    whole: boolean;
}

function useScope(): ChatScope {
    const selected = useSelectedShapesIds();
    const selectedFrameId = useSelectedFrameId();
    const name = useAppState((state) => {
        const document = state.currentDocument;

        if (document.selectedFrameId) {
            return document.frames[document.selectedFrameId]?.name;
        }

        return document.selectedShapesIds.length > 0
            ? selectionIdentity(document)?.name
            : undefined;
    });

    if (selectedFrameId) {
        return {
            label: name ?? 'Selected frame',
            title: 'Shares the page’s designs and sizes, variables, components, data schema and related sample names.',
            whole: false
        };
    }
    if (selected.length > 0) {
        return {
            label: selected.length === 1 ? (name ?? '1 item') : `${selected.length} items`,
            title: 'Shares the selection, its dependencies and related sample names. Unbound instances also share the data schema.',
            whole: false
        };
    }

    return {
        label: 'Whole document',
        title: 'Shares this document. Select items first to share a smaller part.',
        whole: true
    };
}

/** What a page other than the canvas shares, and how its chip names it. */
export interface ChatPage {
    pageScope: AiScope;
    scope: ChatScope;
    /** The one entity Tab completes to, when the page shares part of the data. */
    exampleEntityId?: string;
    context: (document: Document) => object;
}

/** The document's chat, shared by the chat panel, the canvas bar and the bar on Flow. */
export function useChat(documentId: string, page?: ChatPage) {
    const document = useCurrentDocument();
    const { applyOperations, checkOperations } = useActions();
    const getRevision = useDocumentRevision();
    const local = useAppState((state) => state.ai === 'local');
    const chat = chatFor(documentId);
    const { draft, turns, problem } = useSyncExternalStore(chat.subscribe, chat.getSnapshot);
    const canvasScope = useScope();
    const pageScope: AiScope = page?.pageScope ?? 'canvas';
    const scope = page?.scope ?? canvasScope;
    const current = turns.at(-1);
    const pending = current?.status === 'proposing' || current?.status === 'proposed';

    const ask = () => {
        if (pending || !draft.trim()) {
            return false;
        }
        const revision = getRevision(documentId);
        let context: object;

        try {
            context = (page?.context ?? documentContext)(document);
        } catch (error) {
            if (!(error instanceof ContextError)) {
                throw error;
            }
            chat.setProblem(error.message);

            return false;
        }
        void chat.send({
            context,
            scope: pageScope,
            revision,
            reservedKeys: authoringKeys(document),
            send: local ? sendToLocalModel : undefined,
            check: (operations) => checkOperations({ documentId, operations, revision })
        });

        return true;
    };
    const accept = useCallback(
        async (operations: ProposedOperation[]) => {
            if (current?.proposalId) {
                const allowed = await mcpBridgeFor(documentId).canAccept(current.proposalId);
                if (chatFor(documentId) !== chat || chat.getSnapshot().turns.at(-1) !== current) {
                    return false;
                }
                if (!allowed) {
                    return chat.accept(() => ({
                        applied: false,
                        problem:
                            'Could not confirm access to this proposal. Request a new proposal.'
                    }));
                }
            }

            return chat.accept(
                (proposal, revision) =>
                    applyOperations({
                        documentId,
                        by: { kind: 'ai', model: proposal.model, requestId: proposal.requestId },
                        operations: proposal.operations,
                        revision
                    }),
                operations
            );
        },
        [chat, current, applyOperations, documentId]
    );

    return {
        chat,
        draft,
        turns,
        problem,
        current,
        pending,
        local,
        pageScope,
        scope,
        exampleEntityId: page?.exampleEntityId,
        ask,
        accept
    };
}
