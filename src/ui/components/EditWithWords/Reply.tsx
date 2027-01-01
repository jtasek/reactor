import { Check, Minus, Plus, X } from 'lucide-react';
import React, { FC, ReactNode, useMemo, useState } from 'react';
import type { ChatTurn } from 'src/ai/chat';
import { describeOperation } from 'src/ai/describe';
import type { ProposedOperation } from 'src/ai/operations';
import { neededChanges, toggleChange } from 'src/ai/proposalChoice';
import { useCurrentDocument } from 'src/app/hooks';
import { ProposalPreview } from './ProposalPreview';
import styles from './styles.css';
import { Words } from './Words';

const ICON = { size: 12, strokeWidth: 2.25, 'aria-hidden': true } as const;

const count = (operations: readonly unknown[]) =>
    `${operations.length} ${operations.length === 1 ? 'change' : 'changes'}`;

/** How a proposal is shown before Accept: its result, its changes (`children`), Discard and Accept. */
export type ProposalView = FC<{
    operations: ProposedOperation[];
    /** Opaque document-session revision captured at inspection. */
    revision?: string;
    onDiscard: () => void;
    /** Applies the proposal; whether it applied. */
    onAccept: () => Promise<boolean>;
    children?: ReactNode;
}>;

/** A proposal's changes, each marked as an addition, a change or a deletion, with a check box to pick it. */
const Changes: FC<{
    operations: ProposedOperation[];
    left?: ReadonlySet<number>;
    onToggle?: (index: number) => void;
}> = ({ operations, left, onToggle }) => {
    const document = useCurrentDocument();

    return (
        <ol className={styles.operations} aria-label="Changes">
            {operations.map((operation, index) => {
                const kind = operation.op.startsWith('add')
                    ? 'add'
                    : operation.op.startsWith('delete')
                      ? 'delete'
                      : 'change';

                const text = describeOperation(operation, document, operations);

                return (
                    <li key={index} data-left={left?.has(index) || undefined}>
                        <span className={styles.operationKind} data-kind={kind}>
                            {kind === 'add' ? (
                                <Plus {...ICON} />
                            ) : kind === 'delete' ? (
                                <Minus {...ICON} />
                            ) : (
                                <span className={styles.changeDot} />
                            )}
                        </span>
                        {onToggle ? (
                            <label>
                                <span>{text}</span>
                                <input
                                    type="checkbox"
                                    checked={!left?.has(index)}
                                    onChange={() => onToggle(index)}
                                />
                            </label>
                        ) : (
                            <span>{text}</span>
                        )}
                    </li>
                );
            })}
        </ol>
    );
};

/** The proposal under review: all its changes are chosen until a person leaves some out. */
const Proposed: FC<{
    operations: ProposedOperation[];
    revision?: string;
    proposal: ProposalView;
    onDiscard: () => void;
    onAccept: (operations: ProposedOperation[]) => Promise<boolean>;
}> = ({ operations, revision, proposal: Proposal, onDiscard, onAccept }) => {
    const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
    const needed = useMemo(() => neededChanges(operations), [operations]);
    const chosen = useMemo(
        () => operations.filter((_, index) => !left.has(index)),
        [operations, left]
    );

    return (
        <div className={styles.card}>
            <p className={styles.cardTitle}>
                {left.size > 0 ? `${chosen.length} of ${count(operations)}` : count(operations)}
            </p>
            <Proposal
                operations={chosen}
                revision={revision}
                onDiscard={onDiscard}
                onAccept={async () => chosen.length > 0 && onAccept(chosen)}
            >
                <Changes
                    operations={operations}
                    left={left}
                    onToggle={
                        operations.length > 1
                            ? (index) => setLeft(toggleChange(left, needed, index))
                            : undefined
                    }
                />
            </Proposal>
        </div>
    );
};

/** A finished turn in one line, whose changes can be shown again. */
const Outcome: FC<{ turn: ChatTurn }> = ({ turn }) => {
    const [open, setOpen] = useState(false);
    const accepted = turn.status === 'accepted';
    const shown = accepted && turn.operations.length > 0;

    return (
        <>
            <p
                className={styles.outcome}
                role="status"
                title={accepted ? 'Undo reverts it in one step.' : undefined}
            >
                {accepted ? <Check {...ICON} className={styles.applied} /> : <X {...ICON} />}
                <span>
                    {accepted
                        ? `Applied ${count(turn.operations)}.`
                        : turn.status === 'discarded'
                          ? 'Discarded. Nothing changed.'
                          : 'Stopped. Nothing changed.'}
                </span>
                {shown && (
                    <button
                        type="button"
                        className={styles.link}
                        aria-expanded={open}
                        onClick={() => setOpen(!open)}
                    >
                        {open ? 'Hide changes' : 'Show changes'}
                    </button>
                )}
            </p>
            {open && <Changes operations={turn.operations} />}
        </>
    );
};

/** What AI answered to one request: its words, then the proposal, the work under way or the outcome. */
export const Reply: FC<{
    turn: ChatTurn;
    onDiscard: () => void;
    onAccept: (operations: ProposedOperation[]) => Promise<boolean>;
    /** Puts an example from the answer in the prompt; without it, examples are only shown. */
    onExample?: (example: string) => void;
    /** Where the page draws the proposal itself, as Flow does on its board. */
    proposal?: ProposalView;
}> = ({ turn, onDiscard, onAccept, onExample, proposal }) => {
    // An answer in words only is shown once, as the model's words.
    const failedInWords = turn.status === 'failed' && turn.problem === turn.messages.join('\n');

    return (
        <section className={styles.reply} aria-label="Proposal">
            {turn.messages.map((message, index) => (
                <Words key={index} message={message} onExample={onExample} />
            ))}
            {turn.status === 'proposing' && (
                <p className={styles.working} role="status">
                    <span className={styles.dots} aria-hidden="true">
                        <i />
                        <i />
                        <i />
                    </span>
                    {turn.repairing ? `Fixing a problem: ${turn.repairing}` : 'Waiting for AI…'}
                </p>
            )}
            {turn.status === 'proposed' && (
                <Proposed
                    key={turn.id}
                    operations={turn.operations}
                    revision={turn.revision}
                    proposal={proposal ?? ProposalPreview}
                    onDiscard={onDiscard}
                    onAccept={onAccept}
                />
            )}
            {turn.status === 'failed' && !failedInWords && (
                <p className={styles.problem} role="alert">
                    {turn.problem}
                </p>
            )}
            {(turn.status === 'accepted' ||
                turn.status === 'discarded' ||
                turn.status === 'cancelled') && <Outcome turn={turn} />}
        </section>
    );
};
