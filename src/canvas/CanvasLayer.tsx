import React, { type FC, useEffect, useRef } from 'react';
import { useEffects } from 'src/app/hooks';
import type { Application } from 'src/app/types';
import { type ActionRecord, useStore } from 'src/store';
import { CanvasRenderer } from './CanvasRenderer';
import { DEFAULT_CANVAS_COLOR, type ImageDrawSource } from './renderShape';
import styles from './styles.css';

const MISSING_ASSET_RETRY_MS = 5000;
const DIRECT_URL_PREFIXES = ['data:', 'blob:', 'http://', 'https://'];

interface AssetUrlResolver {
    url: (source: string, documentId?: string) => Promise<string | undefined>;
}

/**
 * Manages asynchronous `HTMLImageElement` loading and missing-asset retry backoff
 * for the Canvas 2D renderer.
 */
function createCanvasImageCache(
    assets: AssetUrlResolver,
    getDocumentId: () => string,
    onUpdate: () => void
) {
    let disposed = false;
    const images = new Map<string, HTMLImageElement>();
    const pending = new Set<string>();
    const retryAfter = new Map<string, number>();
    const retryTimers = new Set<number>();

    // Wake an idle surface once. Further failures wait for a normal repaint
    // so a permanently missing asset cannot keep the editor polling.
    const markMissing = (source: string) => {
        if (disposed) {
            return;
        }
        if (!retryAfter.has(source)) {
            const timer = window.setTimeout(() => {
                retryTimers.delete(timer);
                onUpdate();
            }, MISSING_ASSET_RETRY_MS);
            retryTimers.add(timer);
        }
        retryAfter.set(source, Date.now() + MISSING_ASSET_RETRY_MS);
    };

    const loadUrl = (key: string, url: string) => {
        if (disposed || typeof Image === 'undefined') {
            return;
        }
        const img = new Image();
        img.onload = () => {
            if (!disposed) {
                retryAfter.delete(key);
                onUpdate();
            }
        };
        img.onerror = () => {
            images.delete(key);
            markMissing(key);
        };
        img.src = url;
        images.set(key, img);
    };

    const resolve = (source: string): (CanvasImageSource & ImageDrawSource) | undefined => {
        const cached = images.get(source);
        if (cached) {
            return cached;
        }
        if (pending.has(source)) {
            return undefined;
        }
        const nextRetry = retryAfter.get(source);
        if (nextRetry !== undefined && Date.now() < nextRetry) {
            return undefined;
        }
        if (DIRECT_URL_PREFIXES.some((prefix) => source.startsWith(prefix))) {
            loadUrl(source, source);
            return images.get(source);
        }
        pending.add(source);
        void assets
            .url(source, getDocumentId())
            .then(
                (url) => {
                    if (url && !disposed) {
                        loadUrl(source, url);
                    } else {
                        markMissing(source);
                    }
                },
                () => markMissing(source)
            )
            .finally(() => {
                pending.delete(source);
            });
        return undefined;
    };

    const dispose = () => {
        disposed = true;
        images.clear();
        pending.clear();
        retryTimers.forEach((timer) => window.clearTimeout(timer));
        retryTimers.clear();
        retryAfter.clear();
    };

    return { resolve, dispose };
}

function readCanvasThemeColors(canvas: HTMLCanvasElement) {
    const computed = typeof window !== 'undefined' ? getComputedStyle(canvas) : undefined;
    return {
        defaultStroke:
            computed?.getPropertyValue('--shape-stroke-color').trim() || DEFAULT_CANVAS_COLOR,
        defaultTextColor: computed?.getPropertyValue('--text-color').trim() || DEFAULT_CANVAS_COLOR
    };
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
            getViews: () => store.state.currentDocument.screenViewGeometry,
            getContext: () => store.state.previewModes[store.state.currentDocumentId] ?? {},
            resolveImage: imageCache.resolve,
            getThemeColors: () => themeColors
        });

        let themeObserver: MutationObserver | null = null;
        if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
            themeObserver = new MutationObserver(() => {
                themeColors = readCanvasThemeColors(canvas);
                renderer.scheduleRender();
            });
            themeObserver.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ['class', 'data-theme']
            });
        }

        renderer.renderNow();

        const stop = store.addMutationListener(({ path }) => {
            if (
                path.startsWith('documents') ||
                path === 'currentDocumentId' ||
                path === 'editorReady' ||
                path.startsWith('previewModes') ||
                path.startsWith('session')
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
        <canvas
            ref={canvasRef}
            className={className ? `${styles.canvas} ${className}` : styles.canvas}
            aria-hidden="true"
        />
    );
};
