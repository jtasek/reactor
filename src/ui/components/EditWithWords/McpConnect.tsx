import { Check, Copy, Plug } from 'lucide-react';
import React, { type FC, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { mcpBridgeFor } from 'src/ai/mcpBridge';
import type { AppActions, AppEffects, AppState } from 'src/app';
import { useActions } from 'src/app/hooks';
import { useStore } from 'src/store';
import styles from './styles.css';

/**
 * Pairs this open editor tab to one external MCP assistant over Streamable HTTP (`/api/mcp`).
 * Shows the connected assistant, one-time bearer token, and Disconnect control.
 */
export const McpConnect: FC<{
    documentId: string;
    open: boolean;
    onClose: () => void;
}> = ({ documentId, open, onClose }) => {
    const store = useStore<AppState, AppActions, AppEffects>();
    const { checkOperations, requestAiEdit } = useActions();
    const bridge = mcpBridgeFor(documentId);
    const connection = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot);
    const [clientName, setClientName] = useState('External assistant');
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => () => clearTimeout(copyTimer.current), []);

    if (!open && connection.status === 'disconnected') {
        return null;
    }

    const pair = () => {
        setCopied(false);
        void bridge.connect(clientName, {
            getState: () => store.state,
            checkOperations,
            showChat: () => {
                if (store.state.aiEditDocumentId !== documentId) {
                    requestAiEdit();
                }
            }
        });
    };

    const copyToken = () => {
        if (!connection.token) {
            return;
        }
        // A refused copy leaves the token on screen to select.
        void navigator.clipboard?.writeText(connection.token).then(
            () => {
                setCopied(true);
                clearTimeout(copyTimer.current);
                copyTimer.current = setTimeout(() => setCopied(false), 1500);
            },
            () => {}
        );
    };

    return (
        <section className={`${styles.card} ${styles.connect}`} aria-label="External MCP assistant">
            <p className={styles.cardTitle}>
                <Plug aria-hidden="true" size={14} strokeWidth={1.75} />{' '}
                {connection.status === 'connected' && connection.session
                    ? `Connected: ${connection.session.clientName}`
                    : 'Connect external assistant (MCP)'}
            </p>
            {connection.status === 'connected' && connection.session ? (
                <>
                    {open && (
                        <p className={styles.connectText} role="status">
                            Paired to this document. Proposals appear below for your review; closing
                            this tab ends access.
                        </p>
                    )}
                    {open && connection.endpoint && (
                        <p className={styles.connectText}>
                            Endpoint: <code data-mcp-endpoint>{connection.endpoint}</code>
                        </p>
                    )}
                    {open && connection.token && (
                        <p className={styles.connectText}>
                            Bearer token: <code data-mcp-token>{connection.token}</code>
                        </p>
                    )}
                    <div className={styles.actions}>
                        {open && connection.token && (
                            <button type="button" className={styles.button} onClick={copyToken}>
                                {copied ? (
                                    <Check aria-hidden="true" size={14} strokeWidth={1.75} />
                                ) : (
                                    <Copy aria-hidden="true" size={14} strokeWidth={1.75} />
                                )}{' '}
                                {copied ? 'Copied' : 'Copy token'}
                            </button>
                        )}
                        <button
                            type="button"
                            className={styles.button}
                            onClick={() => bridge.disconnect()}
                        >
                            Disconnect
                        </button>
                    </div>
                </>
            ) : (
                <>
                    <p className={styles.connectText}>
                        Pair this tab to let an external MCP assistant inspect this document and
                        propose changes for you to accept.
                    </p>
                    <input
                        className={styles.connectName}
                        type="text"
                        aria-label="Assistant name"
                        value={clientName}
                        onChange={(event) => setClientName(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter' && connection.status === 'disconnected') {
                                pair();
                            }
                        }}
                        maxLength={100}
                    />
                    {connection.error && (
                        <p className={styles.problem} role="alert">
                            {connection.error}
                        </p>
                    )}
                    <div className={styles.actions}>
                        <button
                            type="button"
                            className={styles.button}
                            onClick={() => {
                                bridge.disconnect();
                                onClose();
                            }}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className={styles.button}
                            data-variant="primary"
                            disabled={connection.status === 'connecting'}
                            onClick={pair}
                        >
                            {connection.status === 'connecting' ? 'Pairing…' : 'Pair this tab'}
                        </button>
                    </div>
                </>
            )}
        </section>
    );
};
