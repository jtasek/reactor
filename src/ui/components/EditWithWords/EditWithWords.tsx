import { SquarePen } from 'lucide-react';
import React, { FC, useEffect, useRef } from 'react';
import { dataDocumentContext, type DataContextSelection } from 'src/ai/context';
import { AI_DISCLOSURE } from 'src/ai/disclosure';
import { useActions, useAppState } from 'src/app/hooks';
import { Composer } from './Composer';
import { Reply } from './Reply';
import { useChat, type ChatPage } from './useChat';
import styles from './styles.css';

const SCROLL_BOTTOM_REACH_PX = 32;
const CANVAS_SUGGESTIONS = [
    'Add a heading “Welcome back”',
    'Make the selection blue',
    'Add 3 circles in a row'
];
const DATA_SUGGESTIONS = [
    'Add entity "Customers" with Name, Email, Active',
    'Add entity "Products" with Title, Price (number), In stock (boolean) and 3 sample records',
    'List entities'
];
const DATA_PAGE: ChatPage = {
    pageScope: 'data',
    scope: {
        label: 'Data',
        title: 'Shares this document’s entities, fields, rules and record names.',
        whole: true
    },
    context: dataDocumentContext
};

/** Keyboard events stay in the chat; Escape closes it. */
export function useChatKeys(root: React.RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const node = root.current;
        const keepKeys = (event: globalThis.KeyboardEvent) => {
            event.stopPropagation();
            if (event.key === 'Escape') {
                close();
            }
        };

        node?.addEventListener('keydown', keepKeys);

        return () => node?.removeEventListener('keydown', keepKeys);
    }, [root, close]);
}

/** A local chat whose proposed edits reach the document only after Accept. */
export const EditWithWords: FC<{
    documentId: string;
    dataSelection?: DataContextSelection;
}> = ({ documentId, dataSelection }) => {
    const { closeAiEdit } = useActions();
    const isData = useAppState((state) => state.currentPage === 'data');
    const selectedFieldName = useAppState((state) =>
        state.currentPage === 'data' && dataSelection?.fieldId
            ? state.currentDocument.dataFields[dataSelection.fieldId]?.name
            : undefined
    );
    const firstEntityName = useAppState((state) =>
        state.currentPage === 'data'
            ? Object.values(state.currentDocument.dataEntities)[0]?.name
            : undefined
    );
    const dataPage: ChatPage | undefined = isData
        ? dataSelection?.fieldId !== undefined
            ? {
                  pageScope: 'data',
                  scope: {
                      label: `Field: ${selectedFieldName ?? 'Unavailable'}`,
                      title: 'Shares this field, its entity, rules and where it is used across the app.',
                      whole: false
                  },
                  context: (document) => dataDocumentContext(document, dataSelection)
              }
            : DATA_PAGE
        : undefined;
    const chatState = useChat(documentId, dataPage);
    const { chat, turns, pending, local, accept } = chatState;
    const suggestions = isData
        ? firstEntityName
            ? [
                  DATA_SUGGESTIONS[0],
                  `Add 3 sample records to ${firstEntityName}`,
                  DATA_SUGGESTIONS[2]
              ]
            : DATA_SUGGESTIONS
        : CANVAS_SUGGESTIONS;
    const promptField = useRef<HTMLTextAreaElement>(null);
    const chatRoot = useRef<HTMLDivElement>(null);
    const conversation = useRef<HTMLDivElement>(null);
    const followsBottom = useRef(true);
    const wasPending = useRef(pending);

    useEffect(
        () =>
            chat.retain(() => {
                if (window.document.activeElement === window.document.body) {
                    // Phones hide the application bar, so its button cannot take the focus there.
                    [...window.document.querySelectorAll<HTMLElement>('[data-ai-toggle]')]
                        .find((toggle) => toggle.getClientRects().length > 0)
                        ?.focus();
                }
            }),
        [chat]
    );
    useChatKeys(chatRoot, closeAiEdit);
    useEffect(() => {
        // Keyboard docking already focused the panel's header; keep it there.
        if (!window.document.activeElement?.closest('[data-panel="aiEdit"]')) {
            promptField.current?.focus();
        }
    }, []);
    useEffect(() => {
        if (wasPending.current && !pending) {
            promptField.current?.focus();
        }
        wasPending.current = pending;
    }, [pending]);
    useEffect(() => {
        if (followsBottom.current && conversation.current) {
            conversation.current.scrollTop = conversation.current.scrollHeight;
        }
    }, [turns]);

    return (
        <div className={styles.chat} ref={chatRoot} role="group" aria-label="Chat controls">
            <div className={styles.toolbar}>
                {local && (
                    <span className={styles.chip} title={AI_DISCLOSURE.local}>
                        <span className={styles.localDot} aria-hidden="true" />
                        Local test model
                    </span>
                )}
                <button
                    type="button"
                    className={styles.iconButton}
                    aria-label="New chat"
                    title="New chat"
                    disabled={turns.length === 0}
                    onClick={() => {
                        chat.clear();
                        followsBottom.current = true;
                        promptField.current?.focus();
                    }}
                >
                    <SquarePen aria-hidden="true" size={16} strokeWidth={1.75} />
                </button>
            </div>
            <div
                className={styles.conversation}
                role="log"
                aria-label="AI conversation"
                aria-live="polite"
                ref={conversation}
                onScroll={(event) => {
                    const element = event.currentTarget;
                    followsBottom.current =
                        element.scrollHeight - element.scrollTop - element.clientHeight <=
                        SCROLL_BOTTOM_REACH_PX;
                }}
            >
                {turns.length === 0 ? (
                    <div className={styles.empty}>
                        <h3>{isData ? 'What data should change?' : 'What should change?'}</h3>
                        <p>
                            {isData
                                ? 'You get a proposal first. Nothing changes until you accept it, and your data stays editable.'
                                : 'You get a proposal first. Nothing changes until you accept it, and your canvas stays editable.'}
                        </p>
                        <div className={styles.suggestions}>
                            {suggestions.map((suggestion) => (
                                <button
                                    key={suggestion}
                                    type="button"
                                    className={styles.button}
                                    onClick={() => {
                                        chat.setDraft(suggestion);
                                        promptField.current?.focus();
                                    }}
                                >
                                    {suggestion}
                                </button>
                            ))}
                        </div>
                        {(local
                            ? [AI_DISCLOSURE.local]
                            : [AI_DISCLOSURE.sent, AI_DISCLOSURE.kept]
                        ).map((text) => (
                            <p key={text} className={styles.disclosure}>
                                {text}
                            </p>
                        ))}
                    </div>
                ) : (
                    turns.map((turn) => (
                        <article key={turn.id} className={styles.turn}>
                            <p className={styles.userMessage}>
                                <span className={styles.visuallyHidden}>You: </span>
                                {turn.prompt}
                            </p>
                            <Reply
                                turn={turn}
                                onDiscard={chat.discard}
                                onAccept={accept}
                                onExample={
                                    local
                                        ? (example) => {
                                              chat.setDraft(example);
                                              promptField.current?.focus();
                                          }
                                        : undefined
                                }
                            />
                        </article>
                    ))
                )}
            </div>
            <Composer
                chat={chatState}
                field={promptField}
                placeholder={isData ? 'Describe entities, fields or sample records…' : undefined}
                onSent={() => {
                    followsBottom.current = true;
                }}
            />
        </div>
    );
};
