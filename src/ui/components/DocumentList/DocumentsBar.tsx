import React, { FC } from 'react';
import { Plus } from 'lucide-react';
import { useAccount, useCurrentDocument } from 'src/app/hooks';
import { PageBar, pageBarStyles } from '../PageBar';
import { AccountInfo } from '../StatusBar';
import styles from './styles.css';

/** Leads back to the open document; holds who is signed in and the ways to start a document. */
export const DocumentsBar: FC<{ title: string; onTemplates: () => void; onCreate: () => void }> = ({
    title,
    onTemplates,
    onCreate
}) => {
    const { name, deleted } = useCurrentDocument();
    const account = useAccount();

    return (
        <PageBar
            back={deleted ? undefined : { href: '/', label: name, ariaLabel: `Back to ${name}` }}
            title={title}
        >
            {account.kind === 'signedIn' && (
                <a className={pageBarStyles.action} href="/sharing">
                    Sharing
                </a>
            )}
            <span className={styles.account}>
                <AccountInfo />
            </span>
            <button className={pageBarStyles.action} type="button" onClick={onTemplates}>
                Templates
            </button>
            <button
                className={pageBarStyles.primary}
                type="button"
                aria-label="New document"
                onClick={onCreate}
            >
                <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
                <span>New document</span>
            </button>
        </PageBar>
    );
};
