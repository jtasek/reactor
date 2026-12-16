import type { assets as editorAssets } from 'src/app/services/assets';

const MISSING_ASSET_RETRY_MS = 5000;
const DIRECT_URL_PREFIXES = ['data:', 'blob:', 'http://', 'https://'];

/**
 * Manages asynchronous `HTMLImageElement` loading and missing-asset retry backoff
 * for the Canvas 2D renderer.
 */
export function createCanvasImageCache(
    assets: Pick<typeof editorAssets, 'url'>,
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
            if (disposed) {
                return;
            }

            retryAfter.delete(key);
            onUpdate();
        };
        img.onerror = () => {
            images.delete(key);
            markMissing(key);
        };
        img.src = url;
        images.set(key, img);
    };

    const loadAsset = async (source: string) => {
        pending.add(source);
        try {
            const url = await assets.url(source, getDocumentId());
            if (!url) {
                markMissing(source);

                return;
            }

            loadUrl(source, url);
        } catch {
            markMissing(source);
        } finally {
            pending.delete(source);
        }
    };

    const resolve = (source: string): HTMLImageElement | undefined => {
        const cached = images.get(source);
        if (cached || pending.has(source) || disposed) {
            return cached;
        }

        const nextRetry = retryAfter.get(source);
        if (nextRetry !== undefined && Date.now() < nextRetry) {
            return undefined;
        }

        if (DIRECT_URL_PREFIXES.some((prefix) => source.startsWith(prefix))) {
            loadUrl(source, source);

            return images.get(source);
        }

        void loadAsset(source);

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
