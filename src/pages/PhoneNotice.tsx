import React, { FC } from 'react';
import { useCurrentDocument, useEffects } from 'src/app/hooks';
import { screenFrames } from 'src/app/screens';
import { Button } from 'src/ui/components/Controls';
import { DocumentThumbnail } from 'src/ui/components/DocumentList/DocumentThumbnail';
import { PageBar } from 'src/ui/components/PageBar';
import { useOpenAfterSignIn } from 'src/ui/components/FirstRun';
import styles from './PhoneNotice.css';

const KEY = 'reactor.phoneEditing';

function editingAnyway() {
    try {
        return sessionStorage.getItem(KEY) === 'on';
    } catch {
        return false;
    }
}

/** Whether the editor opens on a window narrower than `phoneWidth`, unless Edit anyway was chosen in this tab. */
export const opensOnPhone = (phoneWidth: number) =>
    window.innerWidth < phoneWidth && !editingAnyway();

/** Shown instead of the editor on a phone: the prototype and Documents work there, editing does not. */
export const PhoneNotice: FC<{ onEdit: () => void }> = ({ onEdit }) => {
    const document = useCurrentDocument();
    const effects = useEffects();
    const playable = screenFrames(document).length > 0;
    useOpenAfterSignIn();
    const edit = () => {
        try {
            sessionStorage.setItem(KEY, 'on');
        } catch {
            // Without storage the choice lasts until the page reloads.
        }
        onEdit();
    };

    return (
        <main className={styles.page}>
            <PageBar back={{ href: '/documents', label: 'Documents' }} title={document.name} />
            <section className={styles.notice} aria-labelledby="phone-notice">
                <div className={styles.picture}>
                    <DocumentThumbnail document={document} />
                </div>
                <h2 id="phone-notice">Editing works best on a computer</h2>
                <p>
                    {playable
                        ? 'On a phone you can play this prototype and open your documents.'
                        : 'On a phone you can open your documents. Add a page on a computer to play a prototype.'}
                </p>
                <div className={styles.actions}>
                    {playable && (
                        <Button kind="primary" onClick={() => effects.navigate('/prototype')}>
                            Play prototype
                        </Button>
                    )}
                    <Button
                        kind={playable ? 'secondary' : 'primary'}
                        onClick={() => effects.navigate('/documents')}
                    >
                        Documents
                    </Button>
                    <Button kind="quiet" onClick={edit}>
                        Edit anyway
                    </Button>
                </div>
            </section>
        </main>
    );
};
