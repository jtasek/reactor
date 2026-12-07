import React, { type CSSProperties, FC } from 'react';
import {
    FolderOpen,
    ListTree,
    LibraryBig,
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
import { RULER_SIZE_PX } from 'src/app/rulers';
import { Icon } from '../Icon';
import { SendFeedback } from '../Feedback';
import { DOCK_GEOMETRY_STYLE } from '../PanelLayout/geometry';
import styles from './styles.css';

export const ApplicationBar: FC = () => {
    const { explorer, components, inspector, controlPanel, rulers } = useControls();
    const { ui, requestAiEdit } = useActions();
    const aiAvailable = useAiAvailable();
    const account = useAccount();
    const documentId = useAppState((state) => state.currentDocumentId);

    return (
        <nav
            className={styles.applicationBar}
            aria-label="Application"
            style={
                {
                    ...DOCK_GEOMETRY_STYLE,
                    '--ruler-size': rulers.visible ? `${RULER_SIZE_PX}px` : undefined
                } as CSSProperties
            }
        >
            <a className={styles.button} href="/documents" aria-label="Documents" title="Documents">
                <Icon icon={{ component: FolderOpen, size: 20 }} />
            </a>
            <a className={styles.button} href="/flow" aria-label="Open flow" title="Open flow">
                <Icon icon={{ component: Workflow, size: 20 }} />
            </a>
            <a
                className={styles.button}
                href="/prototype"
                aria-label="Open prototype"
                title="Open prototype"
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
            <button
                className={styles.button}
                type="button"
                aria-label="Explorer"
                title="Explorer"
                aria-pressed={explorer.visible}
                onClick={() => ui.toggleApplicationSection('explorer')}
            >
                <Icon icon={{ component: ListTree, size: 20 }} />
            </button>
            <button
                className={styles.button}
                type="button"
                aria-label="Library"
                title="Library"
                aria-pressed={components.visible}
                onClick={() => ui.toggleApplicationSection('components')}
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
                        onClick={() => requestAiEdit()}
                    >
                        <Icon icon={{ component: Sparkles, size: 20 }} />
                    </button>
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
