import { useCallback, useEffect, useRef, useState } from 'react';
import type {
    MouseEvent,
    PointerEvent as ReactPointerEvent,
    PointerEventHandler,
    RefObject,
    SyntheticEvent,
    TouchEvent
} from 'react';
import { clientToSurface, getHandleTarget, screenDeltaToSurface, screenToCanvas } from './helpers';
import {
    useActions,
    useActiveToolsIds,
    useAppState,
    useCamera,
    useControls,
    useLog
} from 'src/app/hooks';
import type { TouchContact } from 'src/events/types';
import { trySetPointerCapture, tryReleasePointerCapture } from './pointerCapture';

const HAND_TOOL_ID = 'hand';
const MIDDLE_BUTTON = 4;

const screenViewTarget = (target: EventTarget) =>
    target instanceof Element
        ? (target.closest('[data-screen-view]')?.getAttribute('data-screen-view') ?? undefined)
        : undefined;

export const usePointerAdapter = (
    svgRef: RefObject<SVGSVGElement | null> | undefined,
    canvasBacked = false
) => {
    const log = useLog();
    const actions = useActions();
    const { contextMenu } = useControls();
    const camera = useCamera();
    const cameraRef = useRef(camera);
    cameraRef.current = camera;
    const pendingPan = useRef({ dx: 0, dy: 0 });
    const panFrame = useRef<number | null>(null);
    const handlePointer = useRef<number | null>(null);
    const moveFrame = useRef<number | null>(null);
    const pendingMove = useRef<(() => void) | null>(null);
    // The pointer dragging the canvas with the Hand, Space or the middle button, and where it last was.
    const panPointer = useRef<{ id: number; x: number; y: number } | null>(null);
    const [panning, setPanning] = useState(false);
    const handActive = useActiveToolsIds().includes(HAND_TOOL_ID);
    const spaceHeld = useAppState((state) => state.events.keyboard.space);
    const handReady = handActive || spaceHeld;

    const clearMove = useCallback(() => {
        if (moveFrame.current !== null) {
            cancelAnimationFrame(moveFrame.current);
        }

        moveFrame.current = null;
        pendingMove.current = null;
    }, []);

    const flushMove = useCallback(() => {
        const move = pendingMove.current;
        clearMove();
        move?.();
    }, [clearMove]);

    const getSvgElement = useCallback(
        (event: SyntheticEvent<SVGSVGElement>) =>
            svgRef?.current ?? (event.currentTarget as SVGSVGElement | null),
        [svgRef]
    );

    const toCanvas = useCallback(
        (event: ReactPointerEvent<SVGSVGElement>, svgEl: SVGSVGElement) =>
            screenToCanvas(event.nativeEvent, svgEl, camera),
        [camera]
    );

    const flushPan = useCallback(() => {
        if (panFrame.current !== null) {
            cancelAnimationFrame(panFrame.current);
        }

        panFrame.current = null;

        const { dx, dy } = pendingPan.current;
        pendingPan.current = { dx: 0, dy: 0 };

        if (dx === 0 && dy === 0) {
            return;
        }

        const delta = screenDeltaToSurface({ x: dx, y: dy }, svgRef?.current ?? null);

        if (delta) {
            actions.tools.panCamera({ dx: delta.x, dy: delta.y });
        }
    }, [actions, svgRef]);

    const schedulePan = useCallback(
        (dx: number, dy: number) => {
            pendingPan.current.dx += dx;
            pendingPan.current.dy += dy;

            if (panFrame.current !== null) {
                return;
            }

            panFrame.current = requestAnimationFrame(flushPan);
        },
        [flushPan]
    );

    const cancelPan = useCallback(() => {
        flushPan();

        const pan = panPointer.current;

        if (pan) {
            panPointer.current = null;
            setPanning(false);
            tryReleasePointerCapture(svgRef?.current, pan.id);
        }
    }, [flushPan, svgRef]);

    // Abandons the active gesture (if any) and releases its pointer capture.
    const cancelGesture = useCallback(() => {
        cancelPan();
        clearMove();
        handlePointer.current = null;
        const owner = actions.events.cancelGesture();

        if (owner !== null) {
            tryReleasePointerCapture(svgRef?.current, owner);
        }
    }, [actions, svgRef, cancelPan, clearMove]);

    useEffect(() => {
        window.addEventListener('blur', cancelGesture);

        return () => {
            window.removeEventListener('blur', cancelGesture);
            cancelGesture();
        };
    }, [cancelGesture]);

    const handlePointerDown: PointerEventHandler<SVGSVGElement> = (event) => {
        log('handlePointerDown', {
            button: event.button,
            buttons: event.buttons,
            x: event.clientX,
            y: event.clientY
        });

        if (contextMenu.visible) {
            return;
        }

        if ((event.buttons === 1 && handReady) || event.buttons === MIDDLE_BUTTON) {
            event.preventDefault();
            panPointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            setPanning(true);
            trySetPointerCapture(event.currentTarget, event.pointerId);

            return;
        }

        if (event.buttons !== 1) {
            return;
        }

        const svgEl = getSvgElement(event);

        if (!svgEl) {
            return;
        }

        flushPan();

        const position = toCanvas(event, svgEl);

        if (!position) {
            return;
        }

        const handle = getHandleTarget(event.target);
        const started = actions.events.beginGesture({
            pointerId: event.pointerId,
            position,
            handle,
            screenViewId: screenViewTarget(event.target),
            free: event.ctrlKey || event.metaKey,
            touch: event.pointerType === 'touch'
        });

        if (started) {
            handlePointer.current =
                handle && handle.type !== 'move' && handle.type !== 'rotate'
                    ? event.pointerId
                    : null;
            trySetPointerCapture(svgEl, event.pointerId);
        }
    };

    const handlePointerMove: PointerEventHandler<SVGSVGElement> = (event) => {
        log('handlePointerMove', {
            button: event.button,
            buttons: event.buttons,
            x: event.clientX,
            y: event.clientY
        });

        if (contextMenu.visible) {
            return;
        }

        const pan = panPointer.current;

        if (pan) {
            if (pan.id === event.pointerId) {
                schedulePan(event.clientX - pan.x, event.clientY - pan.y);
                pan.x = event.clientX;
                pan.y = event.clientY;
            }

            return;
        }

        const svgEl = getSvgElement(event);
        if (!svgEl) {
            return;
        }

        const { pointerId, clientX, clientY } = event;
        const screenViewId = screenViewTarget(event.target);
        const free = event.ctrlKey || event.metaKey;
        const move = () => {
            const position = screenToCanvas({ clientX, clientY }, svgEl, cameraRef.current);

            if (position) {
                actions.events.movePointer({
                    pointerId,
                    position,
                    screenViewId,
                    free,
                    canvasBacked
                });
            }
        };

        if (handlePointer.current !== null) {
            if (handlePointer.current !== pointerId) {
                return;
            }

            // Read layout and update the shape only once per painted frame.
            pendingMove.current = move;
            moveFrame.current ??= requestAnimationFrame(flushMove);

            return;
        }

        move();
    };

    const endPan = (event: ReactPointerEvent<SVGSVGElement>) => {
        if (panPointer.current?.id !== event.pointerId) {
            return false;
        }

        flushPan();
        panPointer.current = null;
        setPanning(false);
        tryReleasePointerCapture(getSvgElement(event), event.pointerId);

        return true;
    };

    const handlePointerUp: PointerEventHandler<SVGSVGElement> = (event) => {
        if (endPan(event)) {
            return;
        }

        if (handlePointer.current === event.pointerId) {
            clearMove();
            handlePointer.current = null;
        }

        log('handlePointerUp', {
            button: event.button,
            buttons: event.buttons,
            x: event.clientX,
            y: event.clientY
        });

        const svgEl = getSvgElement(event);
        const position = svgEl ? toCanvas(event, svgEl) : null;

        // Commit before releasing capture, whose lostpointercapture would cancel.
        if (position) {
            actions.events.endGesture({
                pointerId: event.pointerId,
                position,
                free: event.ctrlKey || event.metaKey
            });
        } else {
            actions.events.cancelGesture(event.pointerId);
        }

        tryReleasePointerCapture(svgEl, event.pointerId);
    };

    // The browser took the pointer away (pointercancel) or capture was lost:
    // abandon that pointer's gesture rather than committing it.
    const handlePointerInterrupted: PointerEventHandler<SVGSVGElement> = (event) => {
        if (endPan(event)) {
            return;
        }

        if (handlePointer.current === event.pointerId) {
            clearMove();
            handlePointer.current = null;
        }

        actions.events.cancelGesture(event.pointerId);
        tryReleasePointerCapture(svgRef?.current, event.pointerId);
    };

    // Touch Events carry the full contact list a pinch needs; single-contact
    // drags still go through the Pointer Events handlers above.
    const toContacts = (event: TouchEvent<SVGSVGElement>): TouchContact[] => {
        const svgEl = getSvgElement(event);

        return Array.from(event.touches).flatMap((touch) => {
            const point = clientToSurface(touch, svgEl);

            return point ? [{ id: touch.identifier, point }] : [];
        });
    };

    const handleTouchStart = (event: TouchEvent<SVGSVGElement>) => {
        if (contextMenu.visible || event.touches.length < 2) {
            return;
        }

        flushMove();
        actions.events.beginPinch(toContacts(event));
    };

    const handleTouchMove = (event: TouchEvent<SVGSVGElement>) => {
        if (event.touches.length < 2) {
            return;
        }

        actions.events.updatePinch(toContacts(event));
    };

    const handleTouchEnd = (event: TouchEvent<SVGSVGElement>) => {
        actions.events.endPinch(event.touches.length);
    };

    const handleMouseWheel = useCallback(
        (event: WheelEvent) => {
            // React's wheel listeners are passive. Cancel on the surface's native
            // listener so trackpad panning cannot navigate browser history.
            if (event.cancelable) {
                event.preventDefault();
            }

            log('handleMouseWheel', event.deltaX, event.deltaY);

            if (contextMenu.visible) {
                return;
            }

            const svgEl = svgRef?.current;

            if (!svgEl) {
                return;
            }

            if (event.ctrlKey) {
                const point = clientToSurface(event, svgEl);

                if (!point) {
                    return;
                }

                flushPan();

                // Delegate to the action so the zoom is computed against the live
                // camera state, not a stale closure — this prevents drift when
                // wheel events arrive faster than React re-renders.
                actions.tools.zoomAtPoint({ point, deltaY: event.deltaY });

                return;
            }

            if (!Number.isFinite(event.deltaX) || !Number.isFinite(event.deltaY)) {
                return;
            }

            // Collect screen deltas here; read the SVG matrix once in the frame,
            // instead of forcing a layout read for every trackpad event.
            schedulePan(-event.deltaX, -event.deltaY);
        },
        [log, actions, contextMenu.visible, svgRef, schedulePan, flushPan]
    );

    useEffect(() => {
        const svgEl = svgRef?.current;

        svgEl?.addEventListener('wheel', handleMouseWheel, { passive: false });

        return () => svgEl?.removeEventListener('wheel', handleMouseWheel);
    }, [svgRef, handleMouseWheel]);

    const handleContextMenu = useCallback(
        (event: MouseEvent<SVGSVGElement>) => {
            event.preventDefault();
            cancelGesture();
            const svgEl = getSvgElement(event);
            const canvasPoint = svgEl && screenToCanvas(event.nativeEvent, svgEl, camera);

            if (!canvasPoint) {
                return;
            }

            actions.ui.displayContextMenu({
                position: { x: event.clientX, y: event.clientY },
                canvasPoint,
                screenViewId: screenViewTarget(event.target)
            });
        },
        [actions, camera, cancelGesture, getSvgElement]
    );

    // The release before it left the pointer where the shape was double-clicked.
    const handleDoubleClick = useCallback(() => {
        if (!actions.enterGroupAtPointer()) {
            actions.editTextAtPointer();
        }
    }, [actions]);

    const handlePointerLeave = useCallback(() => {
        actions.events.leaveSurface();
    }, [actions]);

    return {
        pan: panning ? 'grabbing' : handReady ? 'grab' : undefined,
        handleContextMenu,
        handlePointerLeave,
        handleDoubleClick,
        handlePointerCancel: handlePointerInterrupted,
        handleLostPointerCapture: handlePointerInterrupted,
        handlePointerDown,
        handlePointerMove,
        handlePointerUp,
        handleTouchCancel: handleTouchEnd,
        handleTouchEnd,
        handleTouchMove,
        handleTouchStart
    };
};
