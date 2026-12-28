import type { Notice } from './notices';
import type { UndoHistory } from './types';

export const EMPTY_HISTORY: UndoHistory = { canUndo: false, canRedo: false };

/**
 * Per-tab ephemeral editor session state that belongs to the viewer's current
 * window rather than any saved or synced document entity.
 */
export interface EditorSession {
    /** The shape currently hovered by the pointer, or null. */
    hoveredShapeId: string | null;
    /** Explorer search filter for the active document. */
    filter: string;
    /** Whether the built-in default canvas layer row is selected in Explorer. */
    surfaceSelected: boolean;
    /** Layer that newly created shapes automatically land on (null = unlayered). */
    activeLayerId: string | null;
    /** Layer isolated in this tab (shows only this layer + unlayered, overrides layer.visible). */
    isolatedLayerId: string | null;
    /** Selected layer IDs in the active document (dictionary for per-layer reactivity). */
    selectedLayerIds: Record<string, true>;
    /** Selected guide IDs in the active document (dictionary for per-guide reactivity). */
    selectedGuideIds: Record<string, true>;
    /** Undo/redo availability per document ID, maintained by Collaboration. */
    historyByDocument: Record<string, UndoHistory>;
    /** What the canvas tells of now, until it is taken back, closed or gone after a while. */
    notice: Notice | null;
    /** Whether the list of keyboard shortcuts is open. */
    shortcutsShown: boolean;
}

export function createSession(overrides: Partial<EditorSession> = {}): EditorSession {
    return {
        hoveredShapeId: null,
        filter: '',
        surfaceSelected: false,
        activeLayerId: null,
        isolatedLayerId: null,
        selectedLayerIds: {},
        selectedGuideIds: {},
        historyByDocument: {},
        notice: null,
        shortcutsShown: false,
        ...overrides
    };
}

/** Clears active-document ephemeral flags when switching or resetting documents. */
export function resetDocumentSession(session: EditorSession) {
    if (session.hoveredShapeId !== null) {
        session.hoveredShapeId = null;
    }
    if (session.filter !== '') {
        session.filter = '';
    }
    if (session.surfaceSelected) {
        session.surfaceSelected = false;
    }
    if (session.activeLayerId !== null) {
        session.activeLayerId = null;
    }
    if (session.isolatedLayerId !== null) {
        session.isolatedLayerId = null;
    }
    clearSelectedLayers(session);
    clearSelectedGuides(session);
}

/** Unselects every layer in the current document session. */
export function clearSelectedLayers(session: EditorSession) {
    for (const id of Object.keys(session.selectedLayerIds)) {
        delete session.selectedLayerIds[id];
    }
}

/** Returns whether `layerId` is selected in the active session. */
export function isLayerSelected(session: EditorSession, layerId: string): boolean {
    return Boolean(session.selectedLayerIds[layerId]);
}

/** Unselects every guide in the current document session. */
export function clearSelectedGuides(session: EditorSession) {
    for (const id of Object.keys(session.selectedGuideIds)) {
        delete session.selectedGuideIds[id];
    }
}

/** Returns whether `guideId` is selected in the active session. */
export function isGuideSelected(session: EditorSession, guideId: string): boolean {
    return Boolean(session.selectedGuideIds[guideId]);
}

/** Returns the undo/redo availability for `documentId` (defaults to the active document). */
export function documentHistory(
    state: { currentDocumentId: string; session: EditorSession },
    documentId = state.currentDocumentId
): UndoHistory {
    return state.session.historyByDocument[documentId] ?? EMPTY_HISTORY;
}
