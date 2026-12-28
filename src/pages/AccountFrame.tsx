import React, { type FC, type ReactNode, type MouseEventHandler } from 'react';
import { PageBar } from 'src/ui/components/PageBar';
import styles from './Account.css';

export const AccountFrame: FC<{
    children: ReactNode;
    /** The page's name in the header; left out where the card has its own heading. */
    title?: string;
    signedIn?: boolean;
    onBack?: MouseEventHandler<HTMLAnchorElement>;
}> = ({ children, title, signedIn, onBack }) => (
    <main className={styles.page}>
        <PageBar
            back={{ href: '/documents', label: 'Documents', onClick: onBack }}
            title={title ?? 'Reactor'}
            heading={title !== undefined}
        />
        <div className={styles.content}>
            <section className={styles.card}>{children}</section>
            {!signedIn && (
                <a className={styles.local} href="/documents" onClick={onBack}>
                    Continue without signing in
                </a>
            )}
        </div>
    </main>
);
