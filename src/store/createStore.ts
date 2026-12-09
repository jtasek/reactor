import { effect, signal } from 'alien-signals';
import {
    batch,
    createReactiveRoot,
    getReactivePath,
    isPlainObject,
    type MutationListener,
    untrackedRead
} from './reactive';
import { isDerived } from './derived';

export interface ReactionOptions {
    immediate?: boolean;
    nested?: boolean;
}

export type Reaction<S> = <T>(
    select: (state: S) => T,
    callback: (value: T) => void,
    options?: ReactionOptions
) => () => void;

export type ActionRecord = {
    [key: string]: ((...args: never[]) => unknown) | ActionRecord;
};

type BoundAction<F> = F extends (context: never, ...args: infer Args) => infer R
    ? (...args: Args) => R
    : never;

export type BoundActions<A> = {
    [K in keyof A]: A[K] extends (...args: never[]) => unknown
        ? BoundAction<A[K]>
        : BoundActions<A[K]>;
};

export interface StoreConfig<
    S extends object = Record<string, unknown>,
    A extends ActionRecord = ActionRecord,
    E extends object = Record<string, unknown>
> {
    state: S;
    actions: A;
    effects: E;
}

export interface Store<
    S extends object = Record<string, unknown>,
    A extends ActionRecord = ActionRecord,
    E extends object = Record<string, unknown>
> {
    state: S;
    actions: BoundActions<A>;
    effects: E;
    reaction: Reaction<S>;
    addMutationListener: (listener: MutationListener) => () => void;
    batch: <T>(fn: () => T) => T;
    dispose: () => void;
}

/**
 * Clones plain objects/arrays in initial state while preserving derived descriptors,
 * Dates, Sets, Maps, and class instances so each store instance owns isolated state.
 */
function cloneInitialState<T>(value: T): T {
    if (value === null || typeof value !== 'object') {
        return value;
    }

    if (value instanceof Date) {
        return new Date(value.getTime()) as T;
    }

    if (Array.isArray(value)) {
        return value.map((item) => cloneInitialState(item)) as T;
    }

    if (!isPlainObject(value)) {
        return value;
    }

    const copy: Record<string, unknown> = {};

    for (const key of Object.keys(value)) {
        const entry = value[key];
        copy[key] = isDerived(entry) ? entry : cloneInitialState(entry);
    }

    return copy as T;
}

function bindActions<A extends ActionRecord>(
    actions: A,
    getContext: () => unknown
): BoundActions<A> {
    const bound: Record<string, unknown> = {};

    for (const key of Object.keys(actions)) {
        const entry = actions[key];

        if (typeof entry === 'function') {
            bound[key] = (...args: unknown[]) =>
                batch(() =>
                    (entry as (context: unknown, ...rest: unknown[]) => unknown)(
                        getContext(),
                        ...args
                    )
                );
        } else if (entry && typeof entry === 'object') {
            bound[key] = bindActions(entry, getContext);
        }
    }

    return bound as BoundActions<A>;
}

/**
 * Creates an isolated reactive store backed by `alien-signals`.
 * Every action automatically batches its state writes into a single reactive flush.
 */
export function createStore<S extends object, A extends ActionRecord, E extends object>(
    config: StoreConfig<S, A, E>,
    options: {
        effects?: Partial<E>;
        initialState?: (state: S) => void;
    } = {}
): Store<S, A, E> {
    const initial = cloneInitialState(config.state);
    options.initialState?.(initial);

    const { runtime, state } = createReactiveRoot(initial);
    const effects = options.effects
        ? ({ ...config.effects, ...options.effects } as E)
        : config.effects;
    const activeReactions = new Set<() => void>();

    const addMutationListener = (listener: MutationListener): (() => void) => {
        runtime.listeners.add(listener);

        return () => {
            runtime.listeners.delete(listener);
        };
    };

    const reaction: Reaction<S> = (select, callback, reactionOptions) => {
        const nested = Boolean(reactionOptions?.nested);
        const nestedVersion = nested ? signal(0) : null;
        let nestedCount = 0;
        let initialized = false;
        let previous: unknown;
        let previousNestedTick = 0;
        let targetPath: string[] | null = null;

        const stopEffect = effect(() => {
            const next = select(state);
            const nestedTick = nestedVersion ? nestedVersion() : 0;
            targetPath = nested ? getReactivePath(next) : null;

            if (!initialized) {
                initialized = true;
                previous = next;
                previousNestedTick = nestedTick;

                if (reactionOptions?.immediate) {
                    untrackedRead(() => callback(next));
                }

                return;
            }

            if (Object.is(previous, next) && nestedTick === previousNestedTick) {
                return;
            }

            previous = next;
            previousNestedTick = nestedTick;
            untrackedRead(() => callback(next));
        });

        const stopNested = nestedVersion
            ? addMutationListener(({ path, delimiter }) => {
                  if (!targetPath || targetPath.length === 0) {
                      return;
                  }
                  const segments = path.split(delimiter);
                  if (
                      segments.length >= targetPath.length &&
                      targetPath.every((segment, index) => segments[index] === segment)
                  ) {
                      nestedVersion(++nestedCount);
                  }
              })
            : null;

        const cleanup = () => {
            activeReactions.delete(cleanup);
            stopNested?.();
            stopEffect();
        };

        activeReactions.add(cleanup);

        return cleanup;
    };

    const dispose = () => {
        for (const stop of [...activeReactions]) {
            stop();
        }
        runtime.listeners.clear();
    };

    const store: Store<S, A, E> = {
        state,
        actions: {} as BoundActions<A>,
        effects,
        reaction,
        addMutationListener,
        batch,
        dispose
    };
    store.actions = bindActions(config.actions, () => store);

    return store;
}
