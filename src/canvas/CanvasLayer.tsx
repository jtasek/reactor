import React, { type FC, useEffect, useRef } from 'react';
import { useEffects } from 'src/app/hooks';
import type { Application } from 'src/app/types';
import { type ActionRecord, useStore } from 'src/store';
import { CanvasRenderer } from './CanvasRenderer';
import type { ImageDrawSource } from './renderShape';
import styles from './styles.css';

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

        let disposed = false;
        const images = new Map<string, HTMLImageElement>();
        const pending = new Set<string>();
        const retryAfter = new Map<string, number>();
        const MISSING_ASSET_RETRY_MS = 5000;

        const loadUrl = (key: string, url: string) => {
            if (disposed || typeof Image === 'undefined') {
                return;
            }
            const img = new Image();
            img.onload = () => {
                if (!disposed) {
                    renderer.scheduleRender();
                }
            };
            img.src = url;
            images.set(key, img);
        };

        const resolveImage = (
            source: string
        ): (CanvasImageSource & ImageDrawSource) | undefined => {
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
            if (
                source.startsWith('data:') ||
                source.startsWith('blob:') ||
                source.startsWith('http://') ||
                source.startsWith('https://')
            ) {
                loadUrl(source, source);
                return images.get(source);
            }
            pending.add(source);
            const documentId = store.state.currentDocumentId;
            void assets
                .url(source, documentId)
                .then(
                    (url) => {
                        if (url && !disposed) {
                            retryAfter.delete(source);
                            loadUrl(source, url);
                        } else {
                            retryAfter.set(source, Date.now() + MISSING_ASSET_RETRY_MS);
                        }
                    },
                    () => {
                        retryAfter.set(source, Date.now() + MISSING_ASSET_RETRY_MS);
                    }
                )
                .finally(() => {
                    pending.delete(source);
                });
            return undefined;
        };

        const readThemeColors = () => {
            const computed = typeof window !== 'undefined' ? getComputedStyle(canvas) : undefined;
            return {
                defaultStroke:
                    computed?.getPropertyValue('--shape-stroke-color').trim() || '#111827',
                defaultTextColor: computed?.getPropertyValue('--text-color').trim() || '#111827'
            };
        };

        let themeColors = readThemeColors();
        const renderer = new CanvasRenderer(canvas, {
            getDocument: () => store.state.currentDocument,
            getViews: () => store.state.currentDocument.screenViewGeometry,
            getContext: () => store.state.previewModes[store.state.currentDocumentId] ?? {},
            resolveImage,
            getThemeColors: () => themeColors
        });

        let themeObserver: MutationObserver | null = null;
        if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
            themeObserver = new MutationObserver(() => {
                themeColors = readThemeColors();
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
                path.startsWith('previewModes') ||
                path.startsWith('session')
            ) {
                renderer.scheduleRender();
            }
        });

        return () => {
            disposed = true;
            stop();
            themeObserver?.disconnect();
            renderer.dispose();
            images.clear();
            pending.clear();
            retryAfter.clear();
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
