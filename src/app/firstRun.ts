import { useSyncExternalStore } from 'react';

const OPEN_AFTER_SIGN_IN_KEY = 'reactor:open-after-sign-in';
/** Set once the person has started a document here, from a template, blank or by drawing. */
const STARTED_KEY = 'reactor:first-run:started';
const listeners = new Set<() => void>();

const store = (key: string, value: string) => {
    try {
        localStorage.setItem(key, value);
    } catch {
        // Without storage the start panel shows again.
    }

    listeners.forEach((listener) => listener());
};

const started = () => {
    try {
        return localStorage.getItem(STARTED_KEY) !== null;
    } catch {
        return false;
    }
};

const subscribe = (listener: () => void) => {
    const fromOtherTab = (event: StorageEvent) => {
        if (event.key === STARTED_KEY) {
            listener();
        }
    };

    listeners.add(listener);
    window.addEventListener('storage', fromOtherTab);

    return () => {
        listeners.delete(listener);
        window.removeEventListener('storage', fromOtherTab);
    };
};

/** The person has started a document here, so the start panel is not offered again. */
export const markStarted = () => {
    if (!started()) {
        store(STARTED_KEY, 'true');
    }
};

/** Whether the person has started a document here. */
export const useStarted = () => useSyncExternalStore(subscribe, started, () => true);

/** How long after asking to sign in to share the document still opens again. */
const OPEN_AFTER_SIGN_IN_MS = 60 * 60 * 1000;

/** Signing in to share `documentId`: once it has moved into the account, it opens again. */
export const openAfterSignIn = (documentId: string) => {
    try {
        localStorage.setItem(
            OPEN_AFTER_SIGN_IN_KEY,
            JSON.stringify({ documentId, asked: Date.now() })
        );
    } catch {
        // The person opens it from Documents.
    }
};

/**
 * The document to open again after signing in, forgotten once read; an hour after the
 * question, as when the person kept the document in this browser, it is forgotten unread.
 */
export const takeOpenAfterSignIn = (exists: (documentId: string) => boolean) => {
    try {
        const text = localStorage.getItem(OPEN_AFTER_SIGN_IN_KEY);
        const value: unknown = text === null ? null : JSON.parse(text);

        if (
            !value ||
            typeof value !== 'object' ||
            !('documentId' in value) ||
            typeof value.documentId !== 'string' ||
            !('asked' in value) ||
            typeof value.asked !== 'number' ||
            Date.now() - value.asked > OPEN_AFTER_SIGN_IN_MS
        ) {
            if (text !== null) {
                localStorage.removeItem(OPEN_AFTER_SIGN_IN_KEY);
            }

            return null;
        }

        if (exists(value.documentId)) {
            localStorage.removeItem(OPEN_AFTER_SIGN_IN_KEY);

            return value.documentId;
        }
    } catch {
        // Nothing to open.
    }

    return null;
};
