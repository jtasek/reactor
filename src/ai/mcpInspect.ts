import { documentRevision } from 'src/app/documentRevision';
import type { Application, Document } from 'src/app/types';
import type { McpInspectScope } from 'src/shared/mcp';
import { ContextError, dataDocumentContext, documentContext, flowDocumentContext } from './context';

/** Strips sample record values/names so MCP inspection defaults to schema and design metadata. */
function withoutRecordValues(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(withoutRecordValues);
    }
    if (value !== null && typeof value === 'object') {
        const result: Record<string, unknown> = {};

        for (const [key, entry] of Object.entries(value)) {
            if (key === 'records') {
                continue;
            }
            result[key] = withoutRecordValues(entry);
        }

        return result;
    }

    return value;
}

/**
 * Builds a bounded, read-only `inspect_app` snapshot for the paired document,
 * carrying the synchronous G2 revision and schema/design metadata without record values.
 */
export function inspectAppSnapshot(
    state: Application,
    documentId: string,
    {
        scope = 'overview',
        selectedFieldId
    }: {
        scope?: McpInspectScope;
        selectedFieldId?: string;
    } = {}
): {
    documentId: string;
    revision: string;
    scope: McpInspectScope;
    context: Record<string, unknown>;
} {
    const source = state.documents[documentId];

    if (!source) {
        throw new Error(`Document ${documentId} is not open.`);
    }

    const revision = documentRevision(state, documentId);
    // Flow descriptions resolve references to record labels. Hide the values before
    // building any context, keeping IDs and order for validation and record counts.
    const document = Object.create(source, {
        dataRecords: {
            value: Object.fromEntries(
                Object.values(source.dataRecords).map(({ id, entityId, order }) => [
                    id,
                    { id, entityId, order, values: {} }
                ])
            )
        }
    }) as Document;
    let raw: object;

    switch (scope) {
        case 'overview': {
            const overview = Object.create(document, {
                selectedShapesIds: { value: [], enumerable: true },
                selectedFrameId: { value: undefined, enumerable: true }
            }) as Document;
            raw = documentContext(overview);
            break;
        }
        case 'selection':
            if (
                !document.selectedShapesIds.length &&
                !document.frames[document.selectedFrameId ?? '']
            ) {
                throw new ContextError('Select a shape or frame before inspecting the selection.');
            }
            raw = documentContext(document);
            break;
        case 'data':
            raw = dataDocumentContext(document, selectedFieldId);
            break;
        case 'flow':
            raw = flowDocumentContext(document);
            break;
    }

    return {
        documentId,
        revision,
        scope,
        context: withoutRecordValues(raw) as Record<string, unknown>
    };
}
