import React, { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { useEffects, useCurrentDocument } from 'src/app/hooks';
import { dataFields } from 'src/app/data';
import { projectPreview } from 'src/preview/project';
import {
    actionableRecordChange,
    applyRecordFieldAction,
    hasRecordDetails,
    sessionDocument,
    saveRecord,
    shownRecord,
    type RecordSession
} from 'src/preview/recordForms';
import { RecordForm } from './RecordForm';
import { usePreviewProjection } from 'src/preview/hooks';
import {
    PREVIEW_PROTOCOL_VERSION,
    type PreviewApplication,
    type PreviewDrawing,
    type PreviewNode
} from 'src/shared/previewProtocol';
import { createPreviewResources } from 'src/preview/resources';
import type { PreviewInspection, PreviewSession, PreviewDiagnostic } from 'src/preview/project';
import styles from './styles.css';

export default function InteractivePreview({
    session,
    onInspection,
    onLocate,
    toolbar,
    toolbarTarget,
    outline,
    deviceFrame,
    onScreen
}: {
    session: PreviewSession;
    toolbar?: ReactNode;
    toolbarTarget?: HTMLElement | null;
    onInspection?: (inspection: PreviewInspection) => void;
    onLocate?: (diagnostic: PreviewDiagnostic) => void;
    /** Controls drawn dashed, by shape ID; the player turns to the page that has them. */
    outline?: readonly string[];
    /** Draws the screen in this device's frame. */
    deviceFrame?: 'phone' | 'tablet';
    onScreen?: (screenId: string | undefined) => void;
}) {
    const { assets } = useEffects();
    const document = useCurrentDocument();
    const documentRef = useRef(document);
    documentRef.current = document;
    const [records, setRecords] = useState<RecordSession>(() => ({
        documentId: document.id,
        records: {}
    }));
    const recordsRef = useRef(records);
    recordsRef.current = records;
    const lastShown = useRef<string | undefined>(undefined);
    const [activeRecord, setActiveRecord] = useState<{ id: string; entityId: string }>();
    const [editing, setEditing] = useState(false);
    useEffect(() => {
        setRecords({ documentId: document.id, records: {} });
        setActiveRecord(undefined);
        setEditing(false);
        setActionProblem(null);
    }, [document.id]);
    const diagnosticId = useId();
    const prepare = useMemo(() => createPreviewResources(assets), [assets]);
    const [currentScreen, setCurrentScreen] = useState<string>();
    useEffect(() => onScreen?.(currentScreen), [currentScreen, onScreen]);
    const [connected, setConnected] = useState(false);
    const [inspection, setInspection] = useState<PreviewInspection>({});
    useEffect(() => onInspection?.(inspection), [inspection, onInspection]);
    const projection = usePreviewProjection(inspection, session, records);
    const frame = useRef<HTMLIFrameElement>(null);
    const connection = useRef<MessagePort | null>(null);
    const channelPort = useRef<MessagePort | null>(null);
    const latest = useRef<PreviewApplication | null>(null);
    // Images the runtime already has on the current channel, so each is sent only once.
    const sentImages = useRef(new Set<string>());
    const [ready, setReady] = useState(false);
    const [origin, setOrigin] = useState<string | null>(null);
    const [availability, setAvailability] = useState('Loading prototype…');
    const [runtimeProblem, setProblem] = useState<string | null>(null);
    const [actionProblem, setActionProblem] = useState<string | null>(null);
    const [preparing, setPreparing] = useState(false);
    /** Edit record shows only for drawings with a selected-record binding. */
    const [recordDetails, setRecordDetails] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const problem = projection.problem ?? runtimeProblem;

    useEffect(() => {
        const controller = new AbortController();
        fetch('/api/preview-config', { signal: controller.signal })
            .then(async (response) => {
                if (!response.ok) {
                    throw new Error('Preview configuration is unavailable.');
                }
                const data = await response.json();
                if (controller.signal.aborted) {
                    return;
                }
                if (!data.origin) {
                    setAvailability(
                        'Preview is not configured. Set PREVIEW_ORIGIN and start the separate preview server.'
                    );

                    return;
                }
                const url = new URL(data.origin);
                if (
                    !['http:', 'https:'].includes(url.protocol) ||
                    url.origin === window.location.origin ||
                    url.origin !== data.origin
                ) {
                    throw new Error('Invalid preview origin.');
                }
                setOrigin(url.origin);
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) {
                    setAvailability(
                        error instanceof Error ? error.message : 'Preview is unavailable.'
                    );
                }
            });

        return () => controller.abort();
    }, []);

    const drawingRef = useRef<PreviewDrawing | null>(null);
    drawingRef.current = projection.drawing;

    useEffect(() => {
        const drawing = drawingRef.current;
        if (!projection.serialized || !drawing || !origin) {
            setPreparing(false);

            return;
        }
        const controller = new AbortController();
        setPreparing(true);
        void prepare(drawing, controller.signal)
            .then((application) => {
                if (controller.signal.aborted) {
                    return;
                }
                latest.current = application;
                setRecordDetails(hasRecordDetails(application));
                if (connection.current) {
                    send(connection.current, application);
                }
                setProblem(null);
                setPreparing(false);
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) {
                    setProblem(
                        error instanceof Error ? error.message : 'Images could not be prepared.'
                    );
                    setPreparing(false);
                }
            });

        return () => controller.abort();
    }, [projection.serialized, prepare, attempt, origin]);

    const outlineKey = JSON.stringify(outline ?? []);
    useEffect(() => {
        if (!connected || !connection.current) {
            return;
        }
        const shapeIds: string[] = JSON.parse(outlineKey);
        connection.current.postMessage({ type: 'outline', shapeIds });
        const drawn = (nodes: PreviewNode[] | undefined): boolean =>
            nodes?.some(
                (node) =>
                    shapeIds.some((id) => node.key.endsWith(`/${id}`)) ||
                    drawn(node.children) ||
                    drawn(Object.values(node.variants ?? {})) ||
                    drawn(Object.values(node.records ?? {}))
            ) ?? false;
        const screens = latest.current?.screens ?? [];
        const shownScreen = screens.find((screen) => screen.id === currentScreen);
        if (!shapeIds.length || drawn(shownScreen?.nodes)) {
            return;
        }
        const other = screens.find((screen) => drawn(screen.nodes));
        if (other) {
            connection.current.postMessage({ type: 'select-screen', screenId: other.id });
        }
        // The screen it shows is read when the outline changes, not each time it turns.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [outlineKey, connected]);

    useEffect(() => {
        if (connected) {
            connection.current?.postMessage({ type: 'device-frame', kind: deviceFrame ?? null });
        }
    }, [deviceFrame, connected]);

    useEffect(() => () => channelPort.current?.close(), []);
    useEffect(() => {
        if (!origin || ready) {
            return;
        }
        const timeout = window.setTimeout(
            () =>
                setAvailability(
                    'Preview server did not respond. Check its address and EDITOR_ORIGIN configuration, then reload Prototype.'
                ),
            10000
        );

        return () => window.clearTimeout(timeout);
    }, [origin, ready]);
    /** Posts the drawing with only the images this channel has not received yet. */
    const send = (
        port: MessagePort,
        application: PreviewApplication,
        savedRecord?: { id: string; entityId: string }
    ) => {
        const images = Object.fromEntries(
            Object.entries(application.images).filter(([hash]) => !sentImages.current.has(hash))
        );
        port.postMessage({ ...application, images, ...(savedRecord ? { savedRecord } : {}) });
        sentImages.current = new Set(Object.keys(application.images));
    };
    const connect = () => {
        channelPort.current?.close();
        sentImages.current = new Set();
        const channel = new MessageChannel();
        channelPort.current = channel.port1;
        connection.current = null;
        setConnected(false);
        setCurrentScreen(undefined);
        setActiveRecord(undefined);
        setEditing(false);
        setActionProblem(null);
        channel.port1.onmessage = (event) => {
            if (event.data?.type === 'record-action') {
                const actionId =
                    typeof event.data.actionId === 'number' ? event.data.actionId : undefined;
                const reply = (ok: boolean) => {
                    if (actionId !== undefined) {
                        channel.port1.postMessage({
                            type: 'record-action-result',
                            actionId,
                            ok
                        });
                    }
                };
                const verified = actionableRecordChange(
                    latest.current,
                    event.data.screenId,
                    event.data.record,
                    event.data.action
                );
                if (!verified) {
                    reply(false);

                    return;
                }
                const result = applyRecordFieldAction(
                    documentRef.current,
                    recordsRef.current,
                    verified.record.id,
                    verified.action
                );
                const firstProblem = Object.values(result.problems)[0];
                if (firstProblem) {
                    setActionProblem(firstProblem);
                    reply(false);

                    return;
                }
                setActionProblem(null);
                // Another press can arrive before the next render.
                recordsRef.current = result.session;
                setRecords(result.session);
                reply(true);

                return;
            }
            if (event.data?.type === 'current-screen') {
                const record = shownRecord(latest.current, event.data.screenId, event.data.record);
                // The runtime reports its screen after every press, also the one just refused.
                const shownNow = JSON.stringify([event.data.screenId, record?.id]);
                if (shownNow !== lastShown.current) {
                    lastShown.current = shownNow;
                    setActionProblem(null);
                }
                setActiveRecord((previous) =>
                    previous?.id === record?.id && previous?.entityId === record?.entityId
                        ? previous
                        : record
                );
                if (latest.current?.screens.some((screen) => screen.id === event.data.screenId)) {
                    setCurrentScreen(event.data.screenId);
                }

                return;
            }
            if (event.data?.type === 'error') {
                // The runtime may not have kept this update's images; send them all next time.
                sentImages.current = new Set();
                setProblem(
                    typeof event.data.message === 'string'
                        ? event.data.message
                        : 'Prototype failed.'
                );

                return;
            }
            if (event.data?.type !== 'ready') {
                return;
            }
            setReady(true);
            if (event.data.version !== PREVIEW_PROTOCOL_VERSION) {
                setAvailability(
                    'The preview server is out of date. Update it to match the editor, then reload Prototype.'
                );
                channel.port1.close();

                return;
            }
            connection.current = channel.port1;
            setAvailability('');
            setConnected(true);
            if (latest.current) {
                send(channel.port1, latest.current);
            }
        };
        // The sandbox has an opaque origin. Only its captured Window receives the port;
        // the runtime checks the editor's origin and source before accepting it.
        frame.current?.contentWindow?.postMessage({ type: 'reactor-preview-connect' }, '*', [
            channel.port2
        ]);
    };

    const local = sessionDocument(document, records);
    const record =
        activeRecord && latest.current?.documentId === document.id
            ? local.dataRecords[activeRecord.id]
            : undefined;
    const entity =
        record && record.entityId === activeRecord?.entityId
            ? document.dataEntities[record.entityId]
            : undefined;
    const editBlocked = !record
        ? 'Open a list item to edit its record'
        : !entity
          ? 'This record is no longer available'
          : preparing
            ? 'Wait for the prototype to finish preparing'
            : problem
              ? 'Fix the prototype problem first'
              : undefined;
    const editRecord = recordDetails && (
        <button
            type="button"
            aria-haspopup="dialog"
            disabled={Boolean(editBlocked)}
            title={editBlocked}
            onClick={() => setEditing(true)}
        >
            Edit record
        </button>
    );

    const shown =
        latest.current?.screens.find((screen) => screen.id === currentScreen) ??
        latest.current?.screens[0];
    const layout = shown?.layouts && (
        <label>
            <span>Design</span>
            <span className={styles.select}>
                <select
                    aria-label="Design"
                    title="Auto shows the design for this size"
                    value={JSON.stringify(shown.layoutChoice ?? null)}
                    onChange={(event) => {
                        const layoutId = JSON.parse(event.target.value) as string | null;
                        setInspection((previous) => ({
                            ...previous,
                            layouts: { ...previous.layouts, [shown.id]: layoutId }
                        }));
                    }}
                >
                    <option value="null">Auto</option>
                    {shown.layoutChoice &&
                        !shown.layouts.some((item) => item.id === shown.layoutChoice) && (
                            <option value={JSON.stringify(shown.layoutChoice)}>
                                Missing design — showing the main design
                            </option>
                        )}
                    {shown.layouts.map((item) => (
                        <option key={item.id} value={JSON.stringify(item.id)}>
                            {item.name}
                        </option>
                    ))}
                </select>
                <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
            </span>
        </label>
    );

    return (
        <section className={styles.preview} aria-label="Prototype player">
            {toolbarTarget &&
                createPortal(
                    <div className={styles.toolbar} role="group" aria-label="Prototype controls">
                        {/* Kept (disabled) until the runtime answers so the toolbar doesn't shift on load. */}
                        {(connected || !ready) && (
                            <label>
                                <span>Page</span>
                                <span className={styles.select}>
                                    <select
                                        aria-label="Page"
                                        disabled={!ready || !currentScreen}
                                        value={shown?.id ?? ''}
                                        onChange={(event) => {
                                            connection.current?.postMessage({
                                                type: 'select-screen',
                                                screenId: event.target.value
                                            });
                                        }}
                                    >
                                        {latest.current?.screens.map((screen) => (
                                            <option key={screen.id} value={screen.id}>
                                                {screen.name}
                                            </option>
                                        ))}
                                    </select>
                                    <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
                                </span>
                            </label>
                        )}
                        {connected && currentScreen && layout}
                        {editRecord}
                        {toolbar}
                    </div>,
                    toolbarTarget
                )}
            {!toolbarTarget && editRecord && <div className={styles.toolbar}>{editRecord}</div>}
            {editing && record && entity && (
                <RecordForm
                    key={`${document.id}:${record.id}`}
                    record={record}
                    document={local}
                    fields={dataFields(document, record.entityId)}
                    entityName={entity.name}
                    close={() => setEditing(false)}
                    save={async (draft, signal) => {
                        const result = saveRecord(document, records, record.id, draft);
                        if (Object.keys(result.problems).length) {
                            return result.problems;
                        }
                        const before = JSON.stringify([
                            document.dataRecords[record.id],
                            dataFields(document, record.entityId)
                        ]);
                        const candidate = projectPreview(
                            sessionDocument(document, result.session),
                            {},
                            [],
                            session,
                            inspection
                        );
                        const application = await prepare(candidate, signal);
                        signal.throwIfAborted();
                        const current = documentRef.current;
                        if (
                            current.id !== document.id ||
                            before !==
                                JSON.stringify([
                                    current.dataRecords[record.id],
                                    dataFields(current, record.entityId)
                                ])
                        ) {
                            return {
                                record: 'This record or its fields changed. Cancel and reopen the form.'
                            };
                        }
                        latest.current = application;
                        if (connection.current) {
                            send(connection.current, application, {
                                id: record.id,
                                entityId: record.entityId
                            });
                        }
                        setActionProblem(null);
                        setRecords(result.session);

                        return {};
                    }}
                />
            )}
            {availability && <p role="status">{availability}</p>}
            {preparing && <p role="status">Preparing images…</p>}
            {problem && (
                <div role="status">
                    <p>{problem}</p>
                    {latest.current && <p>Showing the last working version.</p>}
                    {runtimeProblem && !projection.problem && (
                        <button
                            className={styles.retry}
                            type="button"
                            disabled={preparing}
                            onClick={() => setAttempt((attempt) => attempt + 1)}
                        >
                            Retry preview
                        </button>
                    )}
                </div>
            )}
            {!problem && actionProblem && <p role="status">{actionProblem}</p>}
            {!problem && projection.warnings.length > 0 && (
                <div role="status">
                    <strong>Prototype needs attention</strong>
                    {projection.warnings.map((warning) => (
                        <p key={warning}>{warning}</p>
                    ))}
                </div>
            )}
            {onLocate && projection.diagnostics.length > 0 && (
                <nav aria-label="Prototype diagnostics">
                    {projection.diagnostics.map((item, index) => (
                        <React.Fragment key={`${item.kind}:${item.id}:${index}`}>
                            <button
                                onClick={() => onLocate(item)}
                                title={item.message}
                                aria-describedby={`${diagnosticId}-${index}`}
                            >
                                Inspect {item.name ?? item.kind}
                            </button>
                            {/* Screen readers get the reason, which the title only shows on hover. */}
                            <span id={`${diagnosticId}-${index}`} hidden>
                                {item.message}
                            </span>
                        </React.Fragment>
                    ))}
                </nav>
            )}
            {origin && (
                <iframe
                    ref={frame}
                    title="Prototype"
                    src={`${origin}/`}
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                    onLoad={connect}
                />
            )}
        </section>
    );
}
