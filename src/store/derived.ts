export const DERIVED = Symbol('reactor.derived');
export const DERIVED_EQUALS = Symbol('reactor.derived.equals');

export type DerivedFn<S = unknown, R = unknown, T = unknown> = (state: S, rootState: R) => T;
export type DerivedEquals<T = unknown> = (previous: T, next: T) => boolean;

export interface DerivedDescriptor<S = unknown, R = unknown, T = unknown> {
    (state: S, rootState: R): T;
    readonly [DERIVED]: DerivedFn<S, R, T>;
    readonly [DERIVED_EQUALS]?: DerivedEquals<T>;
}

/**
 * Declares a lazy, memoized computed property on a reactive state object.
 * Recomputes only when one of the signals or derived properties it reads changes.
 * When `equals` is supplied and returns true for `(previous, next)`, the previous
 * reference is retained so downstream subscribers do not re-run.
 */
export function derived<S, R, T>(fn: DerivedFn<S, R, T>, equals?: DerivedEquals<T>): T {
    return Object.assign((state: S, rootState: R) => fn(state, rootState), {
        [DERIVED]: fn,
        ...(equals ? { [DERIVED_EQUALS]: equals } : {})
    }) as unknown as T;
}

export function isDerived(value: unknown): value is DerivedDescriptor {
    return typeof value === 'function' && DERIVED in value;
}
