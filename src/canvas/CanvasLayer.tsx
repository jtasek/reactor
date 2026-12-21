import React, { type FC, useEffect, useRef } from 'react';
import type { Context } from 'src/app';
import { useCamera, useEffects } from 'src/app/hooks';
import { visibleScreenViews } from 'src/app/screenViewEditing';
import type { Document } from 'src/app/types';
import type { Gesture } from 'src/events/types';
import { type ActionRecord, type Mutation, useStore } from 'src/store';
import { CanvasRenderer } from './CanvasRenderer';
import { createCanvasImageCache } from './canvasImageCache';
import { DEFAULT_CANVAS_COLOR } from './renderShape';
import styles from './styles.css';

const EMPTY_IDS: ReadonlySet<string> = new Set();
const VIEW_ORIGIN = { x: 0, y: 0 };
const REBUILD_ROOTS = new Set([
    'currentDocumentId',
    'editorReady',
    'previewModes',
    'editingText',
    'componentEditingReturn'
]);
const IGNORED_DOC_FIELDS = new Set(['shapeSelection', 'selectedFrameId', 'modified', 'modifiedBy']);

const MAX_FRAME_DEPTH = 64;

function isOwnedByScreen(frames: Document['frames'], frameId: string | undefined): boolean {
    let current = frameId;

    for (let depth = 0; current && depth < MAX_FRAME_DEPTH; depth += 1) {
        const frame = frames[current];
        if (!frame) {
            return false;
        }

        if (!frame.parentFrameId) {
            return frame.kind === 'screen';
        }

        current = frame.parentFrameId;
    }

    return false;
}

function activeGestureShapeIds(gesture: Gesture): ReadonlySet<string> {
    if ('screenView' in gesture && gesture.screenView) {
        return EMPTY_IDS;
    }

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
        ('screenView' in gesture && gesture.screenView) ||
        !('shapes' in gesture) ||
        !Object.hasOwn(gesture.shapes, id)
    ) {
        return false;
    }

    // Component sources, screen source shapes, and layout-managed children can change other geometry.
    const document = state.currentDocument;
    const parentId = document.shapes[id]?.parentFrameId;
    if (isOwnedByScreen(document.frames, parentId)) {
        return false;
    }

    const parent = parentId ? document.frames[parentId] : undefined;

    return !parent?.stack && !parent?.sizing && !document.componentMembersIds.has(id);
}

function repaintForMutation(
    state: Context['state'],
    { path, delimiter }: Mutation
): 'ignore' | 'reuse' | 'rebuild' {
    // Drop pre-edit pixels even if a gesture finishes before its first animation frame.
    if (path === 'events.pointer.gesture') {
        return 'shapes' in state.events.pointer.gesture ? 'rebuild' : 'reuse';
    }

    if (path === 'events.pointer.screenView') {
        return 'rebuild';
    }

    const [root, documentId, field, shapeId, property] = path.split(delimiter);
    if (root !== 'documents') {
        return REBUILD_ROOTS.has(root) ? 'rebuild' : 'ignore';
    }

    if (
        documentId !== state.currentDocumentId ||
        IGNORED_DOC_FIELDS.has(field) ||
        (field === 'shapes' && property === 'selected')
    ) {
        return 'ignore';
    }

    if (
        field === 'camera' ||
        (field === 'shapes' && shapeId && changesOnlyActiveShape(state, shapeId, property))
    ) {
        return 'reuse';
    }

    return 'rebuild';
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
            includeScreenViews: true,
            getViews: () => visibleScreenViews(store.state, VIEW_ORIGIN).views,
            getActiveShapeIds: () => activeGestureShapeIds(store.state.events.pointer.gesture),
            editingShapeId: () => {
                const { editingText, currentDocumentId } = store.state;

                return editingText?.documentId === currentDocumentId
                    ? editingText.shapeId
                    : undefined;
            },
            editingViewId: () => {
                const { editingText, currentDocumentId } = store.state;

                return editingText?.documentId === currentDocumentId
                    ? editingText.viewId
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

        const stop = store.addMutationListener((mutation) => {
            const repaint = repaintForMutation(store.state, mutation);
            if (repaint === 'ignore') {
                return;
            }

            if (repaint === 'rebuild') {
                renderer.invalidateStatic();
            }

            renderer.scheduleRender();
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
