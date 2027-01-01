import { Maximize2 } from 'lucide-react';
import React, { type FC, type ReactNode, memo, useState } from 'react';
import type { Operation } from 'src/app/operations';
import { DocumentThumbnail } from '../DocumentList/DocumentThumbnail';
import { Dialog } from '../Dialog';
import { AffectedBindings } from './AffectedBindings';
import styles from './styles.css';
import { useProposalPreview } from './useProposalPreview';

/**
 * A proposal's card: its draft result, the list of changes (`children`), then Discard and
 * Accept; Accept is offered only while the draft applies.
 */
export const ProposalPreview: FC<{
    operations: Operation[];
    revision?: string;
    onDiscard: () => void;
    onAccept: () => void;
    children?: ReactNode;
}> = memo(function ProposalPreview({ operations, revision, onDiscard, onAccept, children }) {
    const [expanded, setExpanded] = useState(false);
    const preview = useProposalPreview(operations, revision);

    // A proposal that only adds data changes nothing a drawing could show.
    const drawn =
        preview.valid && (preview.changes.ids.size > 0 || preview.changes.removed.length > 0);

    return (
        <>
            {preview.valid && <AffectedBindings bindings={preview.bindings} />}
            {preview.valid &&
                preview.records.map(({ entity, fields, rows, total }) => (
                    <figure
                        key={entity}
                        className={styles.preview}
                        aria-label={`Proposed records of ${entity}`}
                    >
                        <figcaption>
                            <strong>
                                {entity}: {total} {total === 1 ? 'record' : 'records'}
                            </strong>
                            {total > rows.length && (
                                <span>
                                    The first {rows.length} are shown; all pass their fields&apos;
                                    checks.
                                </span>
                            )}
                        </figcaption>
                        <div className={styles.records}>
                            <table>
                                <thead>
                                    <tr>
                                        {fields.map((field) => (
                                            <th key={field} scope="col">
                                                {field}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((row, index) => (
                                        <tr key={index}>
                                            {row.map((value, column) => (
                                                <td key={column}>{value}</td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </figure>
                ))}
            {!preview.valid ? (
                <p className={styles.problem} role="status">
                    Preview unavailable: {preview.problem} Discard this proposal and request a new
                    one.
                </p>
            ) : (
                drawn && (
                    <figure className={styles.preview} aria-label="Proposed result">
                        <figcaption>
                            <span>Not applied yet. Changes are outlined.</span>
                            <button
                                type="button"
                                className={styles.iconButton}
                                aria-label="Inspect preview"
                                title="Inspect preview"
                                onClick={() => setExpanded(true)}
                            >
                                <Maximize2 aria-hidden="true" size={14} strokeWidth={1.75} />
                            </button>
                        </figcaption>
                        <div className={styles.previewArtwork}>
                            <DocumentThumbnail
                                document={preview.document}
                                changes={preview.changes}
                                fitChanges
                            />
                        </div>
                        <Dialog
                            title="Proposed result"
                            description="Draft only, with the changes outlined. Close this preview to accept or discard the changes."
                            visible={expanded}
                            onClose={() => setExpanded(false)}
                        >
                            <div className={styles.expandedArtwork}>
                                <DocumentThumbnail
                                    document={preview.document}
                                    changes={preview.changes}
                                />
                            </div>
                        </Dialog>
                    </figure>
                )
            )}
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
});
