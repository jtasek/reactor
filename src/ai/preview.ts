import { parseListFieldRef, recordWrite } from 'src/app/applicationGraph';
import { editorHelpers } from 'src/app/editorHelpers';
import { drawnBox } from 'src/app/membership';
import type { Operation } from 'src/app/operations';
import { describeRecordFieldAction } from 'src/app/prototypeState';
import { copyDocument } from 'src/app/services/documentStorage';
import type { Box, Document } from 'src/app/types';
import { rectToBox } from 'src/app/utils';
import { dataFields, recordLabel } from 'src/app/data';
import type { DataRecord } from 'src/app/dataTypes';

/** How many of an entity's proposed records the chat shows before Accept. */
export const SHOWN_PROPOSED_RECORDS = 5;

/** The records a proposal adds to one entity, as the chat shows them: its first rows as text. */
export interface ProposedRecords {
    entity: string;
    fields: string[];
    rows: string[][];
    total: number;
}

/** One data binding added, changed or removed by a proposal. */
export interface AffectedBinding {
    kind: 'read' | 'write';
    change: 'added' | 'changed' | 'removed';
    controlId: string;
    control: string;
    /** Exposed property name when a repeated list reads a field into a property. */
    property?: string;
    /** Human-readable target after the proposal (for added and changed bindings). */
    target?: string;
    /** Human-readable target before the proposal (for changed and removed bindings). */
    previous?: string;
}

interface BindingSnapshot {
    kind: 'read' | 'write';
    signature: string;
    controlId: string;
    control: string;
    property?: string;
    target: string;
}

function readTargetLabel(
    document: Document,
    entityId: string,
    ref: string,
    mode: 'list' | 'record'
): string {
    const entityName = document.dataEntities[entityId]?.name ?? entityId;
    const { fieldId, subFieldId } = parseListFieldRef(ref);
    const fieldName = document.dataFields[fieldId]?.name ?? (fieldId || ref);
    const suffix = mode === 'record' ? ' (current record)' : '';

    if (!subFieldId) {
        return `${entityName}.${fieldName}${suffix}`;
    }

    const subFieldName = document.dataFields[subFieldId]?.name ?? subFieldId;

    return `${entityName}.${fieldName} → ${subFieldName}${suffix}`;
}

function collectBindings(document: Document): Map<string, BindingSnapshot> {
    const bindings = new Map<string, BindingSnapshot>();

    for (const shape of Object.values(document.shapes)) {
        if (shape.type !== 'instance') {
            continue;
        }

        const component = document.components[shape.componentId];
        const control = shape.name || shape.id;

        if (shape.dataList) {
            const { entityId, fields } = shape.dataList;
            const mode = shape.dataList.mode ?? 'list';
            const entries = Object.entries(fields);

            if (entries.length === 0) {
                const entityName = document.dataEntities[entityId]?.name ?? entityId;
                bindings.set(`read:${shape.id}:`, {
                    kind: 'read',
                    signature: `${mode}:${entityId}:`,
                    controlId: shape.id,
                    control,
                    target:
                        mode === 'record'
                            ? `shows current ${entityName} record`
                            : `repeats over ${entityName}`
                });
            } else {
                for (const [propertyId, ref] of entries) {
                    const property =
                        component?.props?.find(({ id }) => id === propertyId)?.label ?? propertyId;
                    bindings.set(`read:${shape.id}:${propertyId}`, {
                        kind: 'read',
                        signature: `${mode}:${entityId}:${ref}`,
                        controlId: shape.id,
                        control,
                        property,
                        target: readTargetLabel(document, entityId, ref, mode)
                    });
                }
            }
        }

        const write = recordWrite(document, shape);
        if (write) {
            const detail =
                'value' in write
                    ? JSON.stringify(write.value)
                    : 'amount' in write
                      ? String(write.amount)
                      : '';
            bindings.set(`write:${shape.id}`, {
                kind: 'write',
                signature: `${write.entityId}:${write.fieldId}:${write.change}:${detail}`,
                controlId: shape.id,
                control,
                target: describeRecordFieldAction(document, write, true)
            });
        }
    }

    return bindings;
}

function affectedBindings(beforeDocument: Document, afterDocument: Document): AffectedBinding[] {
    const before = collectBindings(beforeDocument);
    const after = collectBindings(afterDocument);
    const affected: AffectedBinding[] = [];

    for (const [key, next] of after) {
        const previous = before.get(key);

        if (!previous) {
            affected.push({
                kind: next.kind,
                change: 'added',
                controlId: next.controlId,
                control: next.control,
                ...(next.property ? { property: next.property } : {}),
                target: next.target
            });
        } else if (previous.signature !== next.signature) {
            affected.push({
                kind: next.kind,
                change: 'changed',
                controlId: next.controlId,
                control: next.control,
                ...(next.property ? { property: next.property } : {}),
                previous: previous.target,
                target: next.target
            });
        }
    }

    for (const [key, previous] of before) {
        if (!after.has(key)) {
            affected.push({
                kind: previous.kind,
                change: 'removed',
                controlId: previous.controlId,
                control: previous.control,
                ...(previous.property ? { property: previous.property } : {}),
                previous: previous.target
            });
        }
    }

    return affected;
}

function proposedRecords(draft: Document, added: DataRecord[]): ProposedRecords[] {
    const byEntity = new Map<string, DataRecord[]>();
    added.forEach((record) =>
        byEntity.set(record.entityId, [...(byEntity.get(record.entityId) ?? []), record])
    );

    return [...byEntity].map(([entityId, records]) => {
        const fields = dataFields(draft, entityId);
        const shown = (field: (typeof fields)[number], record: DataRecord) => {
            const value = record.values[field.id];
            if (value === null || value === undefined) return '';
            if (field.type === 'reference') return recordLabel(draft, String(value));
            if (typeof value === 'boolean') return value ? 'Yes' : 'No';

            return String(value);
        };

        return {
            entity: draft.dataEntities[entityId].name,
            fields: fields.map(({ name }) => name),
            rows: records
                .slice(0, SHOWN_PROPOSED_RECORDS)
                .map((record) => fields.map((field) => shown(field, record))),
            total: records.length
        };
    });
}

/** What a proposal adds or changes, by ID, and where the items it deletes were. */
export interface ProposalChanges {
    ids: ReadonlySet<string>;
    removed: Box[];
}

function removedBox(document: Document, collection: 'shapes' | 'frames', id: string) {
    if (collection === 'frames') {
        const frame = document.frames[id];

        return frame ? rectToBox({ ...frame.position, ...frame.size }) : undefined;
    }

    const shape = document.shapes[id];

    try {
        return shape ? drawnBox(shape) : undefined;
    } catch {
        // A shape with no measurable box is simply not marked.
        return undefined;
    }
}

/** A disposable projection: no store, collaboration, persistence or undo effects. */
export function previewProposal(document: Document, operations: Operation[]) {
    const draft = copyDocument(document, document.id);
    const occupied = new Set([
        ...Object.keys(draft.frames),
        ...Object.keys(draft.shapes),
        ...Object.keys(draft.groups),
        ...Object.keys(draft.components),
        ...Object.keys(draft.variables),
        ...Object.keys(draft.dimensions),
        ...Object.keys(draft.dataEntities),
        ...Object.keys(draft.dataFields),
        ...Object.keys(draft.dataRecords)
    ]);
    let sequence = 0;
    const newId = () => {
        const id = `ai-preview-${sequence++}`;

        if (occupied.has(id)) {
            return newId();
        }

        occupied.add(id);

        return id;
    };
    const { stageBatch, writeBatch } = editorHelpers().operations;
    const result = stageBatch(draft, operations, newId);

    if (!result.valid) {
        return result;
    }

    const { staged } = result;
    const changes: ProposalChanges = {
        ids: new Set([
            ...staged.shapes.map(({ id }) => id),
            ...staged.updatedShapes.map(({ id }) => id),
            ...staged.frames.map(({ id }) => id),
            ...staged.updatedFrames.map(({ id }) => id),
            ...staged.groups.flatMap(({ shapesIds }) => shapesIds)
        ]),
        removed: [
            ...staged.deletedShapes.map((id) => removedBox(document, 'shapes', id)),
            ...staged.deletedFrames.map((id) => removedBox(document, 'frames', id))
        ].filter((box) => box !== undefined)
    };

    writeBatch(draft, staged);

    return {
        valid: true as const,
        document: draft,
        changes,
        bindings: affectedBindings(document, draft),
        records: proposedRecords(draft, staged.dataRecords)
    };
}
