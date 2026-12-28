import { effect } from 'alien-signals';
import {
    createContext,
    useCallback,
    useContext,
    useLayoutEffect,
    useRef,
    useSyncExternalStore,
    type ReactNode
} from 'react';
import type { ActionRecord, Reaction, Store } from './createStore';
import {
    collectReads,
    createCollectingProxy,
    getReactiveVersion,
    untrackedRead,
    type ReadCollector
} from './reactive';

const StoreContext = createContext<Store<object, ActionRecord, object> | null>(null);

export function StoreProvider<S extends object, A extends ActionRecord, E extends object>({
    value,
    children
}: {
    value: Store<S, A, E>;
    children?: ReactNode;
}) {
    return (
        <StoreContext.Provider value={value as unknown as Store<object, ActionRecord, object>}>
            {children}
        </StoreContext.Provider>
    );
}

export function useStore<
    S extends object = Record<string, unknown>,
    A extends ActionRecord = ActionRecord,
    E extends object = Record<string, unknown>
>(): Store<S, A, E> {
    const store = useContext(StoreContext);

    if (!store) {
        throw new Error('useStore must be used inside a StoreProvider');
    }

    return store as unknown as Store<S, A, E>;
}

export function useStoreReaction<S extends object = Record<string, unknown>>(): Reaction<S> {
    return useStore<S>().reaction;
}

interface SubscriptionController {
    version: number;
    notify: (() => void) | null;
    stop: (() => void) | null;
    deps: ReadCollector;
    renderStoreVersion: number;
    store: Store<object, ActionRecord, object> | null;
    rendered: Rendered | null;
}

/** What a render selected, kept for a later render with the same `select`. */
interface Rendered {
    select: unknown;
    state: object;
    deps: ReadCollector;
    collecting: { current: boolean };
    result: unknown;
}

const unchanged = (deps: ReadCollector) => {
    for (const [getter, seen] of deps) {
        if (!Object.is(untrackedRead(getter), seen)) {
            return false;
        }
    }

    return true;
};

function attachEffect(
    controller: SubscriptionController,
    deps: ReadCollector,
    renderStoreVersion: number,
    currentStoreVersion: () => number
): void {
    const previousStop = controller.stop;
    controller.deps = deps;
    controller.renderStoreVersion = renderStoreVersion;

    if (!controller.notify || deps.size === 0) {
        controller.stop = null;
        previousStop?.();

        return;
    }

    let first = true;
    const nextStop = effect(() => {
        let stale = false;
        const mutatedSinceRender = first && currentStoreVersion() !== renderStoreVersion;

        for (const [getter, seen] of deps) {
            const current = getter();

            if (mutatedSinceRender && !Object.is(current, seen)) {
                stale = true;
            }
        }

        if (first) {
            first = false;

            if (stale) {
                controller.version++;
                controller.notify?.();
            }

            return;
        }

        controller.version++;
        controller.notify?.();
    });

    controller.stop = nextStop;
    previousStop?.();
}

/**
 * Subscribes a React component to every reactive property read inside `select(state)`
 * AND any nested property read during the component's render on the returned reactive object.
 * A render with the same `select` function reuses the last answer while nothing it read has
 * changed, so a slow selector that is a constant or a `useCallback` runs only when it must.
 */
export function useTrackedState<S extends object, T>(select: (state: S) => T): T {
    const store = useStore<S>();
    const controllerRef = useRef<SubscriptionController | null>(null);

    if (controllerRef.current === null) {
        controllerRef.current = {
            version: 0,
            notify: null,
            stop: null,
            deps: new Map(),
            renderStoreVersion: 0,
            store: null,
            rendered: null
        };
    }

    const controller = controllerRef.current;
    const currentStoreVersion = useCallback(() => getReactiveVersion(store.state), [store]);

    const subscribe = useCallback(
        (onStoreChange: () => void) => {
            controller.notify = onStoreChange;
            if (controller.store === (store as unknown as Store<object, ActionRecord, object>)) {
                attachEffect(
                    controller,
                    controller.deps,
                    controller.renderStoreVersion,
                    currentStoreVersion
                );
            }

            return () => {
                controller.stop?.();
                controller.stop = null;
                controller.notify = null;
            };
        },
        [controller, currentStoreVersion, store]
    );

    useSyncExternalStore(
        subscribe,
        () => controller.version,
        () => controller.version
    );

    const renderStoreVersion = getReactiveVersion(store.state);
    const last = controller.rendered;
    const reused =
        last?.select === select && last.state === store.state && unchanged(last.deps) ? last : null;
    const rendered = reused ?? selectTracked(store.state, select);

    rendered.collecting.current = true;

    useLayoutEffect(() => {
        rendered.collecting.current = false;
        controller.rendered = rendered;
        controller.store = store as unknown as Store<object, ActionRecord, object>;
        attachEffect(controller, rendered.deps, renderStoreVersion, currentStoreVersion);
    });

    return rendered.result as T;
}

function selectTracked<S extends object, T>(state: S, select: (state: S) => T): Rendered {
    const deps: ReadCollector = new Map();
    const collecting = { current: true };
    const cache = new WeakMap<object, object>();
    const trackedState = createCollectingProxy(state, deps, () => collecting.current, cache);
    const result = collectReads(deps, () => select(trackedState));

    return {
        select,
        state,
        deps,
        collecting,
        result: createCollectingProxy(result, deps, () => collecting.current, cache)
    };
}

/**
 * Subscribes a React component strictly to the value returned by `select(state)`.
 * Skips re-renders whenever `equals(previous, next)` is true (default `Object.is`).
 */
export function useSelector<S extends object, T>(
    select: (state: S) => T,
    equals: (previous: T, next: T) => boolean = Object.is
): T {
    const store = useStore<S>();
    const selectRef = useRef(select);
    const equalsRef = useRef(equals);

    const stateRef = useRef<{
        initialized: boolean;
        value: T;
        version: number;
        renderStoreVersion: number;
        installedSelect: ((state: S) => T) | null;
        installedStore: Store<S, ActionRecord, object> | null;
        notify: (() => void) | null;
        stop: (() => void) | null;
    }>({
        initialized: false,
        value: undefined as T,
        version: 0,
        renderStoreVersion: 0,
        installedSelect: null,
        installedStore: null,
        notify: null,
        stop: null
    });

    const box = stateRef.current;

    const install = useCallback(
        (renderStoreVersion: number) => {
            const previousStop = box.stop;
            box.renderStoreVersion = renderStoreVersion;
            box.installedSelect = selectRef.current;
            box.installedStore = store;

            if (!box.notify) {
                box.stop = null;
                previousStop?.();

                return;
            }

            let first = true;
            const nextStop = effect(() => {
                const candidate = selectRef.current(store.state);

                if (first) {
                    first = false;
                    const mutatedSinceRender =
                        getReactiveVersion(store.state) !== renderStoreVersion;

                    if (
                        mutatedSinceRender &&
                        (!box.initialized || !equalsRef.current(box.value, candidate))
                    ) {
                        box.initialized = true;
                        box.value = candidate;
                        box.version++;
                        box.notify?.();
                    } else {
                        box.initialized = true;
                        box.value = candidate;
                    }

                    return;
                }

                if (!box.initialized || !equalsRef.current(box.value, candidate)) {
                    box.initialized = true;
                    box.value = candidate;
                    box.version++;
                    box.notify?.();
                }
            });

            box.stop = nextStop;
            previousStop?.();
        },
        [box, store]
    );

    const subscribe = useCallback(
        (onStoreChange: () => void) => {
            box.notify = onStoreChange;
            if (box.initialized && box.installedStore === store) {
                install(box.renderStoreVersion);
            }

            return () => {
                box.stop?.();
                box.stop = null;
                box.notify = null;
            };
        },
        [box, install, store]
    );

    useSyncExternalStore(
        subscribe,
        () => box.version,
        () => box.version
    );

    const renderStoreVersion = getReactiveVersion(store.state);
    const rendered = untrackedRead(() => select(store.state));

    useLayoutEffect(() => {
        const needsInstall =
            !box.stop ||
            !box.initialized ||
            box.installedSelect !== select ||
            box.installedStore !== store;

        selectRef.current = select;
        equalsRef.current = equals;
        box.initialized = true;
        box.value = rendered;
        box.renderStoreVersion = renderStoreVersion;

        if (needsInstall) {
            install(renderStoreVersion);
        } else if (getReactiveVersion(store.state) !== renderStoreVersion) {
            const candidate = untrackedRead(() => select(store.state));

            if (!equals(rendered, candidate)) {
                box.value = candidate;
                box.version++;
                box.notify?.();
            }
        }
    });

    return rendered;
}
