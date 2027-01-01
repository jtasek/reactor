import type { Component, Document, InstanceShape, StateValue } from './types';
import { shownShapesIds } from './membership';
import { screenOwners } from './screenViews';
import { screenFrames } from './screens';
import { isShapeLocked } from './utils';
import { effectiveActivation, inheritedActivation } from './screenInteractions';
import { effectiveRoleSettings } from './componentRoles';
import { prototypeTargetCheck } from './interactiveVariants';
import { evaluateCondition } from '../shared/conditions';
import {
    booleanVisibility,
    describeCondition,
    describeRecordFieldAction,
    recordFieldActionProblem,
    simpleCondition,
    visibilityProblems,
    visibilityStates
} from './prototypeState';

/** Definitions and authored layout controls, independent of canvas placements and geometry. */
export function projectFlow(document: Document) {
    const owners = screenOwners(document.frames);
    const available = new Set(screenFrames(document).map((screen) => screen.id));
    const screens = Object.values(document.frames).filter((frame) => frame.kind === 'screen');
    const sourceIds = new Set(
        Object.values(document.components)
            .filter((component) => component.sourceOnly)
            .flatMap((component) => component.shapesIds)
    );
    const controls: {
        key: string;
        screenId: string;
        instanceId: string;
        name: string;
        target?: string;
        /** A change-variant action: the instance it changes and the variant it shows. */
        changes?: { instance: string; variant: string };
        /** A toggle-visibility action: the target's name and ID. */
        toggles?: string;
        toggleTarget?: string;
        toggleStateId?: string;
        sets?: { id: string; name: string; value: StateValue };
        adds?: { id: string; name: string; amount: number };
        resets?: { id: string; name: string };
        /** A record-field action in words, and whether its entity or field is gone. */
        changesRecord?: { text: string; missing: boolean };
        /** The screen instance holding it starts hidden in the prototype. */
        startsHidden?: string;
        /** States whose change may reveal it when its condition is more than one comparison. */
        revealedBy?: string[];
        /** The condition, in words, that the screen instance holding it is shown under. */
        follows?: string;
        /** Acts on Enter in a field, not on a press. */
        enter: boolean;
        /** Uses its component's action. */
        inherited: boolean;
        editable: boolean;
        shared: boolean;
        /** Preview never draws it: hidden here or in a hidden container. */
        hidden: boolean;
        /** Only in a variant its instance never draws. */
        unusedVariant: boolean;
    }[] = [];
    const visit = (
        instance: InstanceShape,
        screenId: string,
        path: string,
        ancestors: Set<string>,
        state: {
            hidden: boolean;
            unusedVariant: boolean;
            startsHidden?: string;
            revealedBy?: string[];
            follows?: string;
        }
    ) => {
        const component = document.components[instance.componentId];
        if (!component || ancestors.has(component.id)) {
            return;
        }
        const activation = effectiveActivation(component, instance);
        const visibilityTarget =
            activation?.type === 'toggleVisibility'
                ? document.shapes[activation.instanceId]
                : undefined;
        const visibilityState =
            visibilityTarget?.type === 'instance'
                ? document.prototypeBooleans[
                      booleanVisibility(document, visibilityTarget)?.stateId ?? ''
                  ]
                : undefined;
        const stateName = (id: string) => document.prototypeBooleans[id]?.name ?? 'Missing state';
        controls.push({
            key: path,
            screenId,
            instanceId: instance.id,
            name: instance.name,
            shared: path !== instance.id,
            enter: effectiveRoleSettings(component, instance).role === 'input',
            inherited: inheritedActivation(instance),
            ...state,
            target:
                activation?.type === 'recordField'
                    ? activation.then?.screenId
                    : activation?.screenId,
            ...(activation?.type === 'state' && activation.change === 'set'
                ? {
                      sets: {
                          id: activation.stateId,
                          name: stateName(activation.stateId),
                          value: activation.value
                      }
                  }
                : {}),
            ...(activation?.type === 'state' && activation.change === 'add'
                ? {
                      adds: {
                          id: activation.stateId,
                          name: stateName(activation.stateId),
                          amount: activation.amount
                      }
                  }
                : {}),
            ...(activation?.type === 'state' && activation.change === 'reset'
                ? { resets: { id: activation.stateId, name: stateName(activation.stateId) } }
                : {}),
            ...(activation?.type === 'state' && activation.change === 'toggle'
                ? {
                      toggles: stateName(activation.stateId),
                      toggleStateId: activation.stateId
                  }
                : {}),
            ...(activation?.type === 'toggleVisibility'
                ? {
                      toggles: document.shapes[activation.instanceId]?.name ?? 'Missing instance',
                      toggleTarget: activation.instanceId,
                      toggleStateId: visibilityState?.id
                  }
                : {}),
            ...(activation?.type === 'recordField'
                ? {
                      changesRecord: {
                          text: describeRecordFieldAction(document, activation, true),
                          missing: Boolean(recordFieldActionProblem(document, activation))
                      }
                  }
                : {}),
            ...(activation?.type === 'changeVariant'
                ? {
                      changes: {
                          instance:
                              document.shapes[activation.instanceId]?.name ?? 'Missing instance',
                          variant:
                              document.components[activation.variantId]?.name ?? 'Missing variant'
                      }
                  }
                : {}),
            editable:
                document.shapes[instance.id] === instance && !isShapeLocked(document, instance.id)
        });
        const next = new Set(ancestors).add(component.id);
        const drawn = drawnSources(document, component, instance);
        for (const sourceId of [component.id, ...(component.variantIds ?? [])]) {
            const source = document.components[sourceId];
            for (const id of source?.shapesIds ?? []) {
                const child = source.sourceShapes?.[id] ?? document.shapes[id];
                if (child?.type === 'instance') {
                    visit(child, screenId, `${path}/${sourceId}/${id}`, next, {
                        ...state,
                        hidden: state.hidden || !child.visible,
                        unusedVariant: state.unusedVariant || !drawn.has(sourceId)
                    });
                }
            }
        }
    };
    // Preview's own visibility rule, without the editor's one-layer focus.
    const shown = shownShapesIds(document, null, undefined, null);
    const isTarget = prototypeTargetCheck(document);
    for (const shape of Object.values(document.shapes)) {
        const owner = owners.get(shape.parentFrameId ?? '');
        if (shape.type === 'instance' && owner && !sourceIds.has(shape.id)) {
            const condition =
                shape.prototypeVisibleWhen &&
                !visibilityProblems(document, shape.prototypeVisibleWhen).length
                    ? shape.prototypeVisibleWhen
                    : undefined;
            const startsHidden = condition
                ? !evaluateCondition(condition, (operand) =>
                      operand.kind === 'state'
                          ? document.prototypeBooleans[operand.stateId]?.initial
                          : undefined
                  )
                : shape.prototypeVisible === false;
            const simple = simpleCondition(condition);
            const target = isTarget(shape.id, owner);
            visit(shape, owner, shape.id, new Set(), {
                hidden: !shown.has(shape.id),
                unusedVariant: false,
                ...(condition && target ? { follows: describeCondition(document, condition) } : {}),
                ...(startsHidden && target
                    ? simple?.kind === 'equals'
                        ? { startsHidden: stateKey(simple.stateId, simple.value) }
                        : condition
                          ? {
                                startsHidden: `when:${shape.id}`,
                                revealedBy: visibilityStates(shape)
                            }
                          : { startsHidden: shape.id }
                    : {})
            });
        }
    }

    return screens.map((screen) => ({
        id: screen.id,
        name: screen.name,
        available: available.has(screen.id),
        controls: controls
            .filter((control) => control.screenId === screen.id)
            .map((control) => ({
                ...control,
                missing: Boolean(
                    (control.target && !available.has(control.target)) ||
                    (control.sets !== undefined && !document.prototypeBooleans[control.sets.id]) ||
                    (control.adds !== undefined && !document.prototypeBooleans[control.adds.id]) ||
                    (control.resets !== undefined &&
                        !document.prototypeBooleans[control.resets.id]) ||
                    (control.toggleStateId !== undefined &&
                        !document.prototypeBooleans[control.toggleStateId]) ||
                    (control.toggleTarget !== undefined &&
                        !isTarget(control.toggleTarget, control.screenId)) ||
                    control.changesRecord?.missing
                )
            }))
    }));
}

/** Sources an instance can draw: its explicit choice, or every source its width rules pick. */
function drawnSources(document: Document, component: Component, instance: InstanceShape) {
    const variants = new Set(component.variantIds ?? []);
    const valid = (id?: string) => Boolean(id && variants.has(id) && document.components[id]);
    if (instance.variantMode !== 'auto' || instance.variantId) {
        return new Set([valid(instance.variantId) ? instance.variantId! : component.id]);
    }

    return new Set([
        component.id,
        ...(component.responsiveVariants?.rules ?? [])
            .map((rule) => rule.variantId)
            .filter((id) => valid(id))
    ]);
}

/** Possible navigation after visible controls reveal local instances or shared state. */
export function reachableScreens(graph: ReturnType<typeof projectFlow>, start?: string) {
    const reachable = new Set(start ? [start] : []);
    const revealed = new Set<string>();
    /** States some reachable control changes. */
    const changed = new Set<string>();
    for (;;) {
        const size = reachable.size + revealed.size + changed.size;
        for (const screen of graph) {
            if (!reachable.has(screen.id)) {
                continue;
            }
            for (const control of screen.controls) {
                if (
                    control.missing ||
                    control.hidden ||
                    control.unusedVariant ||
                    (control.startsHidden &&
                        !revealed.has(control.startsHidden) &&
                        !control.revealedBy?.some((id) => changed.has(id)))
                ) {
                    continue;
                }
                if (control.target) {
                    reachable.add(control.target);
                }
                if (control.toggleTarget) {
                    revealed.add(control.toggleTarget);
                }
                if (control.sets) {
                    revealed.add(stateKey(control.sets.id, control.sets.value));
                    changed.add(control.sets.id);
                }
                if (control.adds) {
                    changed.add(control.adds.id);
                }
                if (control.resets) {
                    changed.add(control.resets.id);
                }
                if (control.toggleStateId) {
                    revealed.add(stateKey(control.toggleStateId, true));
                    revealed.add(stateKey(control.toggleStateId, false));
                    changed.add(control.toggleStateId);
                }
            }
        }
        if (reachable.size + revealed.size + changed.size === size) {
            return reachable;
        }
    }
}

/** What a reachable control can make a state hold, as one key. */
const stateKey = (id: string, value: unknown) => `state:${id}:${JSON.stringify(value)}`;
