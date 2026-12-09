import { useRef } from 'react';
import { effect } from 'alien-signals';
import type { Context } from '.';
import { collectReads, createCollectingProxy, useTrackedState, type ReadCollector } from '../store';
import { getReactiveVersion } from '../store/reactive';
import { untracked } from './untracked';

type State = Context['state'];

const compared = new WeakMap<object, WeakMap<object, boolean>>();

/**
 * Structural equality for derived values (arrays, Maps, Sets, plain objects),
 * memoized per object pair so repeated checks across many shapes stay O(1).
 */
export function sameValue(next: unknown, previous: unknown): boolean {
    if (Object.is(next, previous)) {
        return true;
    }
    if (
        typeof next !== 'object' ||
        typeof previous !== 'object' ||
        next === null ||
        previous === null ||
        untracked(next) !== next ||
        untracked(previous) !== previous
    ) {
        return false;
    }
    const known = compared.get(previous)?.get(next);

    if (known !== undefined) {
        return known;
    }
    const same = sameContent(next, previous);

    if (!compared.has(previous)) {
        compared.set(previous, new WeakMap());
    }
    compared.get(previous)!.set(next, same);

    return same;
}

function sameContent(next: object, previous: object): boolean {
    if (Array.isArray(next) || Array.isArray(previous)) {
        return (
            Array.isArray(next) &&
            Array.isArray(previous) &&
            next.length === previous.length &&
            next.every((item, index) => sameValue(item, previous[index]))
        );
    }
    if (next instanceof Map || previous instanceof Map) {
        return (
            next instanceof Map &&
            previous instanceof Map &&
            next.size === previous.size &&
            [...next].every(
                ([key, item]) => previous.has(key) && sameValue(item, previous.get(key))
            )
        );
    }
    if (next instanceof Set || previous instanceof Set) {
        return (
            next instanceof Set &&
            previous instanceof Set &&
            next.size === previous.size &&
            [...next].every((item) => previous.has(item))
        );
    }
    if (
        Object.getPrototypeOf(next) !== Object.prototype ||
        Object.getPrototypeOf(previous) !== Object.prototype
    ) {
        return false;
    }
    const keys = Object.keys(next);

    return (
        keys.length === Object.keys(previous).length &&
        keys.every(
            (key) =>
                Object.hasOwn(previous, key) &&
                sameValue(
                    (next as Record<string, unknown>)[key],
                    (previous as Record<string, unknown>)[key]
                )
        )
    );
}

/**
 * Tracks reads on `state` and notifies `onChange` only when one of the read
 * signals or derived values actually changes. Used directly by tests.
 */
export function trackShapeReads(state: State) {
    const deps: ReadCollector = new Map();
    const collecting = { current: true };
    const readVersion = getReactiveVersion(state);
    const trackedState = createCollectingProxy(state, deps, () => collecting.current);

    return {
        state: trackedState,
        subscribe(onChange: () => void) {
            collecting.current = false;

            if (deps.size === 0) {
                return () => {};
            }

            let first = true;

            return effect(() => {
                let stale = false;
                const mutated = first && getReactiveVersion(state) !== readVersion;

                for (const [getter, seen] of deps) {
                    const current = getter();

                    if (mutated && !Object.is(current, seen)) {
                        stale = true;
                    }
                }

                if (first) {
                    first = false;
                    if (stale) {
                        onChange();
                    }

                    return;
                }

                onChange();
            });
        }
    };
}

/**
 * The state for a component that draws a shape: reads through the fine-grained
 * per-key `alien-signals` store so adding, removing, or editing other shapes
 * never re-renders this component.
 */
export function useShapeState(): State {
    return useTrackedState((state: State) => state);
}

/**
 * `value`, or the one it last gave while they compare the same, so components
 * given it do not render again for an equal answer worked out anew.
 */
export function useSettled<T>(value: T): T {
    const kept = useRef(value);

    if (!sameValue(value, kept.current)) {
        kept.current = value;
    }

    return kept.current;
}

export { collectReads };
