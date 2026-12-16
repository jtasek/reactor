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
const IGNORED_DOC_FIELDS = new Set(['shapeSelection', 'selectedFrameId', 'modified', 'modifiedBy']);

function activeGestureShapeIds(gesture: Gesture): ReadonlySet<string> {
    if ('shapes' in gesture && gesture.shapes) {
        return new Set(Object.keys(gesture.shapes));
    }

    return EMPTY_IDS;
}

function changesOnlyActiveShape(state: Context['state'], id: string, field: string | undefined) {
    const { gesture } = state.events.pointer;
    if (
        !field ||
        field === 'order' ||
        field === 'parentFrameId' ||
        !('shapes' in gesture) ||
        !Object.hasOwn(gesture.shapes, id)
    ) {
        return false;
    }

    // Component sources and layout-managed children can change other shapes' geometry.
    const document = state.currentDocument;
    const parentId = document.shapes[id]?.parentFrameId;
    const parent = parentId ? document.frames[parentId] : undefined;

    return !parent?.stack && !parent?.sizing && !document.componentMembersIds.has(id);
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

        const stop = store.addMutationListener(({ path, delimiter }) => {
            const segments = path.split(delimiter);
            const [root, second, third, fourth, fifth] = segments;

            if (
                root === 'events' &&
                second === 'pointer' &&
                third === 'gesture' &&
                segments.length === 3
            ) {
                // A whole edit can finish before the first animation frame. Drop pre-edit pixels.
                if ('shapes' in store.state.events.pointer.gesture) {
                    renderer.invalidateStatic();
                }

                renderer.scheduleRender();

                return;
            }

            if (root === 'documents') {
                const docId = store.state.currentDocumentId;
                if (second !== docId) {
                    return;
                }
                if (third === 'camera') {
                    // Camera pan/zoom preserves static scene version so pan-blit can reuse pixels.
                    renderer.scheduleRender();
                    return;
                }
                if (
                    (third && IGNORED_DOC_FIELDS.has(third)) ||
                    (third === 'shapes' && fifth === 'selected')
                ) {
                    return;
                }
                const activeOnly =
                    third === 'shapes' &&
                    fourth &&
                    changesOnlyActiveShape(store.state, fourth, fifth);

                if (!activeOnly) {
                    renderer.invalidateStatic();
                }

                renderer.scheduleRender();
                return;
            }

            if (
                root === 'currentDocumentId' ||
                root === 'editorReady' ||
                root === 'previewModes' ||
                root === 'editingText'
            ) {
                renderer.invalidateStatic();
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
