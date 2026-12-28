// What only the editor page shows of variables, so it loads with the page rather
// than with the store, which every page needs as it opens.
import type { Document, Shape, Variable } from './types';
import {
    accepts,
    bindableProperty,
    bindingHolds,
    templateVariablesIds,
    variableDependencies
} from './variables';
import { resolveText, resolveVariable } from './variableResolver';

/**
 * The variable `shape`'s `key` property follows: bound to it, and showing its value.
 * None when the variable is missing, as another copy may delete it, or holds a
 * value the property does not take.
 */
export function boundVariable(shape: Shape, key: string, document: Document): Variable | undefined {
    const variableId = shape.bindings?.[key];
    const variable = variableId === undefined ? undefined : document.variables[variableId];
    const property = bindableProperty(key);
    const value = variable && resolveVariable(variable, document.variables);

    return variable &&
        property &&
        value !== undefined &&
        accepts(property, value) &&
        bindingHolds(property, shape, value)
        ? variable
        : undefined;
}

/** The names of missing, cyclic or too deeply nested references, in template order. */
export function templateProblems(
    template: string,
    variables: Readonly<Record<string, Variable>>,
    within: string[] = []
): string[] {
    const problems: string[] = [];
    resolveText(template, variables, within, problems);

    return problems;
}

/** Names along the alias chain, stopping at a missing or repeated source. */
export function variableChain(
    variable: Variable,
    variables: Readonly<Record<string, Variable>>
): string {
    const seen = new Set<string>();
    const names: string[] = [];
    let current: Variable | undefined = variable;
    while (current) {
        names.push(current.name);
        if (seen.has(current.id) || current.alias === undefined) break;
        seen.add(current.id);
        current = variables[current.alias];
    }
    return names.join(' → ');
}

/**
 * The shapes on the canvas a change to the variable shows in: those that follow it, also
 * through other variables, and the instances of components that hold such shapes.
 */
export function shapesUsingVariable(document: Document, variableId: string): string[] {
    const { shapes, variables, components } = document;
    const following = new Set(
        Object.values(variables)
            .filter(
                (item) =>
                    item.id === variableId || variableDependencies(item, variables).has(variableId)
            )
            .map((item) => item.id)
    );
    const using = new Set(
        Object.values(shapes)
            .filter(
                (shape) =>
                    Object.values(shape.bindings ?? {}).some((id) => following.has(id)) ||
                    (shape.type === 'text' &&
                        shape.template !== undefined &&
                        [...templateVariablesIds(shape.template, variables)].some((id) =>
                            following.has(id)
                        ))
            )
            .map((shape) => shape.id)
    );
    const sources = Object.values(components).filter((component) => component.sourceOnly);
    const instances = Object.values(shapes).filter((shape) => shape.type === 'instance');

    // An instance in another component's source makes that component one more user.
    for (let size = -1; size !== using.size; ) {
        size = using.size;
        const changed = new Set(
            sources
                .filter((component) => component.shapesIds.some((id) => using.has(id)))
                .map((component) => component.id)
        );
        instances
            .filter((shape) => changed.has(shape.variantId ?? shape.componentId))
            .forEach((shape) => using.add(shape.id));
    }
    sources.forEach((component) => component.shapesIds.forEach((id) => using.delete(id)));

    return [...using];
}
