import { useAppState } from '../app/hooks';
import { sessionDocument, type RecordSession } from './recordForms';
import type { PreviewDrawing } from '../shared/previewProtocol';
import {
    projectPreview,
    type PreviewSession,
    type PreviewDiagnostic,
    type PreviewInspection
} from './project';

export interface PreviewProjection {
    drawing: PreviewDrawing | null;
    serialized: string | null;
    problem: string | null;
    warnings: string[];
    diagnostics: PreviewDiagnostic[];
}

/** Read the drawing while the reactive store tracks its actual dependencies. Image preparation
 * and final validation happen before transmission. Serialization avoids rebuilding an
 * unchanged view after selection-only edits. */
export const usePreviewProjection = (
    inspection: PreviewInspection,
    session: PreviewSession,
    records: RecordSession
) =>
    useAppState((state): PreviewProjection => {
        const document = sessionDocument(state.currentDocument, records);
        const warnings: string[] = [];
        const diagnostics: PreviewDiagnostic[] = [];
        // One entry per record and message, even when a source child is drawn by many instances.
        const namedDiagnostics = () =>
            [
                ...new Map(
                    diagnostics.map((item) => [`${item.kind}\n${item.id}\n${item.message}`, item])
                ).values()
            ].map((item) => ({
                ...item,
                name:
                    document.frames[item.id]?.name ??
                    document.shapes[item.id]?.name ??
                    Object.values(document.components).find((source) =>
                        source.shapesIds.includes(item.id)
                    )?.name
            }));
        try {
            const drawing = projectPreview(
                document,
                {},
                warnings,
                session,
                inspection,
                diagnostics
            );

            return {
                drawing,
                serialized: JSON.stringify(drawing),
                problem: null,
                warnings: [...new Set(warnings)],
                diagnostics: namedDiagnostics()
            };
        } catch (error) {
            return {
                drawing: null,
                serialized: null,
                problem: error instanceof Error ? error.message : 'Prototype could not be updated.',
                warnings: [],
                diagnostics: namedDiagnostics()
            };
        }
    });
