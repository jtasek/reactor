import type { Document, Shape, Frame, InstanceShape, ActivationAction } from 'src/app/types';
import type { DataField } from 'src/app/dataTypes';
import { readEntity } from 'src/app/services/documentStorage';
import { TEMPLATE_PART, templateVariable } from 'src/app/variableResolver';
import { describeComponentProp } from 'src/app/componentProps';
import { effectiveRoleSettings, resolveComponentRole } from 'src/app/componentRoles';
import { resolveModes } from 'src/app/inheritedModes';
import { describeVariable } from 'src/app/variableDescription';
import { componentSource, sourceMembers } from 'src/app/componentSource';
import { dataFields, dataRecords, recordLabels, runnableRules } from 'src/app/data';
import { fieldUses, parseListFieldRef, recordTargets } from 'src/app/applicationGraph';
import { compatibleListField, resolveListField } from 'src/app/dataLists';
import { effectiveActivation, inheritedActivation } from 'src/app/screenInteractions';
import { screenOwners } from 'src/app/screenViews';
import { effectText, flowMachine } from 'src/app/flowMachine';
import { recordFieldActionProblem, stateActionProblem, stateType } from 'src/app/prototypeState';
import { activationProblem } from 'src/app/interactionEdits';
import { screenFrames } from 'src/app/screens';

/** A transport-size budget, not a provider-specific token count. */
export const MAX_CONTEXT_BYTES = 32 * 1024;
const MAX_CONTEXT_RECORDS = 300;
/** Record names sent per entity, enough to refer to sample records. */
const MAX_RECORD_NAMES = 50;

/** What a shape keeps for the editor alone, or names elsewhere, as its ID. */
const EDITOR_FIELDS = new Set(['id', 'order']);

export class ContextError extends Error {}

export class ContextTooLarge extends ContextError {
    constructor(
        whole = false,
        problem = whole
            ? 'This document is too large to send whole. Select a page or some shapes, then try again.'
            : 'This context is too large. Select fewer items or shorten their text, then try again.'
    ) {
        super(problem);
    }
}

const shapeContext = (shape: Shape) =>
    Object.fromEntries(
        Object.entries(readEntity('shapes', shape)).filter(([field]) => !EDITOR_FIELDS.has(field))
    );

type ShapeContext = ReturnType<typeof shapeContext>;
interface ComponentContext {
    name: string;
    size?: { width: number; height: number };
    props: Array<NonNullable<ReturnType<typeof describeComponentProp>>>;
    interaction: ReturnType<typeof effectiveRoleSettings>;
    role: ReturnType<typeof resolveComponentRole>;
    variantIds?: string[];
    responsiveVariants?: Document['components'][string]['responsiveVariants'];
    shapes: Record<string, ShapeContext>;
}

type EffectiveActionContext = ActivationAction & { inherited: boolean; problem?: string };

interface ControlGraphContext {
    bindings?: {
        entityId: string;
        mode: 'list' | 'record';
        gap: number;
        fields: Record<
            string,
            {
                fieldPath: string[];
                entityId?: string;
                fieldId?: string;
                missing?: true;
            }
        >;
    };
    action?: EffectiveActionContext;
}

/**
 * Why an action cannot run. The editor gives no new action to an instance inside a component,
 * which is on no page itself, but Prototype runs the one it has wherever the component is placed.
 */
function actionProblem(document: Document, action: ActivationAction, instance: InstanceShape) {
    // The editor permits keeping a stale navigation destination while editing other settings.
    // For inspection we need to know whether the current destination can actually open.
    const pageProblem = (id: string) =>
        screenFrames(document).some((frame) => frame.id === id)
            ? undefined
            : 'The page it opens is unavailable.';
    if (action.type === 'navigate') {
        return pageProblem(action.screenId);
    }
    const insideComponent =
        !screenOwners(document.frames).get(instance.parentFrameId ?? '') &&
        Object.values(document.components).some(({ shapesIds }) => shapesIds.includes(instance.id));
    if (action.type === 'recordField') {
        const problem = insideComponent
            ? recordFieldActionProblem(document, action)
            : activationProblem(document, { activate: action }, instance);

        return problem ?? (action.then && pageProblem(action.then.screenId));
    }
    if (!insideComponent) {
        return activationProblem(document, { activate: action }, instance);
    }
    if (action.type === 'state') {
        return stateActionProblem(document, action);
    }

    return document.shapes[action.instanceId] &&
        (action.type !== 'changeVariant' || document.components[action.variantId])
        ? undefined
        : 'The instance or variant it changes was deleted.';
}

function effectiveActionContext(
    document: Document,
    instance: InstanceShape
): EffectiveActionContext | undefined {
    const component = document.components[instance.componentId];
    const action = component && effectiveActivation(component, instance);
    if (!action) {
        return undefined;
    }
    const problem = actionProblem(document, action, instance);

    return {
        ...action,
        inherited: inheritedActivation(instance),
        ...(problem ? { problem } : {})
    };
}

function controlGraphContext(
    document: Document,
    instance: InstanceShape
): ControlGraphContext | undefined {
    const list = instance.dataList;
    const bindings = list
        ? {
              entityId: list.entityId,
              mode: list.mode ?? ('list' as const),
              gap: list.gap,
              fields: Object.fromEntries(
                  Object.entries(list.fields).map(([propertyId, ref]) => {
                      const { fieldId, subFieldId } = parseListFieldRef(ref);
                      const resolved = resolveListField(document, list.entityId, ref);

                      return [
                          propertyId,
                          {
                              fieldPath: [fieldId, subFieldId].filter(Boolean) as string[],
                              ...(document.dataEntities[list.entityId] &&
                              resolved &&
                              compatibleListField(document, instance, propertyId, resolved.field)
                                  ? {
                                        entityId: resolved.field.entityId,
                                        fieldId: resolved.field.id
                                    }
                                  : { missing: true as const })
                          }
                      ];
                  })
              )
          }
        : undefined;
    const action = effectiveActionContext(document, instance);
    if (!bindings && !action) {
        return undefined;
    }

    return {
        ...(bindings ? { bindings } : {}),
        ...(action ? { action } : {})
    };
}

function workflowGraph(document: Document, ids: string[], reserve: () => void) {
    const targets = recordTargets(document);
    const available: Record<string, string[]> = {};
    const workflows = Object.fromEntries(
        ids.flatMap((id) => {
            const instance = document.shapes[id];
            if (instance?.type !== 'instance') {
                return [];
            }
            const entities = targets(instance);
            if (entities.length) {
                available[id] = entities;
            }
            const action = effectiveActionContext(document, instance);
            if (action?.type !== 'recordField') {
                return [];
            }
            reserve();
            const { then, inherited, problem, ...write } = action;

            return [
                [
                    id,
                    {
                        inherited,
                        ...(problem ? { problem } : {}),
                        steps: then ? [write, then] : [write],
                        outcomes: { success: then ? 'navigate' : 'stay', failure: 'stay' }
                    }
                ] as const
            ];
        })
    );

    return { recordTargets: available, workflows };
}

/**
 * The selection, its groups and dependencies, in drawing order. With no
 * selection, a small document and its design system remain available; a selected
 * frame keeps the design system too. Nothing is silently truncated: oversized
 * context is refused before sending it.
 */
export function documentContext(document: Document) {
    const selection = [...document.selectedShapesIds];
    const selected = new Set(selection);
    const selectedFrame = document.frames[document.selectedFrameId ?? ''];
    const selectedShape = selection.length === 1 ? document.shapes[selection[0]] : undefined;
    // Several shapes or views need separate contexts; never claim a shared resolved value.
    const resolution = resolveModes(document, {
        frameId: selectedFrame?.id ?? selectedShape?.parentFrameId,
        instances: selectedShape?.type === 'instance' ? [selectedShape] : undefined
    });
    const whole = selection.length === 0 && !selectedFrame;
    const frameSelection = new Set<string>();

    if (selectedFrame) {
        const root = selectedFrame.screenId ?? selectedFrame.id;
        frameSelection.add(root);
        // Iterate to a fixed point; malformed/cyclic remote ancestry cannot recurse forever.
        for (let previous = -1; previous !== frameSelection.size; ) {
            previous = frameSelection.size;
            Object.values(document.frames).forEach((frame) => {
                if (frameSelection.has(frame.parentFrameId ?? '')) {
                    frameSelection.add(frame.id);
                }
            });
        }
    }
    const shapeIds = new Set(whole ? document.shapesIds : selection);
    Object.values(document.shapes).forEach((shape) => {
        if (frameSelection.has(shape.parentFrameId ?? '')) {
            shapeIds.add(shape.id);
            selected.add(shape.id);
        }
    });
    const frames = new Map<string, Omit<Frame, 'id'>>();
    const dimensionIds = new Set<string>(
        selectedShape?.type === 'instance' ? Object.keys(selectedShape.modeOverrides ?? {}) : []
    );
    const groups = new Map<string, { name: string; shapes: string[] }>();
    const variables = new Map<string, ReturnType<typeof describeVariable>>();
    const components = new Map<string, ComponentContext>();
    let records = 0;

    const reserve = () => {
        if (++records > MAX_CONTEXT_RECORDS) {
            throw new ContextTooLarge(whole);
        }
    };

    const followTemplate = (text: string) => {
        for (const [, inside, name] of text.matchAll(TEMPLATE_PART)) {
            const variable =
                inside === undefined
                    ? undefined
                    : templateVariable(document.variables, inside, name);

            if (variable) {
                addVariable(variable.id);
            }
        }
    };
    const addVariable = (id: string): void => {
        const variable = document.variables[id];

        if (!Object.hasOwn(document.variables, id) || variables.has(id)) {
            return;
        }
        reserve();
        variables.set(id, describeVariable(document, variable, resolution.modes));
        if (variable.alias !== undefined) {
            addVariable(variable.alias);
        }
        if (variable.type === 'text') {
            Object.values(variable.values).forEach(followTemplate);
        }
    };
    const addFrame = (id: string): void => {
        const frame = document.frames[id];

        if (!Object.hasOwn(document.frames, id) || frames.has(id)) {
            return;
        }
        reserve();
        const { id: frameId, ...fields } = readEntity('frames', frame);
        frames.set(frameId, fields);
        Object.values(frame.bindings ?? {}).forEach(addVariable);
        Object.keys(frame.modeOverrides ?? {}).forEach((id) => dimensionIds.add(id));
        [
            frame.parentFrameId,
            frame.screenId,
            frame.layoutId,
            ...Object.values(frame.responsiveLayouts ?? {}).map((rule) => rule.layoutId)
        ].forEach((reference) => {
            if (reference) {
                addFrame(reference);
            }
        });
    };
    if (whole) {
        Object.keys(document.frames).forEach(addFrame);
    }
    frameSelection.forEach(addFrame);
    if (selectedFrame) {
        addFrame(selectedFrame.id);
        // Other placements of the same screen, so new views can sit beside them.
        Object.values(document.frames).forEach((frame) => {
            if (frame.kind === 'view' && frameSelection.has(frame.screenId ?? '')) {
                addFrame(frame.id);
            }
        });
    }

    const instances = new Map<string, InstanceShape>();
    const followShape = (shape: Shape) => {
        if (shape.parentFrameId) {
            addFrame(shape.parentFrameId);
        }
        Object.values(shape.bindings ?? {}).forEach(addVariable);
        if (shape.type === 'text' && shape.template !== undefined) {
            followTemplate(shape.template);
        }
        if (shape.type === 'instance') {
            instances.set(shape.id, shape);
            addComponent(shape.componentId);
            Object.values(shape.overrides).forEach((override) => {
                if (typeof override === 'object') {
                    addVariable(override.variableId);
                } else if (typeof override === 'string') {
                    followTemplate(override);
                }
            });
        }
    };
    const addComponent = (id: string): void => {
        const component = document.components[id];

        if (!Object.hasOwn(document.components, id) || components.has(id)) {
            return;
        }
        reserve();
        const interaction = effectiveRoleSettings(component);
        const bounds = componentSource(document, id)?.box;
        const source: ComponentContext = {
            name: component.name,
            ...(bounds ? { size: { width: bounds.width, height: bounds.height } } : {}),
            props: (component.props ?? []).flatMap(({ id }) => {
                const description = describeComponentProp(component, id, document);

                return description ? [description] : [];
            }),
            interaction: { ...interaction, props: { ...interaction.props } },
            role: resolveComponentRole(document, component),
            ...(component.variantIds ? { variantIds: [...component.variantIds] } : {}),
            ...(component.responsiveVariants
                ? {
                      responsiveVariants: {
                          source: component.responsiveVariants.source,
                          rules: component.responsiveVariants.rules.map((rule) => ({ ...rule }))
                      }
                  }
                : {}),
            shapes: {}
        };
        components.set(id, source);
        component.variantIds?.forEach(addComponent);
        source.shapes = Object.fromEntries(
            sourceMembers(component, document.shapes).map((shape) => {
                reserve();
                followShape(shape);

                return [shape.id, shapeContext(shape)];
            })
        );
    };

    Object.values(document.groups).forEach(({ id, name, shapesIds }) => {
        if (whole || shapesIds.some((id) => selected.has(id))) {
            reserve();
            const members = shapesIds.filter((id) => Object.hasOwn(document.shapes, id));

            groups.set(id, { name, shapes: [...members] });
            members.forEach((id) => shapeIds.add(id));
        }
    });
    const shapes = Object.fromEntries(
        document.shapesIds
            .filter((id) => shapeIds.has(id))
            .map((id) => {
                reserve();
                const shape = document.shapes[id];

                followShape(shape);

                return [id, shapeContext(shape)];
            })
    );

    const controls: Record<string, ControlGraphContext> = {};
    const scopedEntityIds = new Set<string>();
    // The whole document already sends every action in flow and every binding on its shape.
    for (const instance of whole ? [] : instances.values()) {
        const entry = controlGraphContext(document, instance);
        if (!entry) {
            continue;
        }
        reserve();
        controls[instance.id] = entry;
        if (entry.bindings) {
            scopedEntityIds.add(entry.bindings.entityId);
        }
        if (entry.action?.type === 'recordField') {
            scopedEntityIds.add(entry.action.entityId);
        }
    }
    for (const id of [...scopedEntityIds]) {
        addReferenced(document, id, scopedEntityIds);
    }
    // A control with no list yet may be bound to any entity, so the rest come without records.
    const bindable = selection.some((id) => {
        const shape = document.shapes[id];

        return shape?.type === 'instance' && !shape.dataList;
    });

    // A selected frame is often where new work starts, so it keeps the design system.
    if (whole || selectedFrame) {
        Object.keys(document.variables).forEach(addVariable);
        Object.keys(document.components).forEach(addComponent);
    }
    const includesDimension = (id: string) =>
        whole ||
        selectedFrame !== undefined ||
        dimensionIds.has(id) ||
        [...variables.values()].some((variable) => variable.dimensionId === id);
    const data = buildDataContext(
        document,
        reserve,
        whole ? undefined : scopedEntityIds,
        bindable || Boolean(selectedFrame)
    );
    const flow = whole ? flowContext(document, reserve) : { screens: {}, states: {} };
    const graph = workflowGraph(
        document,
        whole ? flowControlIds(flow) : Object.keys(shapes),
        reserve
    );
    // A selected control needs the destination names, without the other pages' artwork.
    if (!whole && Object.keys(graph.recordTargets).length) {
        flow.screens = Object.fromEntries(
            screenFrames(document).map(({ id, name }) => {
                reserve();

                return [id, { name, controls: {} }];
            })
        );
    }
    const context = {
        selection,
        ...(selectedFrame ? { selectedFrameId: selectedFrame.id } : {}),
        frames: Object.fromEntries(frames),
        shapes,
        groups: Object.fromEntries(groups),
        variables: Object.fromEntries(variables),
        dimensions: Object.fromEntries(
            Object.entries(document.dimensions)
                .filter(([id]) => includesDimension(id))
                .map((entry) => {
                    reserve();

                    return entry;
                })
        ),
        resolution: {
            scope: selectedFrame ? 'frame' : selectedShape ? 'shape source' : 'document defaults',
            ...(selectedFrame ? { frameId: selectedFrame.id } : {}),
            ...(selectedShape && !selectedFrame ? { shapeId: selectedShape.id } : {}),
            modes: Object.fromEntries(
                Object.entries(resolution.modes).filter(([id]) => includesDimension(id))
            ),
            sources: Object.fromEntries(
                Object.entries(resolution.sources).filter(([id]) => includesDimension(id))
            ),
            problems: resolution.problems
        },
        components: Object.fromEntries(components),
        data,
        graph: { controls, ...graph },
        flow
    };

    if (new TextEncoder().encode(JSON.stringify(context)).byteLength > MAX_CONTEXT_BYTES) {
        throw new ContextTooLarge(whole);
    }

    return context;
}

/** Adds the entities this one's fields refer to, whose records its own records name. */
function addReferenced(document: Document, entityId: string, entityIds: Set<string>) {
    for (const { type, targetEntityId } of dataFields(document, entityId)) {
        if (type === 'reference' && targetEntityId) {
            entityIds.add(targetEntityId);
        }
    }
}

/**
 * The entities with their fields, rules and record names. `entityIds` limits them; with
 * `outline`, the others still come as a name and fields, without rules or record names.
 */
function buildDataContext(
    document: Document,
    reserve: () => void,
    entityIds?: ReadonlySet<string>,
    outline = false,
    includeNames = true
) {
    const inScope = (id: string) => !entityIds || entityIds.has(id);

    return Object.fromEntries(
        Object.values(document.dataEntities)
            .filter((entity) => outline || inScope(entity.id))
            .map((entity) => {
                reserve();
                const names = includeNames ? [...recordLabels(document, entity.id)] : undefined;
                const records = names && inScope(entity.id) ? names.slice(0, MAX_RECORD_NAMES) : [];
                const fields = dataFields(document, entity.id);
                const rules = (inScope(entity.id) ? runnableRules(document, entity.id) : []).map(
                    ({ id, when, check, message, fieldId }) => ({
                        id,
                        ...(when ? { when } : {}),
                        check,
                        message,
                        ...(fieldId ? { fieldId } : {})
                    })
                );
                fields.forEach(reserve);
                rules.forEach(reserve);

                return [
                    entity.id,
                    {
                        name: entity.name,
                        ...(entity.labelFieldId ? { labelFieldId: entity.labelFieldId } : {}),
                        fields: Object.fromEntries(
                            fields.map(({ id, name, type, required, options, targetEntityId }) => [
                                id,
                                {
                                    name,
                                    type,
                                    required,
                                    ...(type === 'choice' ? { options } : {}),
                                    ...(type === 'reference' ? { targetEntityId } : {})
                                }
                            ])
                        ),
                        ...(rules.length ? { rules } : {}),
                        ...(!inScope(entity.id) ? { outline: true } : {}),
                        recordCount: names?.length ?? dataRecords(document, entity.id).length,
                        records: Object.fromEntries(records)
                    }
                ];
            })
    );
}

/** A field with every control and rule that uses it, and the entities those need. */
function selectedFieldContext(document: Document, field: DataField, reserve: () => void) {
    const owners = screenOwners(document.frames);
    const entityIds = new Set([field.entityId]);
    addReferenced(document, field.entityId, entityIds);
    const uses = (fieldUses(document).get(field.id) ?? []).map((use) => {
        reserve();
        if (use.kind === 'rule') {
            return use;
        }
        const instance = document.shapes[use.instanceId] as InstanceShape;
        if (use.kind === 'read') {
            entityIds.add(instance.dataList!.entityId);
        }
        const screenId = owners.get(instance.parentFrameId ?? '');

        return {
            ...use,
            instanceName: instance.name,
            ...(screenId ? { screenId, screenName: document.frames[screenId].name } : {})
        };
    });

    return {
        entityIds,
        selectedField: {
            entityId: field.entityId,
            fieldId: field.id,
            name: field.name,
            type: field.type,
            uses
        }
    };
}

/** What the chat on Data shares: entities, fields, rules and record names, without canvas artwork. */
export function dataDocumentContext(document: Document, selectedFieldId?: string) {
    const field = document.dataFields[selectedFieldId ?? ''];
    if (selectedFieldId !== undefined && (!field || !document.dataEntities[field.entityId])) {
        throw new ContextError(
            'The selected field is unavailable. Select another field or choose All fields.'
        );
    }
    const tooLarge = () =>
        new ContextTooLarge(
            false,
            field
                ? 'This field and what uses it are too large to send. Shorten their texts, then try again.'
                : 'This document has too much data to send. Select a field to send less, shorten its texts or delete entities it does not need, then try again.'
        );
    let records = 0;
    const reserve = () => {
        if (++records > MAX_CONTEXT_RECORDS) {
            throw tooLarge();
        }
    };
    const selection = field ? selectedFieldContext(document, field, reserve) : undefined;
    const context = {
        ...(selection ? { selectedField: selection.selectedField } : {}),
        data: buildDataContext(document, reserve, selection?.entityIds)
    };

    if (new TextEncoder().encode(JSON.stringify(context)).byteLength > MAX_CONTEXT_BYTES) {
        throw tooLarge();
    }

    return context;
}

/**
 * What the chat on Flow and Prototype shares: the pages, their controls and states, and the
 * variants a control may show, without the artwork the canvas chat sends. On Prototype it
 * names the page the player shows.
 */
export function flowDocumentContext(document: Document, currentScreenId?: string) {
    let records = 0;
    const reserve = () => {
        if (++records > MAX_CONTEXT_RECORDS) {
            throw new ContextTooLarge();
        }
    };
    const flow = {
        ...flowContext(document, reserve),
        ...(currentScreenId && document.frames[currentScreenId] ? { currentScreenId } : {})
    };
    const variants = Object.values(document.components).flatMap((component) =>
        component.variantIds?.length
            ? [
                  [
                      component.id,
                      {
                          name: component.name,
                          variants: Object.fromEntries(
                              component.variantIds.map((id) => [
                                  id,
                                  document.components[id]?.name ?? id
                              ])
                          )
                      }
                  ] as const
              ]
            : []
    );
    const graph = workflowGraph(document, flowControlIds(flow), reserve);
    const entities = new Set(Object.values(graph.recordTargets).flat());
    const context = {
        selection: [],
        flow,
        graph,
        data: buildDataContext(document, reserve, entities, false, false),
        components: Object.fromEntries(variants)
    };

    if (new TextEncoder().encode(JSON.stringify(context)).byteLength > MAX_CONTEXT_BYTES) {
        throw new ContextTooLarge();
    }

    return context;
}

/** The words a control shows, which people name it by, when its component links a label. */
function controlLabel(document: Document, instanceId: string) {
    const instance = document.shapes[instanceId];
    const component = instance?.type === 'instance' && document.components[instance.componentId];
    if (instance?.type !== 'instance' || !component) {
        return undefined;
    }
    const propId = effectiveRoleSettings(component, instance).props.label;
    const value = propId
        ? (instance.overrides[propId] ??
          describeComponentProp(component, propId, document)?.defaultValue)
        : undefined;

    return typeof value === 'string' && value !== instance.name ? value : undefined;
}

function flowControlIds(flow: { screens: Record<string, { controls: object }> }) {
    return Object.values(flow.screens).flatMap(({ controls }) => Object.keys(controls));
}

/** Each page's controls that can take an action, what a tap does now, and the named states. */
export function flowContext(document: Document, reserve: () => void = () => {}) {
    const machine = flowMachine(document);
    const screens = machine.states
        .filter((screen) => screen.available)
        .map((screen) => {
            reserve();
            const controls = [
                ...screen.transitions
                    .filter((transition) => transition.editable && !transition.shared)
                    .map((transition) => ({
                        id: transition.instanceId,
                        name: transition.control,
                        does: `${transition.event === 'enter' ? 'on Enter ' : ''}${
                            transition.effect.kind === 'go'
                                ? `opens ${transition.effect.name}`
                                : effectText(transition.effect)
                        }`
                    })),
                ...screen.idle
                    .filter((control) => control.editable)
                    .map((control) => ({ id: control.instanceId, name: control.control }))
            ];

            return [
                screen.id,
                {
                    name: screen.name,
                    controls: Object.fromEntries(
                        controls.map(({ id, ...control }) => {
                            reserve();
                            const label = controlLabel(document, id);

                            return [id, { ...control, ...(label ? { label } : {}) }];
                        })
                    )
                }
            ] as const;
        });

    return {
        ...(machine.initial ? { startScreenId: machine.initial } : {}),
        screens: Object.fromEntries(screens),
        states: Object.fromEntries(
            Object.values(document.prototypeBooleans).map((state) => {
                reserve();

                return [
                    state.id,
                    { name: state.name, type: stateType(state), initial: state.initial }
                ];
            })
        )
    };
}
