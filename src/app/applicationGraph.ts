import type { Document } from './types';

/** Parses a `DataList.fields` value: either a direct `fieldId` or `refFieldId.targetFieldId`. */
export function parseListFieldRef(ref: string): { fieldId: string; subFieldId?: string } {
    const dot = ref.indexOf('.');
    if (dot === -1) {
        return { fieldId: ref };
    }
    const fieldId = ref.slice(0, dot);
    const subFieldId = ref.slice(dot + 1);
    if (!fieldId || !subFieldId || subFieldId.includes('.')) {
        return { fieldId: '' };
    }

    return { fieldId, subFieldId };
}

export interface FieldUse {
    instanceId: string;
    propertyId: string;
    fieldPath: string[];
}

/** Index authored mappings once, independent of the number of records and Page sizes. */
export function fieldUses(document: Document) {
    const uses = new Map<string, FieldUse[]>();
    for (const shape of Object.values(document.shapes)) {
        if (shape.type !== 'instance' || !shape.dataList) {
            continue;
        }
        for (const [propertyId, ref] of Object.entries(shape.dataList.fields)) {
            const { fieldId, subFieldId } = parseListFieldRef(ref);
            if (!fieldId) {
                continue;
            }
            const fieldPath = subFieldId ? [fieldId, subFieldId] : [fieldId];
            const use = { instanceId: shape.id, propertyId, fieldPath };
            for (const id of new Set(fieldPath)) {
                const entries = uses.get(id) ?? [];
                entries.push(use);
                uses.set(id, entries);
            }
        }
    }

    return uses;
}

/** A reference points at an entity even when no component reads any of its fields. */
export function incomingReferences(document: Document, entityId: string) {
    return Object.values(document.dataFields).filter(
        (field) =>
            field.type === 'reference' &&
            field.targetEntityId === entityId &&
            field.entityId !== entityId
    );
}
