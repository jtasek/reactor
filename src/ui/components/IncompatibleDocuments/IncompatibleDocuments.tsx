import React, { FC, useRef, useState } from 'react';
import { useActions, useAppState, useEffects } from 'src/app/hooks';
import { hydrateDocument } from 'src/app/services/documentStorage';
import {
    deleteIncompatibleDocuments,
    importIncompatibleDocuments,
    incompatibleDocuments,
    trackLocalDocument
} from 'src/app/services/localSave';
import { Button, Problem } from '../Controls';
import { Dialog } from '../Dialog';
import styles from './styles.css';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * Lists saved documents the editor can no longer open. Import receives initial focus
 * so Delete is never the default action. Delete removes them;
 * Import opens them without the shapes that cannot be read. Closing asks again
 * on the next start.
 */
export const IncompatibleDocuments: FC = () => {
    const effects = useEffects();
    const primary = useRef<HTMLButtonElement>(null);
    const { addDocument, displaySuccess } = useActions();
    const held = useAppState((state) => state.documents);
    const [problem, setProblem] = useState<string>();
    const [documents, setDocuments] = useState(() => incompatibleDocuments(effects));

    if (documents.length === 0) {
        return null;
    }

    const remove = () => {
        try {
            deleteIncompatibleDocuments(
                effects,
                documents.map(({ key }) => key)
            );
            setDocuments([]);
        } catch {
            setProblem('The saved documents could not be deleted. Try again.');
        }
    };

    const importAll = () => {
        setProblem(undefined);

        try {
            const { documents: read, leftOut } = importIncompatibleDocuments(
                effects,
                documents.map(({ key }) => key)
            );

            read.forEach(({ key, document }) => {
                const id = Object.hasOwn(held, document.id) ? effects.newId() : document.id;
                trackLocalDocument(addDocument, effects, key, id);
                addDocument(hydrateDocument({ ...document, id }));
            });
            if (leftOut.documents === 0) {
                setDocuments([]);
            }
            if (read.length > 0) {
                displaySuccess(
                    `Imported ${plural(read.length, 'document')}${leftOut.shapes > 0 ? ` without ${plural(leftOut.shapes, 'shape')}` : ''}.`
                );
            }
            if (leftOut.documents > 0) {
                setDocuments(documents.filter(({ key }) => !read.some((item) => item.key === key)));
                setProblem(
                    `${plural(leftOut.documents, 'document')} could not be imported. The originals are kept.`
                );
            }
        } catch {
            setProblem('The documents could not be imported. The originals are kept.');
        }
    };

    return (
        <Dialog
            title="Some saved documents can’t be opened"
            description="Import them without the parts that fail, or delete them."
            visible
            initialFocus={primary}
            onClose={() => setDocuments([])}
            actions={
                <>
                    <Button kind="secondary" onClick={remove}>
                        Delete documents
                    </Button>
                    <Button ref={primary} kind="primary" onClick={importAll}>
                        Import documents
                    </Button>
                </>
            }
        >
            <ul className={styles.documents} aria-label="Documents that can’t be opened">
                {documents.map(({ key, name, reason }) => (
                    <li key={key}>
                        <span>{name}</span>
                        <small>{reason}</small>
                    </li>
                ))}
            </ul>
            {problem && <Problem>{problem}</Problem>}
        </Dialog>
    );
};
