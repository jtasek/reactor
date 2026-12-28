import type { Document, InstanceShape, PropertyValue } from './types';
import type { DataField, DataList, DataRecord } from './dataTypes';
import { acceptsComponentValue, resolveComponentProp, exposableProperties } from './componentProps';
import { dataFields, dataValueProblem, recordLabels } from './data';
import { instanceComponent } from './componentSource';
import { escapeTemplate } from './variables';

export const DEFAULT_LIST_GAP = 8;

/** Dates, choices and references all show as text in repeated lists and detail screens. */
const listValueType = (field: DataField) =>
    field.type === 'choice' || field.type === 'reference' || field.type === 'date'
        ? 'text'
        : field.type;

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

/** Resolves a direct field or a one-hop reference sub-field on `entityId`. */
export function resolveListField(
    document: Pick<Document, 'dataEntities' | 'dataFields'>,
    entityId: string,
    ref: string
): { field: DataField; via?: DataField } | undefined {
    const { fieldId, subFieldId } = parseListFieldRef(ref);
    const first = document.dataFields[fieldId];
    if (!first || first.entityId !== entityId) {
        return undefined;
    }
    if (subFieldId === undefined) {
        return { field: first };
    }
    if (first.type !== 'reference' || !first.targetEntityId) {
        return undefined;
    }
    if (!document.dataEntities[first.targetEntityId]) {
        return undefined;
    }
    const target = document.dataFields[subFieldId];
    if (!target || target.entityId !== first.targetEntityId) {
        return undefined;
    }

    return { field: target, via: first };
}

export function compatibleListField(
    document: Document,
    instance: InstanceShape,
    propId: string,
    field: DataField
) {
    const component = instanceComponent(document, instance);
    if (!component) {
        return false;
    }
    const resolved = resolveComponentProp(component, propId, document);

    return Boolean(
        resolved &&
        component.shapesIds.includes(resolved.prop.shapeId) &&
        exposableProperties(resolved.source, document).some(
            (property) => property.key === resolved.prop.key
        ) &&
        (resolved.property.kind === listValueType(field) ||
            (resolved.property.kind === 'color' && field.type === 'text'))
    );
}

/** All direct fields and one-hop reference sub-fields on `entityId` compatible with `propId`. */
export function listFieldOptions(
    document: Document,
    instance: InstanceShape,
    entityId: string,
    propId: string
): { id: string; name: string }[] {
    const fields = dataFields(document, entityId);
    const direct = fields
        .filter((field) => compatibleListField(document, instance, propId, field))
        .map(({ id, name }) => ({ id, name }));
    const throughReference = fields.flatMap((field) => {
        if (
            field.type !== 'reference' ||
            !field.targetEntityId ||
            !document.dataEntities[field.targetEntityId]
        ) {
            return [];
        }

        return dataFields(document, field.targetEntityId)
            .filter((target) => compatibleListField(document, instance, propId, target))
            .map((target) => ({
                id: `${field.id}.${target.id}`,
                name: `${field.name} → ${target.name}`
            }));
    });

    return [...direct, ...throughReference];
}

export function dataListProblems(
    document: Document,
    instance: InstanceShape,
    list: DataList
): string[] {
    if (!document.dataEntities[list.entityId]) {
        return ['The bound entity is unavailable. Choose an entity or remove the binding.'];
    }

    return Object.entries(list.fields).flatMap(([propId, fieldRef]) => {
        const resolved = resolveListField(document, list.entityId, fieldRef);

        return resolved && compatibleListField(document, instance, propId, resolved.field)
            ? []
            : [`Data mapping ${propId} refers to a missing or incompatible field or property.`];
    });
}

/** How many repeated lists use an entity or one of its fields; Data View warns before deleting. */
export function listsUsing(document: Document, target: { entityId?: string; fieldId?: string }) {
    return Object.values(document.shapes).filter((shape) => {
        if (shape.type !== 'instance' || !shape.dataList) {
            return false;
        }
        const list = shape.dataList;
        if (list.entityId === target.entityId) {
            return true;
        }

        return Object.values(list.fields).some((ref) => {
            const { fieldId, subFieldId } = parseListFieldRef(ref);
            if (
                target.fieldId !== undefined &&
                (fieldId === target.fieldId || subFieldId === target.fieldId)
            ) {
                return true;
            }
            if (target.entityId !== undefined && subFieldId !== undefined) {
                const via = document.dataFields[fieldId];

                return via?.type === 'reference' && via.targetEntityId === target.entityId;
            }

            return false;
        });
    }).length;
}

/**
 * Sample strings are literal content, never expressions or variable templates. A mapping or
 * value that can't be shown leaves the template value in place and is reported, so one
 * unfinished record or stale mapping never stops the whole Prototype.
 */
export function recordOverrides(
    document: Document,
    instance: InstanceShape,
    record: DataRecord,
    row: number,
    /** Referenced records' names by entity, shared across one list's rows. */
    labels = new Map<string, Map<string, string>>()
): { overrides: Record<string, PropertyValue | { variableId: string }>; problems: string[] } {
    const overrides = { ...instance.overrides };
    const problems: string[] = [];
    const component = instanceComponent(document, instance);
    const labelFor = (recordId: string) => {
        const entityId = document.dataRecords[recordId].entityId;
        if (!labels.has(entityId)) {
            labels.set(entityId, recordLabels(document, entityId));
        }

        return labels.get(entityId)!.get(recordId)!;
    };
    for (const [propId, fieldRef] of Object.entries(instance.dataList!.fields)) {
        const target = resolveListField(document, instance.dataList!.entityId, fieldRef);
        const resolved = component && resolveComponentProp(component, propId, document);
        if (
            !target ||
            !resolved ||
            !component.shapesIds.includes(resolved.prop.shapeId) ||
            !exposableProperties(resolved.source, document).some(
                (property) => property.key === resolved.prop.key
            )
        ) {
            problems.push(
                `Data mapping ${propId} refers to a missing or incompatible field or property; bound properties show the component value.`
            );
            continue;
        }
        let sourceRecord = record;
        if (target.via) {
            const refValue = record.values[target.via.id];
            const refProblem = dataValueProblem(document, target.via, refValue);
            if (refProblem) {
                problems.push(`Row ${row}: ${refProblem} The item shows the template value.`);
                continue;
            }
            if (refValue === null || refValue === undefined) {
                continue;
            }
            sourceRecord = document.dataRecords[String(refValue)];
        }
        const { field } = target;
        const value = sourceRecord.values[field.id];
        const problem = dataValueProblem(document, field, value);
        if (problem) {
            problems.push(`Row ${row}: ${problem} The item shows the template value.`);
            continue;
        }
        if (value === null || value === undefined) {
            continue;
        }
        const shown = field.type === 'reference' ? labelFor(String(value)) : value;
        if (!acceptsComponentValue(resolved.property, shown)) {
            problems.push(
                `Row ${row}: ${field.name} is incompatible with the item property; the item shows the template value.`
            );
            continue;
        }
        overrides[propId] =
            resolved.property.kind === 'text' ? escapeTemplate(String(shown)) : shown;
    }

    return { overrides, problems };
}
