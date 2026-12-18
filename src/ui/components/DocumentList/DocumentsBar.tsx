import React, { FC } from 'react';
import { ArrowLeft, PanelsTopLeft, Plus } from 'lucide-react';
import { useAccount, useCurrentDocument } from 'src/app/hooks';
import { Button } from '../Controls';
import { AccountInfo } from '../StatusBar';
import styles from './styles.css';

interface Props {
    title: string;
    count: number;
    onTemplates: () => void;
    onCreate: () => void;
}

export const DocumentsBar: FC<Props> = ({ title, count, onTemplates, onCreate }) => {
    const { name, deleted } = useCurrentDocument();
    const account = useAccount();

    return (
        <header className={styles.header}>
            <div className={styles.navigation}>
                {!deleted && (
                    <a href="/" title={name} aria-label={`Canvas, back to ${name}`}>
                        <ArrowLeft size={18} strokeWidth={1.5} aria-hidden="true" />
                        Canvas
                    </a>
                )}
                <div className={styles.account}>
                    {account.kind === 'signedIn' && <a href="/sharing">Sharing</a>}
                    <AccountInfo />
                </div>
            </div>
            <div className={styles.heading}>
                <h1>{title}</h1>
                <span className={styles.count} aria-hidden="true">
                    {count}
                </span>
                <div className={styles.actions}>
                    <Button onClick={onTemplates}>
                        <PanelsTopLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                        Templates
                    </Button>
                    <Button kind="primary" aria-label="New document" onClick={onCreate}>
                        <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
                        <span>New document</span>
                    </Button>
                </div>
            </div>
        </header>
    );
};
