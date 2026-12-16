import React, { type FC, useEffect, useRef } from 'react';
import type { Context } from 'src/app';
import { useCamera, useEffects } from 'src/app/hooks';
import type { Gesture } from 'src/events/types';
import { type ActionRecord, useStore } from 'src/store';
import { CanvasRenderer } from './CanvasRenderer';
import { createCanvasImageCache } from './canvasImageCache';
import { DEFAULT_CANVAS_COLOR } from './renderShape';
import styles from './styles.css';

const EMPTY_IDS: ReadonlySet<string> = new Set();

function activeGestureShapeIds(gesture: Gesture): ReadonlySet<string> {
    if ('shapes' in gesture && gesture.shapes) {
        return new Set(Object.keys(gesture.shapes));
    }

    return EMPTY_IDS;
}

/** Extracts the shape ID from a mutation path like `documents.<docId>.shapes.<shapeId>...`. */
function mutatedShapeId(path: string, documentId: string): string | null {
    const prefix = `documents.${documentId}.shapes.`;
    if (!path.startsWith(prefix)) {
        return null;
    }
    const rest = path.slice(prefix.length);
    const dot = rest.indexOf('.');

    return dot === -1 ? rest : rest.slice(0, dot);
}

function readCanvasThemeColors(canvas: HTMLCanvasElement) {
    const computed = getComputedStyle(canvas);

    return {
        defaultStroke:
            computed.getPropertyValue('--shape-stroke-color').trim() || DEFAULT_CANVAS_COLOR,
        defaultTextColor: computed.getPropertyValue('--text-color').trim() || DEFAULT_CANVAS_COLOR
    };
}

function observeCanvasTheme(onChange: () => void) {
    if (typeof MutationObserver === 'undefined') {
        return undefined;
    }

    const observer = new MutationObserver(onChange);
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'data-theme']
    });

    return observer;
}

interface Props {
    /** Optional CSS class override for the backing `<canvas>` element. */
    className?: string;
}

/**
 * Mounts an imperative Canvas 2D surface that subscribes directly to store
 * mutations (`addMutationListener`) so camera pan/zoom and shape edits repaint
 * via `requestAnimationFrame` without triggering React reconciliation.
 */
export const CanvasLayer: FC<Props> = ({ className }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const store = useStore<Context['state'], ActionRecord, Record<string, unknown>>();
    const { position, scale } = useCamera();
    const { assets } = useEffects();

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }

        let themeColors = readCanvasThemeColors(canvas);
        const imageCache = createCanvasImageCache(
            assets,
            () => store.state.currentDocumentId,
            () => {
                renderer.invalidateStatic();
                renderer.scheduleRender();
            }
        );
        const renderer = new CanvasRenderer(canvas, {
            getDocument: () => store.state.currentDocument,
            shapesOnly: true,
            getActiveShapeIds: () => activeGestureShapeIds(store.state.events.pointer.gesture),
            editingShapeId: () => {
                const { editingText, currentDocumentId } = store.state;

                return editingText?.documentId === currentDocumentId && !editingText.viewId
                    ? editingText.shapeId
                    : undefined;
            },
            getContext: () => store.state.previewModes[store.state.currentDocumentId] ?? {},
            resolveImage: imageCache.resolve,
            getThemeColors: () => themeColors
        });

        const themeObserver = observeCanvasTheme(() => {
            themeColors = readCanvasThemeColors(canvas);
            renderer.invalidateStatic();
            renderer.scheduleRender();
        });

        renderer.renderNow();

        const stop = store.addMutationListener(({ path }) => {
            if (path === 'events.pointer.gesture') {
                // Gesture start/end switches between static-cache mode and exact z-order full render.
                renderer.scheduleRender();
                return;
            }
            const docId = store.state.currentDocumentId;
            const cameraPrefix = `documents.${docId}.camera`;
            if (path === cameraPrefix || path.startsWith(`${cameraPrefix}.`)) {
                // Camera pan/zoom preserves static scene version so pan-blit can reuse pixels.
                renderer.scheduleRender();
                return;
            }
            if (
                path.startsWith('documents') ||
                path === 'currentDocumentId' ||
                path === 'editorReady' ||
                path.startsWith('previewModes') ||
                path.startsWith('editingText')
            ) {
                const activeIds = activeGestureShapeIds(store.state.events.pointer.gesture);
                const shapeId = mutatedShapeId(path, docId);
                const isComponentSource =
                    shapeId !== null &&
                    store.state.currentDocument.componentMembersIds.has(shapeId);
                if (!shapeId || !activeIds.has(shapeId) || isComponentSource) {
                    renderer.invalidateStatic();
                }
                renderer.scheduleRender();
            }
        });

        return () => {
            stop();
            themeObserver?.disconnect();
            renderer.dispose();
            imageCache.dispose();
        };
    }, [store, assets]);

    return (
        // CanvasRenderer applies the camera itself. Cancel the enclosing SVG transform.
        <foreignObject
            width="100%"
            height="100%"
            pointerEvents="none"
            transform={`scale(${1 / scale}) translate(${-position.x} ${-position.y})`}
        >
            <canvas
                ref={canvasRef}
                className={className ? `${styles.canvas} ${className}` : styles.canvas}
                aria-hidden="true"
            />
        </foreignObject>
    );
};
