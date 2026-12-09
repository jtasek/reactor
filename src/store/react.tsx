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
import { collectReads, createCollectingProxy, untrackedRead, type ReadCollector } from './reactive';

const StoreContext = createContext<Store<object, ActionRecord, object> | null>(null);

export function StoreProvider<S extends object, A extends ActionRecord, E extends object>({
    value,
    children
}: {
    value: Store<S, A, E>;
    children: ReactNode;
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
}

function attachEffect(controller: SubscriptionController, deps: ReadCollector): void {
    controller.stop?.();
    controller.deps = deps;

    if (!controller.notify || deps.size === 0) {
        controller.stop = null;

        return;
    }

    let first = true;
    controller.stop = effect(() => {
        let stale = false;

        for (const [getter, seen] of deps) {
            const current = getter();

            if (first && !Object.is(current, seen)) {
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
}

/**
 * Subscribes a React component to every reactive property read inside `select(state)`
 * AND any nested property read during the component's render on the returned reactive object.
 */
export function useTrackedState<S extends object, T>(select: (state: S) => T): T {
    const store = useStore<S>();
    const controllerRef = useRef<SubscriptionController | null>(null);

    if (controllerRef.current === null) {
        controllerRef.current = { version: 0, notify: null, stop: null, deps: new Map() };
    }

    const controller = controllerRef.current;

    const subscribe = useCallback(
        (onStoreChange: () => void) => {
            controller.notify = onStoreChange;
            attachEffect(controller, controller.deps);

            return () => {
                controller.stop?.();
                controller.stop = null;
                controller.notify = null;
            };
        },
        [controller]
    );

    useSyncExternalStore(
        subscribe,
        () => controller.version,
        () => controller.version
    );

    const deps: ReadCollector = new Map();
    const collecting = { current: true };
    const result = collectReads(deps, () => select(store.state));

    useLayoutEffect(() => {
        collecting.current = false;
        attachEffect(controller, deps);
    });

    return createCollectingProxy(result, deps, () => collecting.current);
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
    selectRef.current = select;
    equalsRef.current = equals;

    const stateRef = useRef<{
        initialized: boolean;
        value: T;
        version: number;
        notify: (() => void) | null;
        stop: (() => void) | null;
    }>({
        initialized: false,
        value: undefined as T,
        version: 0,
        notify: null,
        stop: null
    });

    const box = stateRef.current;

    const install = useCallback(() => {
        box.stop?.();

        if (!box.notify) {
            box.stop = null;

            return;
        }

        box.stop = effect(() => {
            const candidate = selectRef.current(store.state);

            if (!box.initialized || !equalsRef.current(box.value, candidate)) {
                box.initialized = true;
                box.value = candidate;
                box.version++;
                box.notify?.();
            }
        });
    }, [box, store]);

    const subscribe = useCallback(
        (onStoreChange: () => void) => {
            box.notify = onStoreChange;
            install();

            return () => {
                box.stop?.();
                box.stop = null;
                box.notify = null;
            };
        },
        [box, install]
    );

    useSyncExternalStore(
        subscribe,
        () => box.version,
        () => box.version
    );

    const rendered = untrackedRead(() => selectRef.current(store.state));

    if (!box.initialized || !equalsRef.current(box.value, rendered)) {
        box.initialized = true;
        box.value = rendered;
    }

    useLayoutEffect(() => {
        install();
    });

    return box.value;
}
