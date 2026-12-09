import { computed, endBatch, getActiveSub, setActiveSub, signal, startBatch } from 'alien-signals';
import { DERIVED, DERIVED_EQUALS, isDerived } from './derived';

export const RAW_TARGET = Symbol('reactor.raw');
export const REACTIVE_NODE = Symbol('reactor.node');

export interface Mutation {
    path: string;
    delimiter: string;
    hasChangedValue: boolean;
}

export type MutationListener = (mutation: Mutation) => void;

export type SignalGetter = () => unknown;
export type ReadCollector = Map<SignalGetter, unknown>;

let activeCollector: ReadCollector | null = null;

/** Runs `fn` while recording every reactive signal/computed read into `collector`. */
export function collectReads<T>(collector: ReadCollector, fn: () => T): T {
    const previous = activeCollector;
    activeCollector = collector;

    try {
        return fn();
    } finally {
        activeCollector = previous;
    }
}

/** Runs `fn` without subscribing any outer signal effect, computed, or collector. */
export function untrackedRead<T>(fn: () => T): T {
    const previousSub = setActiveSub(undefined);
    const previousCollector = activeCollector;
    activeCollector = null;

    try {
        return fn();
    } finally {
        activeCollector = previousCollector;
        setActiveSub(previousSub);
    }
}

/** Groups multiple state mutations into one reactive flush. Supports nesting. */
export function batch<T>(fn: () => T): T {
    startBatch();

    try {
        return fn();
    } finally {
        endBatch();
    }
}

type VersionSignal = ReturnType<typeof signal<number>>;

export interface NodeState {
    runtime: ReactiveRuntime;
    raw: object;
    proxy: object;
    parent: NodeState | null;
    parentKey: string | null;
    isArray: boolean;
    keySignals: Map<PropertyKey, VersionSignal>;
    keysSignal: VersionSignal | null;
    computeds: Map<PropertyKey, () => unknown>;
    arraySignal: VersionSignal | null;
}

export interface ReactiveRuntime {
    nodes: WeakMap<object, NodeState>;
    rootProxy: unknown;
    listeners: Set<MutationListener>;
    version: number;
}

const MUTATING_ARRAY_METHODS = new Set<PropertyKey>([
    'push',
    'pop',
    'shift',
    'unshift',
    'splice',
    'sort',
    'reverse',
    'fill',
    'copyWithin'
]);

export function isPlainObject(value: unknown): value is Record<PropertyKey, unknown> {
    if (value === null || typeof value !== 'object') {
        return false;
    }
    const proto = Object.getPrototypeOf(value);

    return proto === Object.prototype || proto === null;
}

function isTrackable(value: unknown): value is object {
    return Array.isArray(value) || isPlainObject(value);
}

/** Returns the underlying non-proxy object if `value` is a reactive proxy. */
export function unwrap<T>(value: T): T {
    if (value !== null && typeof value === 'object' && RAW_TARGET in value) {
        return (value as Record<typeof RAW_TARGET, T>)[RAW_TARGET];
    }

    return value;
}

/**
 * Returns a plain, proxy-free deep copy of `value`, omitting derived descriptors.
 * Safe to pass to `structuredClone`, IndexedDB, or `JSON.stringify`.
 */
export function snapshot<T>(value: T, seen = new WeakMap<object, unknown>()): T {
    const raw = unwrap(value);

    if (raw === null || typeof raw !== 'object') {
        return raw;
    }

    if (seen.has(raw)) {
        return seen.get(raw) as T;
    }

    if (raw instanceof Date) {
        return new Date(raw.getTime()) as T;
    }

    if (Array.isArray(raw)) {
        const copy: unknown[] = [];
        seen.set(raw, copy);

        for (let index = 0; index < raw.length; index++) {
            copy.push(snapshot(raw[index], seen));
        }

        return copy as T;
    }

    if (!isPlainObject(raw)) {
        return raw;
    }

    const copy: Record<string, unknown> = {};
    seen.set(raw, copy);

    for (const key of Object.keys(raw)) {
        const entry = raw[key];

        if (isDerived(entry)) {
            continue;
        }

        copy[key] = snapshot(entry, seen);
    }

    return copy as T;
}

function readSignal(getter: SignalGetter): unknown {
    const value = getter();

    if (activeCollector !== null && !activeCollector.has(getter)) {
        activeCollector.set(getter, value);
    }

    return value;
}

function isObserving(): boolean {
    return getActiveSub() !== undefined || activeCollector !== null;
}

function trackKey(node: NodeState, prop: PropertyKey): void {
    if (!isObserving()) {
        return;
    }

    let cell = node.keySignals.get(prop);

    if (!cell) {
        cell = signal(0);
        node.keySignals.set(prop, cell);
    }

    readSignal(cell);
}

function trackKeys(node: NodeState): void {
    if (!isObserving()) {
        return;
    }

    if (!node.keysSignal) {
        node.keysSignal = signal(0);
    }

    readSignal(node.keysSignal);
}

function trackArray(node: NodeState): void {
    if (!isObserving()) {
        return;
    }

    if (!node.arraySignal) {
        node.arraySignal = signal(0);
    }

    readSignal(node.arraySignal);
}

function bump(cell: VersionSignal | null | undefined): void {
    if (!cell) {
        return;
    }

    const previousSub = setActiveSub(undefined);
    const next = cell() + 1;
    setActiveSub(previousSub);
    cell(next);
}

function pathSegments(node: NodeState, leaf?: string): string[] {
    const segments: string[] = leaf === undefined ? [] : [leaf];
    let current: NodeState | null = node;

    while (current !== null && current.parentKey !== null) {
        segments.push(current.parentKey);
        current = current.parent;
    }

    segments.reverse();

    return segments;
}

/** Returns the store's monotonic mutation counter for a reactive root or child proxy. */
export function getReactiveVersion(value: unknown): number {
    if (value !== null && typeof value === 'object' && REACTIVE_NODE in value) {
        return (value as Record<typeof REACTIVE_NODE, NodeState>)[REACTIVE_NODE].runtime.version;
    }

    return 0;
}

/** Returns the canonical path segments of a reactive node, or null if not a tracked node. */
export function getReactivePath(value: unknown): string[] | null {
    if (value !== null && typeof value === 'object' && REACTIVE_NODE in value) {
        return pathSegments((value as Record<typeof REACTIVE_NODE, NodeState>)[REACTIVE_NODE]);
    }

    return null;
}

function notify(runtime: ReactiveRuntime, node: NodeState, leaf?: string): void {
    // Detached objects (removed from the store tree) never emit store mutations.
    let ancestor: NodeState = node;
    while (ancestor.parent !== null) {
        ancestor = ancestor.parent;
    }
    if (ancestor.proxy !== runtime.rootProxy) {
        return;
    }

    runtime.version++;

    if (runtime.listeners.size === 0) {
        return;
    }

    const segments = pathSegments(node, leaf);
    const delimiter = segments.some((segment) => segment.includes('.')) ? '\0' : '.';
    const mutation: Mutation = {
        path: segments.join(delimiter),
        delimiter,
        hasChangedValue: true
    };

    for (const listener of [...runtime.listeners]) {
        listener(mutation);
    }
}

function detach(runtime: ReactiveRuntime, value: unknown, parent: NodeState, key: string): void {
    if (!isTrackable(value)) {
        return;
    }

    const child = runtime.nodes.get(value);

    if (child && child.parent === parent && child.parentKey === key) {
        child.parent = null;
        child.parentKey = null;
    }
}

function detachFromParent(runtime: ReactiveRuntime, parent: NodeState, items: unknown[]): void {
    for (const item of items) {
        if (!isTrackable(item)) {
            continue;
        }
        const child = runtime.nodes.get(item);
        if (child && child.parent === parent) {
            child.parent = null;
            child.parentKey = null;
        }
    }
}

function attach(runtime: ReactiveRuntime, value: unknown, parent: NodeState, key: string): void {
    if (!isTrackable(value)) {
        return;
    }

    const child = runtime.nodes.get(value);

    if (child) {
        child.parent = parent;
        child.parentKey = key;
    }
}

export function createReactiveRoot<T extends object>(
    initial: T
): {
    runtime: ReactiveRuntime;
    state: T;
} {
    const runtime: ReactiveRuntime = {
        nodes: new WeakMap(),
        rootProxy: null,
        listeners: new Set(),
        version: 0
    };

    const state = wrap(runtime, unwrap(initial), null, null);
    runtime.rootProxy = state;

    return { runtime, state };
}

function wrap<T extends object>(
    runtime: ReactiveRuntime,
    raw: T,
    parent: NodeState | null,
    parentKey: string | null
): T {
    const existing = runtime.nodes.get(raw);

    if (existing) {
        if (parent !== null && existing.parent === null && existing.proxy !== runtime.rootProxy) {
            existing.parent = parent;
            existing.parentKey = parentKey;
        }

        return existing.proxy as T;
    }

    const isArray = Array.isArray(raw);
    const node: NodeState = {
        runtime,
        raw,
        proxy: null as unknown as object,
        parent,
        parentKey,
        isArray,
        keySignals: new Map(),
        keysSignal: null,
        computeds: new Map(),
        arraySignal: null
    };

    const proxy = new Proxy(raw, {
        get(target, prop, receiver) {
            if (prop === RAW_TARGET) {
                return target;
            }
            if (prop === REACTIVE_NODE) {
                return node;
            }

            if (isArray) {
                if (prop === Symbol.iterator) {
                    trackArray(node);

                    return Reflect.get(target, prop, receiver);
                }

                if (MUTATING_ARRAY_METHODS.has(prop)) {
                    return (...args: unknown[]) => {
                        const rawArgs = args.map(unwrap);
                        const array = target as unknown[];
                        const beforeLength = array.length;
                        const method = Reflect.get(array, prop) as (...a: unknown[]) => unknown;
                        const result = batch(() => {
                            const value = method.apply(array, rawArgs);
                            let changed = true;

                            if (prop === 'push' || prop === 'unshift') {
                                changed = rawArgs.length > 0;
                            } else if (prop === 'pop' || prop === 'shift') {
                                changed = array.length !== beforeLength;
                                if (changed) {
                                    detachFromParent(runtime, node, [value]);
                                }
                            } else if (prop === 'splice') {
                                const removed = value as unknown[];
                                changed = removed.length > 0 || rawArgs.length > 2;
                                detachFromParent(runtime, node, removed);
                            }

                            if (changed) {
                                const start = prop === 'push' ? beforeLength : 0;

                                for (let index = start; index < array.length; index++) {
                                    attach(runtime, array[index], node, String(index));
                                }
                                bump(node.arraySignal);
                                notify(runtime, node);
                            }

                            return value;
                        });

                        return result;
                    };
                }

                trackArray(node);
                const value = Reflect.get(target, prop, receiver);

                if (typeof value === 'function') {
                    return value;
                }

                return isTrackable(value) ? wrap(runtime, value, node, String(prop)) : value;
            }

            if (typeof prop === 'symbol') {
                return Reflect.get(target, prop, receiver);
            }

            const rawValue = Reflect.get(target, prop);

            if (isDerived(rawValue)) {
                let comp = node.computeds.get(prop);

                if (!comp) {
                    const fn = rawValue[DERIVED];
                    const equals = rawValue[DERIVED_EQUALS];
                    let hasPrevious = false;
                    let lastValue: unknown;
                    comp = computed(() => {
                        const previousCollector = activeCollector;
                        activeCollector = null;

                        try {
                            const next = fn(node.proxy, runtime.rootProxy);

                            if (hasPrevious && equals && equals(lastValue, next)) {
                                return lastValue;
                            }

                            hasPrevious = true;
                            lastValue = next;

                            return next;
                        } finally {
                            activeCollector = previousCollector;
                        }
                    });
                    node.computeds.set(prop, comp);
                }

                return readSignal(comp);
            }

            trackKey(node, prop);

            return isTrackable(rawValue) ? wrap(runtime, rawValue, node, String(prop)) : rawValue;
        },

        has(target, prop) {
            if (prop === RAW_TARGET || prop === REACTIVE_NODE) {
                return true;
            }
            if (isArray) {
                trackArray(node);
            } else if (typeof prop !== 'symbol') {
                trackKey(node, prop);
            }

            return Reflect.has(target, prop);
        },

        ownKeys(target) {
            if (isArray) {
                trackArray(node);
            } else {
                trackKeys(node);
            }

            return Reflect.ownKeys(target);
        },

        set(target, prop, value) {
            const rawValue = unwrap(value);
            const hadKey = Object.prototype.hasOwnProperty.call(target, prop);
            const previous = Reflect.get(target, prop);

            if (hadKey && Object.is(previous, rawValue)) {
                return true;
            }

            if (isArray) {
                const array = target as unknown[];
                const truncated =
                    prop === 'length' && Number(rawValue) < array.length
                        ? array.slice(Number(rawValue))
                        : [];
                const ok = Reflect.set(target, prop, rawValue);

                if (ok) {
                    if (truncated.length > 0) {
                        detachFromParent(runtime, node, truncated);
                    }
                    if (prop !== 'length') {
                        detach(runtime, previous, node, String(prop));
                        attach(runtime, rawValue, node, String(prop));
                    }
                    batch(() => {
                        bump(node.arraySignal);
                        notify(runtime, node, prop === 'length' ? undefined : String(prop));
                    });
                }

                return ok;
            }

            if (typeof prop === 'symbol') {
                return Reflect.set(target, prop, rawValue);
            }

            const key = String(prop);
            detach(runtime, previous, node, key);

            if (isDerived(rawValue) || isDerived(previous)) {
                node.computeds.delete(prop);
            }

            const ok = Reflect.set(target, prop, rawValue);

            if (ok) {
                attach(runtime, rawValue, node, key);
                batch(() => {
                    bump(node.keySignals.get(prop));
                    if (!hadKey) {
                        bump(node.keysSignal);
                    }
                    notify(runtime, node, key);
                });
            }

            return ok;
        },

        deleteProperty(target, prop) {
            const hadKey = Object.prototype.hasOwnProperty.call(target, prop);

            if (!hadKey) {
                return true;
            }

            const previous = Reflect.get(target, prop);
            const ok = Reflect.deleteProperty(target, prop);

            if (!ok) {
                return false;
            }

            if (isArray) {
                batch(() => {
                    bump(node.arraySignal);
                    notify(runtime, node, String(prop));
                });

                return true;
            }

            if (typeof prop !== 'symbol') {
                const key = String(prop);
                detach(runtime, previous, node, key);
                node.computeds.delete(prop);
                batch(() => {
                    bump(node.keySignals.get(prop));
                    bump(node.keysSignal);
                    notify(runtime, node, key);
                });
            }

            return true;
        }
    });

    node.proxy = proxy;
    runtime.nodes.set(raw, node);

    return proxy;
}

/**
 * Wraps a reactive proxy so any nested reads performed while `isCollecting()` returns
 * true are recorded into `collector`, without subscribing to unrelated sibling keys.
 */
export function createCollectingProxy<T>(
    value: T,
    collector: ReadCollector,
    isCollecting: () => boolean,
    cache = new WeakMap<object, object>()
): T {
    if (value === null || typeof value !== 'object') {
        return value;
    }

    if (!(REACTIVE_NODE in value)) {
        const cached = cache.get(value);

        if (cached) {
            return cached as T;
        }

        if (Array.isArray(value)) {
            cache.set(value, value);
            let changed = false;
            const mapped = value.map((item) => {
                const next = createCollectingProxy(item, collector, isCollecting, cache);

                if (next !== item) {
                    changed = true;
                }

                return next;
            });
            const output = (changed ? mapped : value) as unknown as T;
            cache.set(value, output as object);

            return output;
        }

        if (isPlainObject(value)) {
            cache.set(value, value);
            let changed = false;
            const mapped: Record<string, unknown> = {};

            for (const [key, item] of Object.entries(value)) {
                const next = createCollectingProxy(item, collector, isCollecting, cache);

                if (next !== item) {
                    changed = true;
                }

                mapped[key] = next;
            }

            const output = (changed ? mapped : value) as unknown as T;
            cache.set(value, output as object);

            return output;
        }

        return value;
    }

    const existing = cache.get(value);

    if (existing) {
        return existing as T;
    }

    const facade = new Proxy(value, {
        get(target, prop, receiver) {
            if (prop === RAW_TARGET || prop === REACTIVE_NODE) {
                return Reflect.get(target, prop);
            }

            const result = isCollecting()
                ? collectReads(collector, () => Reflect.get(target, prop, target))
                : Reflect.get(target, prop, target);

            if (typeof result === 'function') {
                return (...args: unknown[]) =>
                    isCollecting()
                        ? collectReads(collector, () => result.apply(receiver, args))
                        : result.apply(receiver, args);
            }

            return createCollectingProxy(result, collector, isCollecting, cache);
        },

        has(target, prop) {
            if (prop === RAW_TARGET || prop === REACTIVE_NODE) {
                return true;
            }

            return isCollecting()
                ? collectReads(collector, () => Reflect.has(target, prop))
                : Reflect.has(target, prop);
        },

        ownKeys(target) {
            return isCollecting()
                ? collectReads(collector, () => Reflect.ownKeys(target))
                : Reflect.ownKeys(target);
        }
    });

    cache.set(value, facade);
    cache.set(facade, facade);

    return facade as T;
}
