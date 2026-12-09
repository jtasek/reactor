export const DERIVED = Symbol('reactor.derived');

export type DerivedFn<S = unknown, R = unknown, T = unknown> = (state: S, rootState: R) => T;

export interface DerivedDescriptor<S = unknown, R = unknown, T = unknown> {
    (state: S, rootState: R): T;
    readonly [DERIVED]: DerivedFn<S, R, T>;
}

/**
 * Declares a lazy, memoized computed property on a reactive state object.
 * Recomputes only when one of the signals or derived properties it reads changes.
 */
export function derived<S, R, T>(fn: DerivedFn<S, R, T>): T {
    return Object.assign((state: S, rootState: R) => fn(state, rootState), {
        [DERIVED]: fn
    }) as unknown as T;
}

export function isDerived(value: unknown): value is DerivedDescriptor {
    return typeof value === 'function' && DERIVED in value;
}
