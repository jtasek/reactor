import React, { FC } from 'react';
import {
    FolderOpen,
    ListTree,
    LibraryBig,
    PencilRuler,
    SlidersHorizontal,
    Ellipsis,
    Sparkles,
    Share,
    Share2,
    Braces,
    Workflow,
    MonitorPlay
} from 'lucide-react';

import { useAiAvailable } from 'src/app/aiHooks';
import { useAccount, useActions, useAppState, useControls } from 'src/app/hooks';
import { openAfterSignIn } from 'src/app/firstRun';
import { loginFrom } from 'src/app/services/accounts';
import { Icon } from '../Icon';
import { SendFeedback } from '../Feedback';
import { dockGeometryStyle } from '../PanelLayout/geometry';
import styles from './styles.css';

export type ApplicationBarPage = 'canvas' | 'flow' | 'prototype';

interface Props {
    page?: ApplicationBarPage;
}

export const ApplicationBar: FC<Props> = ({ page = 'canvas' }) => {
    const { explorer, components, inspector, controlPanel, rulers } = useControls();
    const { ui, requestAiEdit, closeAiEdit } = useActions();
    const aiAvailable = useAiAvailable();
    const account = useAccount();
    const documentId = useAppState((state) => state.currentDocumentId);
    const aiOpen = useAppState((state) => state.aiEditDocumentId === state.currentDocumentId);
    const isCanvas = page === 'canvas';

    return (
        <nav
            className={styles.applicationBar}
            aria-label="Application"
            data-navigation-only={!isCanvas || undefined}
            style={dockGeometryStyle(isCanvas && rulers.visible)}
        >
            <a className={styles.button} href="/documents" aria-label="Documents" title="Documents">
                <Icon icon={{ component: FolderOpen, size: 20 }} />
            </a>
            {!isCanvas && (
                <a className={styles.button} href="/" aria-label="Canvas" title="Canvas">
                    <Icon icon={{ component: PencilRuler, size: 20 }} />
                </a>
            )}
            <a
                className={styles.button}
                href="/flow"
                aria-label="Open flow"
                title="Open flow"
                aria-current={page === 'flow' ? 'page' : undefined}
            >
                <Icon icon={{ component: Workflow, size: 20 }} />
            </a>
            <a
                className={styles.button}
                href="/prototype"
                aria-label="Open prototype"
                title="Open prototype"
                aria-current={page === 'prototype' ? 'page' : undefined}
            >
                <Icon icon={{ component: MonitorPlay, size: 20 }} />
            </a>
            {account.kind === 'signedIn' && (
                <a className={styles.button} href="/sharing" aria-label="Sharing" title="Sharing">
                    <Icon icon={{ component: Share2, size: 20 }} />
                </a>
            )}
            {account.kind === 'signedOut' && (
                <a
                    className={styles.button}
                    href={loginFrom('designer')}
                    aria-label="Sign in to share"
                    title="Sign in to share"
                    onClick={() => openAfterSignIn(documentId)}
                >
                    <Icon icon={{ component: Share, size: 20 }} />
                </a>
            )}
            <span className={styles.divider} aria-hidden="true" />
            <a className={styles.button} href="/variables" aria-label="Variables" title="Variables">
                <Icon icon={{ component: Braces, size: 20 }} />
            </a>
            {isCanvas && (
                <>
                    <button
                        className={styles.button}
                        type="button"
                        aria-label="Explorer"
                        title="Explorer"
                        aria-pressed={explorer.visible}
                        onClick={() => ui.toggleControlVisibility('explorer')}
                    >
                        <Icon icon={{ component: ListTree, size: 20 }} />
                    </button>
                    <button
                        className={styles.button}
                        type="button"
                        aria-label="Library"
                        title="Library"
                        aria-pressed={components.visible}
                        onClick={() => ui.toggleControlVisibility('components')}
                    >
                        <Icon icon={{ component: LibraryBig, size: 20 }} />
                    </button>
                    <span className={styles.divider} aria-hidden="true" />
                    <button
                        className={styles.button}
                        type="button"
                        aria-label="Inspector"
                        title="Inspector"
                        aria-pressed={inspector.visible}
                        onClick={() => ui.toggleControlVisibility('inspector')}
                    >
                        <Icon icon={{ component: SlidersHorizontal, size: 20 }} />
                    </button>
                    <button
                        className={styles.button}
                        type="button"
                        aria-label="More panels"
                        title="More panels"
                        aria-pressed={controlPanel.visible}
                        onClick={() => ui.toggleControlVisibility('controlPanel')}
                    >
                        <Icon icon={{ component: Ellipsis, size: 20 }} />
                    </button>
                    {aiAvailable && (
                        <>
                            <span className={styles.divider} aria-hidden="true" />
                            <button
                                className={styles.button}
                                type="button"
                                aria-label="Edit with words"
                                title="Edit with words"
                                aria-pressed={aiOpen}
                                onClick={() => (aiOpen ? closeAiEdit() : requestAiEdit())}
                            >
                                <Icon icon={{ component: Sparkles, size: 20 }} />
                            </button>
                        </>
                    )}
                </>
            )}
            {account.kind === 'signedIn' && (
                <>
                    <span className={styles.divider} aria-hidden="true" />
                    <SendFeedback className={styles.button} />
                </>
            )}
        </nav>
    );
};
