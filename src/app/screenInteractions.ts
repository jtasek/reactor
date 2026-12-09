import type { Component, InstanceShape, ActivationAction, Shape } from './types';

/** The action of an instance that changes another instance (variant or visibility). */
export const instanceAction = (shape?: Shape) =>
    shape?.type === 'instance' &&
    (shape.interactions?.activate?.type === 'changeVariant' ||
        shape.interactions?.activate?.type === 'toggleVisibility')
        ? (shape.interactions?.activate ?? undefined)
        : undefined;

export function sourceActivation(component: Component): ActivationAction | null {
    return component.interactions?.activate ?? null;
}

export function inheritedActivation(instance: InstanceShape): boolean {
    return instance.interactions?.activate === undefined;
}

/** An instance's explicit action wins; its visual variant never supplies behavior. */
export function effectiveActivation(
    component: Component,
    instance?: InstanceShape
): ActivationAction | null {
    if (!instance || inheritedActivation(instance)) {
        return sourceActivation(component);
    }

    return instance.interactions?.activate ?? null;
}
