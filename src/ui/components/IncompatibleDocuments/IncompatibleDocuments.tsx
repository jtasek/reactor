import React, { FC, useState } from 'react';
import { useActions, useAppState, useEffects } from 'src/app/hooks';
import { hydrateDocument } from 'src/app/services/documentStorage';
import {
    deleteIncompatibleDocuments,
    importIncompatibleDocuments,
    incompatibleDocuments
} from 'src/app/services/localSave';
import { Button } from '../Controls';
import { Dialog } from '../Dialog';
import styles from './styles.css';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * Lists the saved documents the editor can no longer open, with Import first so
 * opening never lands on Delete. Delete removes them;
 * Import opens them without the shapes that cannot be read. Closing asks again
 * on the next start.
 */
export const IncompatibleDocuments: FC = () => {
    const effects = useEffects();
    const { addDocument, displayError, displaySuccess } = useActions();
    const held = useAppState((state) => state.documents);
    const [documents, setDocuments] = useState(() => incompatibleDocuments(effects));

    if (documents.length === 0) {
        return null;
    }

    const remove = () => {
        deleteIncompatibleDocuments(effects);
        setDocuments([]);
    };

    const importAll = () => {
        setDocuments([]);

        try {
            const { documents: read, leftOut } = importIncompatibleDocuments(effects);

            read.filter(({ id }) => !Object.hasOwn(held, id)).forEach((document) =>
                addDocument(hydrateDocument(document))
            );
            if (read.length > 0) {
                displaySuccess(
                    `Imported ${plural(read.length, 'document')}${leftOut.shapes > 0 ? ` without ${plural(leftOut.shapes, 'shape')}` : ''}.`
                );
            }
            if (leftOut.documents > 0) {
                displayError(`${plural(leftOut.documents, 'document')} could not be imported.`);
            }
        } catch {
            displayError('The documents could not be imported.');
        }
    };

    return (
        <Dialog
            title="Some saved documents can’t be opened"
            description="Import them without the parts that fail, or delete them."
            visible
            onClose={() => setDocuments([])}
            actions={
                <>
                    <Button kind="primary" onClick={importAll}>
                        Import documents
                    </Button>
                    <Button kind="destructive" onClick={remove}>
                        Delete documents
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
        </Dialog>
    );
};
