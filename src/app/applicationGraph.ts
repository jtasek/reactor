import { conditionFields } from './expressions';
import { effectiveActivation, inheritedActivation } from './screenInteractions';
import { screenOwners } from './screenViews';
import type { Document, InstanceShape, RecordFieldAction } from './types';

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

export type InstanceFieldUse =
    | { kind: 'read'; instanceId: string; propertyId: string; fieldPath: string[] }
    | {
          kind: 'write';
          instanceId: string;
          entityId: string;
          fieldId: string;
          change: RecordFieldAction['change'];
          inherited: boolean;
      };

export type FieldUse =
    | InstanceFieldUse
    | { kind: 'rule'; ruleId: string; entityId: string; messageOnly: boolean };

export function recordWrite(document: Document, instance: InstanceShape) {
    const component = document.components[instance.componentId];
    const action = component && effectiveActivation(component, instance);

    return action?.type === 'recordField' ? action : undefined;
}

/** A repeated control acts on its row. Other controls use a record shown on their page. */
export function recordTargets(document: Document) {
    const owners = screenOwners(document.frames);
    const details = new Map<string, Set<string>>();
    for (const shape of Object.values(document.shapes)) {
        if (shape.type !== 'instance' || shape.dataList?.mode !== 'record') {
            continue;
        }
        const page = owners.get(shape.parentFrameId ?? '');
        if (page) {
            const entities = details.get(page) ?? new Set<string>();
            entities.add(shape.dataList.entityId);
            details.set(page, entities);
        }
    }

    return (instance: InstanceShape) => {
        const page = owners.get(instance.parentFrameId ?? '');
        if (!page) {
            return [];
        }
        const list = instance.dataList;

        return list && list.mode !== 'record' ? [list.entityId] : [...(details.get(page) ?? [])];
    };
}

/** Index authored uses once, independent of the number of records and Page sizes.
 * Keep even missing field IDs so a surviving source can still identify its target. */
export function fieldUses(document: Document) {
    const uses = new Map<string, FieldUse[]>();
    const add = (fieldId: string, use: FieldUse) => {
        const entries = uses.get(fieldId) ?? [];
        entries.push(use);
        uses.set(fieldId, entries);
    };

    for (const shape of Object.values(document.shapes)) {
        if (shape.type !== 'instance') {
            continue;
        }
        const instanceId = shape.id;
        for (const [propertyId, ref] of Object.entries(shape.dataList?.fields ?? {})) {
            const { fieldId, subFieldId } = parseListFieldRef(ref);
            if (!fieldId) {
                continue;
            }
            const fieldPath = subFieldId ? [fieldId, subFieldId] : [fieldId];
            for (const id of new Set(fieldPath)) {
                add(id, { kind: 'read', instanceId, propertyId, fieldPath });
            }
        }
        const write = recordWrite(document, shape);
        if (write) {
            add(write.fieldId, {
                kind: 'write',
                instanceId,
                entityId: write.entityId,
                fieldId: write.fieldId,
                change: write.change,
                inherited: inheritedActivation(shape)
            });
        }
    }

    for (const rule of Object.values(document.dataRules)) {
        const fields = new Set([
            ...conditionFields(rule.check),
            ...(rule.when ? conditionFields(rule.when) : [])
        ]);
        const source = { kind: 'rule', ruleId: rule.id, entityId: rule.entityId } as const;
        for (const id of fields) {
            add(id, { ...source, messageOnly: false });
        }
        if (rule.fieldId && !fields.has(rule.fieldId)) {
            add(rule.fieldId, { ...source, messageOnly: true });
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
