import React, { type FC, type ReactNode, type MouseEventHandler } from 'react';
import { PageBar } from 'src/ui/components/PageBar';
import styles from './Account.css';

export const AccountFrame: FC<{
    children: ReactNode;
    signedIn?: boolean;
    onBack?: MouseEventHandler<HTMLAnchorElement>;
}> = ({ children, signedIn, onBack }) => (
    <main className={styles.page}>
        <PageBar
            back={{ href: '/documents', label: 'Documents', onClick: onBack }}
            title="Reactor"
            heading={false}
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
