import React, { type FC, useEffect, useRef } from 'react';
import { useCamera, useEffects } from 'src/app/hooks';
import type { Application } from 'src/app/types';
import { type ActionRecord, useStore } from 'src/store';
import { CanvasRenderer } from './CanvasRenderer';
import { createCanvasImageCache } from './canvasImageCache';
import { DEFAULT_CANVAS_COLOR } from './renderShape';
import styles from './styles.css';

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
    const store = useStore<Application, ActionRecord, Record<string, unknown>>();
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
            () => renderer.scheduleRender()
        );
        const renderer = new CanvasRenderer(canvas, {
            getDocument: () => store.state.currentDocument,
            shapesOnly: true,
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
            renderer.scheduleRender();
        });

        renderer.renderNow();

        const stop = store.addMutationListener(({ path }) => {
            if (
                path.startsWith('documents') ||
                path === 'currentDocumentId' ||
                path === 'editorReady' ||
                path.startsWith('previewModes') ||
                path.startsWith('editingText')
            ) {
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
