import { useCallback } from 'react';
import { effect } from 'alien-signals';
import type { Context } from './index';
import { collectReads, useSelector, type ReadCollector } from '../store';
import { getReactiveVersion } from '../store/reactive';

type State = Context['state'];

/**
 * Evaluates `read(state)` once and notifies `changed` whenever one of the exact
 * signals or derived values read changes (or immediately if state changed between
 * `read()` and `subscribe()`).
 */
export function storeAnswer<T>(state: State, read: (state: State) => T) {
    let deps: ReadCollector = new Map();
    let readVersion = getReactiveVersion(state);

    return {
        read(): T {
            deps = new Map();
            readVersion = getReactiveVersion(state);

            return collectReads(deps, () => read(state));
        },
        subscribe(changed: () => void) {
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
                        changed();
                    }

                    return;
                }

                changed();
            });
        }
    };
}

/**
 * Reads from the reactive store, re-rendering only when the returned answer changes.
 */
export function useStoreAnswer<T>(read: (state: State) => T, deps: readonly unknown[]): T {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const select = useCallback(read, deps);

    return useSelector(select);
}
