import { screenOwners } from './screenViews';
import { variantTargets, prototypeTargets, bindingHidesControl } from './interactiveVariants';
import { useAppState } from './hooks';
import {
    effectiveRoleSettings,
    resolveComponentRole,
    startingRoleLinks,
    ROLE_PROPERTIES
} from './componentRoles';
import type { ComponentRole, Document } from './types';
import type { DataField, DataValue } from './dataTypes';
import { resolveComponentProp } from './componentProps';
import { isReadOnly } from './documentAccess';
import { untracked } from './untracked';
import { isShapeLocked } from './utils';
import { orderedScreens } from './screens';
import { effectiveActivation, inheritedActivation } from './screenInteractions';
import { dataFields, fieldChoices } from './data';
import {
    booleanVisibility,
    describeCondition,
    describeRecordFieldAction,
    recordFieldActionProblem,
    stateEquals,
    stateType,
    visibilityProblems,
    visibilityStates,
    stateProperty,
    conditionDecidesVisibility
} from './prototypeState';
import type { Condition } from '../shared/conditions';

/** Today where the person is, as YYYY-MM-DD. Written out, as asking for a locale's date is slow. */
function today() {
    const now = new Date();
    const twoDigits = (part: number) => String(part).padStart(2, '0');

    return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}-${twoDigits(now.getDate())}`;
}

/** What a new “Set to” action starts with; never empty when there is a value, as fields can be required. */
function initialActionValue(document: Document, field: DataField): DataValue {
    switch (field.type) {
        case 'boolean':
            return true;
        case 'number':
            return 0;
        case 'date':
            return today();
        case 'choice':
            return field.options?.[0] ?? null;
        case 'reference':
            return (
                Object.values(document.dataRecords).find(
                    (record) => record.entityId === field.targetEntityId
                )?.id ?? null
            );
        default:
            return field.name;
    }
}

export const useRoleEditor = (componentId?: string, instanceId?: string) =>
    useAppState((state) => {
        const document = state.currentDocument;
        const shape = instanceId === undefined ? undefined : document.shapes[instanceId];
        const instance = shape?.type === 'instance' ? shape : undefined;
        const component = document.components[instance?.componentId ?? componentId ?? ''];
        if (!component || (instanceId !== undefined && !instance)) {
            return null;
        }
        const settings = effectiveRoleSettings(component, instance);
        const fields = settings.role === 'none' ? [] : ROLE_PROPERTIES[settings.role];

        // A variant draws for its family, whose action applies to every variant.
        const family = instance
            ? undefined
            : Object.values(document.components).find((item) =>
                  item.variantIds?.includes(component.id)
              );

        const owner = instance?.parentFrameId
            ? screenOwners(document.frames).get(instance.parentFrameId)
            : undefined;

        const visibilityTargets = owner
            ? prototypeTargets(document, owner, instance?.parentFrameId)
            : [];

        const activation = effectiveActivation(family ?? component, instance);
        const recordAction = activation?.type === 'recordField' ? activation : undefined;

        return {
            documentId: document.id,
            states: Object.values(document.prototypeBooleans).map((value) => ({ ...value })),
            recordEntities: Object.values(document.dataEntities).map((entity) => ({
                id: entity.id,
                name: entity.name,
                fields: dataFields(document, entity.id).map((field) => ({
                    id: field.id,
                    name: field.name,
                    type: field.type,
                    // Worked out only for the field an action picks: finding a record reads them all.
                    initial: () => initialActionValue(untracked(document), field),
                    // Listing records is slow, so only the field being set gets its choices.
                    choices:
                        recordAction?.fieldId === field.id &&
                        (field.type === 'choice' || field.type === 'reference')
                            ? fieldChoices(document, field)
                            : undefined
                }))
            })),
            recordProblem: recordAction && recordFieldActionProblem(document, recordAction),
            recordChange: recordAction && describeRecordFieldAction(document, recordAction),
            visibleWhen: instance?.prototypeVisibleWhen
                ? (JSON.parse(JSON.stringify(instance.prototypeVisibleWhen)) as Condition)
                : undefined,
            visibilityProblems: instance?.prototypeVisibleWhen
                ? visibilityProblems(document, instance.prototypeVisibleWhen)
                : [],
            followed: instance ? booleanVisibility(document, instance) : undefined,
            visibilityText: instance?.prototypeVisibleWhen
                ? describeCondition(document, instance.prototypeVisibleWhen)
                : undefined,
            // States this instance cannot follow without hiding a control that toggles them.
            blockedStateIds: instance
                ? Object.values(document.prototypeBooleans)
                      .filter(
                          (value) =>
                              stateType(value) === 'boolean' &&
                              bindingHidesControl(document, instance, stateEquals(value.id, true))
                      )
                      .map((value) => value.id)
                : [],
            // A control that hid itself could only come back on Reset.
            visibilityTargets: visibilityTargets
                .filter((target) => {
                    const followed = booleanVisibility(document, target)?.stateId;

                    return (
                        target.id !== instanceId &&
                        !conditionDecidesVisibility(document, target) &&
                        !(followed && instance && visibilityStates(instance).includes(followed))
                    );
                })
                .map(({ id, name }) => ({ id, name })),
            // Text properties a state can show in the prototype; an input's value also takes typing.
            stateProperties: instance
                ? (component.props ?? [])
                      .filter((prop) => stateProperty(document, component.id, prop.id))
                      .map((prop) => ({
                          id: prop.id,
                          label: prop.label,
                          input: settings.role === 'input' && settings.props.value === prop.id,
                          stateId: instance.stateBindings?.[prop.id]
                      }))
                : [],
            prototypeVisible:
                instance && visibilityTargets.some((target) => target.id === instance.id)
                    ? (instance.prototypeVisible ?? true)
                    : undefined,
            settings: { ...settings, props: { ...settings.props } },
            activation,
            sourceActivation: effectiveActivation(family ?? component),
            variantTargets: (owner
                ? variantTargets(document, owner, instance?.parentFrameId)
                : []
            ).map((target) => ({
                id: target.id,
                name: target.name,
                variants: [
                    target.componentId,
                    ...(document.components[target.componentId].variantIds ?? [])
                ]
                    .filter((id) => Boolean(document.components[id]))
                    .map((id) => ({ id, name: document.components[id].name }))
            })),
            actionFamily: family?.name,
            actionInherited: Boolean(instance && inheritedActivation(instance)),
            screens: orderedScreens(document).map((frame) => ({ id: frame.id, name: frame.name })),
            inherited: Boolean(instance && !instance.interaction),
            sourceRole: component.interaction?.role ?? 'none',
            startingLinks: Object.fromEntries(
                (Object.keys(ROLE_PROPERTIES) as ComponentRole[]).map((role) => [
                    role,
                    startingRoleLinks(document, component, settings, role, instance)
                ])
            ) as Record<ComponentRole, Record<string, string>>,
            problems: resolveComponentRole(document, component, instance).problems,
            fields: fields.map((field) => ({
                ...field,
                choices: (component.props ?? []).flatMap((prop) => {
                    const resolved = resolveComponentProp(component, prop.id, document);

                    return resolved?.property.kind === field.kind
                        ? [{ id: prop.id, label: prop.label }]
                        : [];
                })
            })),
            disabled:
                document.locked ||
                isReadOnly(state) ||
                state.events.pointer.gesture.kind !== 'idle' ||
                (instance
                    ? isShapeLocked(document, instance.id)
                    : Boolean(component.library || component.locked))
        };
    });
