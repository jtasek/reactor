// @vitest-environment jsdom
import { act, StrictMode, useCallback, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { effect } from 'alien-signals';
import {
    batch,
    createStore,
    derived,
    snapshot,
    StoreProvider,
    untrackedRead,
    unwrap,
    useSelector,
    useStore,
    useStoreReaction,
    useTrackedState,
    type Mutation
} from '..';

declare global {
    var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface TestShape {
    id: string;
    x: number;
    y: number;
    fill?: string;
}

interface TestDocument {
    id: string;
    name: string;
    shapes: Record<string, TestShape>;
    shapesIds: string[];
    shapeCount: number;
    hasShapes: boolean;
    allShapes: TestShape[];
}

interface TestState {
    currentDocumentId: string;
    currentDocument: TestDocument;
    documents: Record<string, TestDocument>;
    flag: boolean;
    a: number;
    b: number;
    sum: number;
    doubleSum: number;
    created: Date;
    tags: string[];
}

function makeDoc(id: string, shapes: Record<string, TestShape> = {}): TestDocument {
    return {
        id,
        name: `Doc ${id}`,
        shapes,
        shapesIds: Object.keys(shapes),
        shapeCount: derived<TestDocument, TestState, number>(
            (doc) => Object.keys(doc.shapes).length
        ),
        hasShapes: derived<TestDocument, TestState, boolean>((doc) => doc.shapeCount > 0),
        allShapes: derived<TestDocument, TestState, TestShape[]>((doc) =>
            doc.shapesIds.map((shapeId) => doc.shapes[shapeId])
        )
    };
}

function createFixtureStore() {
    const state: TestState = {
        currentDocumentId: 'd1',
        currentDocument: derived<TestState, TestState, TestDocument>(
            (s) => s.documents[s.currentDocumentId]
        ),
        documents: {
            d1: makeDoc('d1', {
                s1: { id: 's1', x: 10, y: 20, fill: '#111111' },
                s2: { id: 's2', x: 30, y: 40, fill: '#222222' }
            })
        },
        flag: true,
        a: 1,
        b: 2,
        sum: derived<TestState, TestState, number>((s) => s.a + s.b),
        doubleSum: derived<TestState, TestState, number>((s) => s.sum * 2),
        created: new Date('2026-01-01T00:00:00.000Z'),
        tags: ['initial']
    };

    type ActionContext = { state: TestState };

    const actions = {
        moveShape(context: ActionContext, { id, x, y }: { id: string; x: number; y: number }) {
            const shape = context.state.currentDocument.shapes[id];
            shape.x = x;
            shape.y = y;
        },
        addShape(context: ActionContext, shape: TestShape) {
            context.state.currentDocument.shapes[shape.id] = shape;
            context.state.currentDocument.shapesIds.push(shape.id);
        },
        deleteShape(context: ActionContext, id: string) {
            delete context.state.currentDocument.shapes[id];
            const index = context.state.currentDocument.shapesIds.indexOf(id);
            if (index >= 0) {
                context.state.currentDocument.shapesIds.splice(index, 1);
            }
        },
        setPair(context: ActionContext, { a, b }: { a: number; b: number }) {
            context.state.a = a;
            context.state.b = b;
        },
        bumpA(context: ActionContext, delta?: number) {
            context.state.a += delta ?? 1;
        },
        nested: {
            toggleFlag(context: ActionContext) {
                context.state.flag = !context.state.flag;
            }
        }
    };

    return createStore({ state, actions, effects: {} });
}

describe('alien-signals store core', () => {
    it('tracks dictionary reads per key without waking on sibling adds, edits, or deletes', () => {
        const store = createFixtureStore();
        let runs = 0;
        let seenX = 0;

        const stop = effect(() => {
            runs++;
            seenX = store.state.currentDocument.shapes.s1.x;
        });

        expect(runs).toBe(1);
        expect(seenX).toBe(10);

        store.actions.moveShape({ id: 's2', x: 99, y: 100 });
        store.actions.addShape({ id: 's3', x: 5, y: 6 });
        store.actions.deleteShape('s2');
        expect(runs).toBe(1);

        store.actions.moveShape({ id: 's1', x: 42, y: 20 });
        expect(runs).toBe(2);
        expect(seenX).toBe(42);

        // No-op write of the same value does not re-run.
        store.actions.moveShape({ id: 's1', x: 42, y: 20 });
        expect(runs).toBe(2);

        stop();
        store.dispose();
    });

    it('tracks missing keys appearing and existing keys disappearing', () => {
        const store = createFixtureStore();
        const seen: Array<number | undefined> = [];

        const stop = effect(() => {
            seen.push(store.state.currentDocument.shapes.future?.x);
        });

        expect(seen).toEqual([undefined]);

        store.actions.addShape({ id: 'future', x: 77, y: 0 });
        expect(seen).toEqual([undefined, 77]);

        store.actions.deleteShape('future');
        expect(seen).toEqual([undefined, 77, undefined]);

        stop();
        store.dispose();
    });

    it('tracks Object.keys only on key additions/deletions, not on value updates', () => {
        const store = createFixtureStore();
        let keyRuns = 0;
        let inRuns = 0;

        const stopKeys = effect(() => {
            keyRuns++;
            Object.keys(store.state.currentDocument.shapes);
        });
        const stopIn = effect(() => {
            inRuns++;
            void ('s3' in store.state.currentDocument.shapes);
        });

        expect(keyRuns).toBe(1);
        expect(inRuns).toBe(1);

        store.actions.moveShape({ id: 's1', x: 50, y: 60 });
        store.state.currentDocument.shapes.s1 = { id: 's1', x: 51, y: 61 };
        expect(keyRuns).toBe(1);
        expect(inRuns).toBe(1);

        store.actions.addShape({ id: 's3', x: 1, y: 2 });
        expect(keyRuns).toBe(2);
        expect(inRuns).toBe(2);

        store.actions.deleteShape('s2');
        expect(keyRuns).toBe(3);
        expect(inRuns).toBe(2);

        stopKeys();
        stopIn();
        store.dispose();
    });

    it('tracks array mutations and suppresses no-op pop/shift on empty arrays', () => {
        const store = createFixtureStore();
        const snapshots: string[][] = [];
        const mutations: Mutation[] = [];

        const stopMutation = store.addMutationListener((m) => mutations.push(m));
        const stop = effect(() => {
            snapshots.push([...store.state.tags]);
        });

        store.state.tags.push('a', 'b');
        store.state.tags.splice(1, 1);
        store.state.tags[0] = 'renamed';
        store.state.tags.length = 0;
        const countBeforeEmptyPop = mutations.length;
        store.state.tags.pop();
        store.state.tags.shift();

        expect(snapshots).toEqual([
            ['initial'],
            ['initial', 'a', 'b'],
            ['initial', 'b'],
            ['renamed', 'b'],
            []
        ]);
        expect(mutations.length).toBe(countBeforeEmptyPop);

        stop();
        stopMutation();
        store.dispose();
    });

    it('computes derived properties lazily, glitch-free, and short-circuits equal results', () => {
        let countCalls = 0;
        let hasCalls = 0;

        const store = createStore({
            state: {
                items: { a: 1 } as Record<string, number>,
                count: derived<{ items: Record<string, number> }, unknown, number>((s) => {
                    countCalls++;

                    return Object.keys(s.items).length;
                }),
                hasItems: derived<{ count: number }, unknown, boolean>((s) => {
                    hasCalls++;

                    return s.count > 0;
                })
            },
            actions: {},
            effects: {}
        });

        // Lazy: nothing computed before first read.
        expect(countCalls).toBe(0);
        expect(hasCalls).toBe(0);

        let downstreamRuns = 0;
        const stop = effect(() => {
            downstreamRuns++;
            void store.state.hasItems;
        });

        expect(countCalls).toBe(1);
        expect(hasCalls).toBe(1);
        expect(downstreamRuns).toBe(1);

        // Adding a second item changes count (1 -> 2), but hasItems stays true: downstream skips!
        store.state.items.b = 2;
        expect(countCalls).toBe(2);
        expect(hasCalls).toBe(2);
        expect(downstreamRuns).toBe(1);

        // Deleting both items flips hasItems (true -> false) in one batched transition.
        batch(() => {
            delete store.state.items.a;
            delete store.state.items.b;
        });
        expect(downstreamRuns).toBe(2);
        expect(store.state.hasItems).toBe(false);

        stop();
        store.dispose();
    });

    it('batches multi-write actions so diamond derived values never glitch', () => {
        const store = createFixtureStore();
        const observed: number[] = [];

        const stop = store.reaction(
            (s) => s.doubleSum,
            (value) => observed.push(value),
            { immediate: true }
        );

        // Changes a (1->10) and b (2->20) in one action: should see 60 directly, never 24.
        store.actions.setPair({ a: 10, b: 20 });
        expect(observed).toEqual([6, 60]);

        // Unwinding batch on thrown error keeps subsequent batches working.
        expect(() =>
            batch(() => {
                store.state.a = 5;
                throw new Error('boom');
            })
        ).toThrow('boom');

        store.state.b = 5;
        expect(observed).toEqual([6, 60, 50, 20]);

        stop();
        store.dispose();
    });

    it('emits accurate mutation paths including through derived objects, deletes, and dot keys', () => {
        const store = createFixtureStore();
        const mutations: Mutation[] = [];
        const stop = store.addMutationListener((m) => mutations.push(m));

        // Mutating via derived `currentDocument` still resolves the canonical `documents.d1` path.
        store.actions.moveShape({ id: 's1', x: 100, y: 20 });
        expect(mutations).toEqual([
            { path: 'documents.d1.shapes.s1.x', delimiter: '.', hasChangedValue: true }
        ]);

        // Detached objects do not emit phantom store mutations.
        const removed = store.state.currentDocument.shapes.s2;
        mutations.length = 0;
        delete store.state.currentDocument.shapes.s2;
        removed.x = 999;
        expect(mutations).toEqual([
            { path: 'documents.d1.shapes.s2', delimiter: '.', hasChangedValue: true }
        ]);

        // Keys containing dots automatically switch to a NUL delimiter.
        mutations.length = 0;
        store.state.currentDocument.shapes['a.b'] = { id: 'a.b', x: 1, y: 2 };
        expect(mutations).toEqual([
            { path: 'documents\0d1\0shapes\0a.b', delimiter: '\0', hasChangedValue: true }
        ]);

        stop();
        mutations.length = 0;
        store.actions.nested.toggleFlag();
        expect(mutations).toEqual([]);
        store.dispose();
    });

    it('unwraps proxies and builds structuredClone-safe snapshots without derived descriptors', () => {
        const store = createFixtureStore();
        const rawDoc = unwrap(store.state.currentDocument);
        expect(rawDoc).toBe(unwrap(store.state.documents.d1));

        const copy = snapshot(store.state);
        expect(() => structuredClone(copy)).not.toThrow();
        expect(copy.created).toBeInstanceOf(Date);
        expect(copy.created.getTime()).toBe(store.state.created.getTime());
        expect(copy).not.toHaveProperty('currentDocument');
        expect(copy.documents.d1).not.toHaveProperty('shapeCount');
        expect(copy.documents.d1.shapes.s1).toEqual({
            id: 's1',
            x: 10,
            y: 20,
            fill: '#111111'
        });

        store.dispose();
    });

    it('keeps multiple store instances completely isolated', () => {
        const first = createFixtureStore();
        const second = createFixtureStore();

        first.actions.moveShape({ id: 's1', x: 500, y: 600 });
        expect(first.state.currentDocument.shapes.s1.x).toBe(500);
        expect(second.state.currentDocument.shapes.s1.x).toBe(10);

        first.dispose();
        second.dispose();
    });

    it('supports untrackedRead without creating subscriptions', () => {
        const store = createFixtureStore();
        let runs = 0;

        const stop = effect(() => {
            runs++;
            void store.state.a;
            untrackedRead(() => store.state.b);
        });

        expect(runs).toBe(1);
        store.state.b = 99;
        expect(runs).toBe(1);
        store.state.a = 42;
        expect(runs).toBe(2);

        stop();
        store.dispose();
    });
});

describe('React store bindings', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => {
            root.unmount();
        });
        container.remove();
    });

    it('re-renders useTrackedState only when properties read during render change', () => {
        const store = createFixtureStore();
        const renders = { s1: 0, s2: 0 };

        function ShapeRow({ id }: { id: 's1' | 's2' }) {
            renders[id]++;
            const shape = useTrackedState((s: TestState) => s.currentDocument.shapes[id]);

            return <span data-shape={id}>{shape ? `${shape.x},${shape.y}` : 'gone'}</span>;
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <ShapeRow id="s1" />
                    <ShapeRow id="s2" />
                </StoreProvider>
            );
        });

        expect(renders).toEqual({ s1: 1, s2: 1 });
        expect(container.querySelector('[data-shape="s1"]')?.textContent).toBe('10,20');

        // Updating s1 and adding/deleting s3 never re-renders s2.
        act(() => {
            store.actions.moveShape({ id: 's1', x: 75, y: 80 });
            store.actions.addShape({ id: 's3', x: 1, y: 2 });
            store.actions.deleteShape('s3');
        });

        expect(renders).toEqual({ s1: 2, s2: 1 });
        expect(container.querySelector('[data-shape="s1"]')?.textContent).toBe('75,80');

        store.dispose();
    });

    it('runs a stable select again only when something it read has changed', () => {
        const store = createFixtureStore();
        const select = vi.fn((s: TestState) => s.currentDocument.shapes.s1);
        let render = () => {};

        function Row() {
            const [, next] = useReducer((count: number) => count + 1, 0);
            render = next;
            const shape = useTrackedState(select);

            return <span>{`${shape.x},${shape.y}`}</span>;
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <Row />
                </StoreProvider>
            );
        });
        // An unrelated change and a render of its own both keep the answer.
        act(() => store.actions.moveShape({ id: 's2', x: 5, y: 5 }));
        act(() => render());
        expect(select).toHaveBeenCalledTimes(1);

        // A property read only in render still counts, after a reused answer too.
        act(() => store.actions.moveShape({ id: 's1', x: 75, y: 80 }));
        expect(container.textContent).toBe('75,80');
        expect(select).toHaveBeenCalledTimes(2);

        store.dispose();
    });

    it('does not pollute render subscriptions when reading reactive objects in event handlers', () => {
        const store = createFixtureStore();
        let renders = 0;

        function Inspector() {
            renders++;
            const shape = useTrackedState((s: TestState) => s.currentDocument.shapes.s1);

            return (
                <button
                    type="button"
                    onClick={() => {
                        // Reading `fill` in an event handler must NOT subscribe render to `fill`.
                        void shape.fill;
                    }}
                >
                    {shape.x}
                </button>
            );
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <Inspector />
                </StoreProvider>
            );
        });

        expect(renders).toBe(1);
        act(() => {
            container.querySelector('button')?.click();
        });
        act(() => {
            store.state.currentDocument.shapes.s1.fill = '#ff0000';
        });
        expect(renders).toBe(1);

        act(() => {
            store.state.currentDocument.shapes.s1.x = 123;
        });
        expect(renders).toBe(2);

        store.dispose();
    });

    it('skips re-renders in useSelector when equals holds and updates dynamic branches', () => {
        const store = createFixtureStore();
        let positiveRenders = 0;
        let branchRenders = 0;

        function PositiveBadge() {
            positiveRenders++;
            const positive = useSelector((s: TestState) => s.a > 0);

            return <span data-positive>{String(positive)}</span>;
        }

        function BranchView() {
            branchRenders++;
            const value = useSelector((s: TestState) => (s.flag ? s.a : s.b));

            return <span data-branch>{value}</span>;
        }

        act(() => {
            root.render(
                <StrictMode>
                    <StoreProvider value={store}>
                        <PositiveBadge />
                        <BranchView />
                    </StoreProvider>
                </StrictMode>
            );
        });

        const initialPositive = positiveRenders;
        const initialBranch = branchRenders;

        // `a` stays positive (1 -> 5): PositiveBadge must NOT re-render, BranchView MUST.
        act(() => {
            store.state.a = 5;
        });
        expect(positiveRenders).toBe(initialPositive);
        expect(branchRenders).toBeGreaterThan(initialBranch);
        expect(container.querySelector('[data-branch]')?.textContent).toBe('5');

        // Switch branch to `b`: now changing `a` does not re-render BranchView.
        act(() => {
            store.actions.nested.toggleFlag();
        });
        expect(container.querySelector('[data-branch]')?.textContent).toBe('2');

        const afterSwitch = branchRenders;
        act(() => {
            store.state.a = 99;
        });
        expect(branchRenders).toBe(afterSwitch);

        act(() => {
            store.state.b = 42;
        });
        expect(container.querySelector('[data-branch]')?.textContent).toBe('42');

        store.dispose();
    });

    it('exposes useStore and useStoreReaction and cleans up subscriptions on unmount', () => {
        const store = createFixtureStore();
        const seen: number[] = [];

        function Watcher() {
            const currentStore = useStore<TestState>();
            const reaction = useStoreReaction<TestState>();

            return (
                <button
                    type="button"
                    onClick={() => {
                        const stop = reaction(
                            (s) => s.a,
                            (v) => seen.push(v)
                        );
                        currentStore.state.a = 10;
                        stop();
                        currentStore.state.a = 20;
                    }}
                >
                    run
                </button>
            );
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <Watcher />
                </StoreProvider>
            );
        });

        act(() => {
            container.querySelector('button')?.click();
        });
        expect(seen).toEqual([10]);

        store.dispose();
    });

    it('re-subscribes useSelector when props change and unwraps collecting facades cleanly', () => {
        const store = createFixtureStore();
        let selectorRenders = 0;
        let snapshotResult: TestShape | undefined;

        function ShapeX({ id }: { id: 's1' | 's2' }) {
            selectorRenders++;
            const x = useSelector((s: TestState) => s.currentDocument.shapes[id]?.x);
            const tracked = useTrackedState((s: TestState) => s.currentDocument.shapes[id]);
            snapshotResult = snapshot(tracked);

            return <span data-x>{x}</span>;
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <ShapeX id="s1" />
                </StoreProvider>
            );
        });
        expect(container.querySelector('[data-x]')?.textContent).toBe('10');
        expect(snapshotResult).toEqual({ id: 's1', x: 10, y: 20, fill: '#111111' });

        // Switch prop to s2: immediately shows s2 and stops tracking s1.
        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <ShapeX id="s2" />
                </StoreProvider>
            );
        });
        expect(container.querySelector('[data-x]')?.textContent).toBe('30');

        const afterSwitch = selectorRenders;
        act(() => {
            store.actions.moveShape({ id: 's1', x: 999, y: 20 });
        });
        expect(selectorRenders).toBe(afterSwitch);

        act(() => {
            store.actions.moveShape({ id: 's2', x: 333, y: 40 });
        });
        expect(container.querySelector('[data-x]')?.textContent).toBe('333');

        store.dispose();
    });

    it('supports effects and initialState overrides in createStore', () => {
        const calls: string[] = [];
        const noopLog: (message: string) => void = () => undefined;
        const store = createStore(
            {
                state: { count: 0 },
                actions: {
                    inc(context: {
                        state: { count: number };
                        effects: { log: (m: string) => void };
                    }) {
                        context.state.count++;
                        context.effects.log(`count=${context.state.count}`);
                    }
                },
                effects: {
                    log: noopLog
                }
            },
            {
                effects: {
                    log: (m) => {
                        calls.push(m);
                    }
                },
                initialState: (s) => {
                    s.count = 10;
                }
            }
        );

        store.actions.inc();
        expect(store.state.count).toBe(11);
        expect(calls).toEqual(['count=11']);
        store.dispose();
    });

    it('keeps optional action parameters typed, suppresses no-op array calls, and preserves canonical paths', () => {
        const store = createFixtureStore();
        store.actions.bumpA();
        expect(store.state.a).toBe(2);
        store.actions.bumpA(5);
        expect(store.state.a).toBe(7);

        // No-op array mutators emit no mutations.
        const mutations: Mutation[] = [];
        const stop = store.addMutationListener((m) => mutations.push(m));
        store.state.tags.push();
        store.state.tags.unshift();
        store.state.tags.splice(0, 0);
        expect(mutations).toEqual([]);

        // Reading a shape through a derived list never hijacks its canonical mutation path.
        const first = store.state.currentDocument.allShapes[0];
        first.x = 777;
        expect(mutations).toEqual([
            { path: 'documents.d1.shapes.s1.x', delimiter: '.', hasChangedValue: true }
        ]);

        // Removing an object from an array detaches it so later edits emit no phantom mutations.
        const listStore = createStore({
            state: {
                items: [
                    { id: 'i1', n: 1 },
                    { id: 'i2', n: 2 }
                ]
            },
            actions: {},
            effects: {}
        });
        const listMutations: Mutation[] = [];
        listStore.addMutationListener((m) => listMutations.push(m));
        const second = listStore.state.items[1];
        listStore.state.items.pop();
        listMutations.length = 0;
        second.n = 99;
        expect(listMutations).toEqual([]);

        stop();
        store.dispose();
        listStore.dispose();
    });

    it('does not leak inner derived reads in useTrackedState and tracks derived shape arrays', () => {
        const store = createFixtureStore();
        let hasShapesRenders = 0;
        let listRenders = 0;
        let includesMatch = false;

        function HasShapesBadge() {
            hasShapesRenders++;
            const has = useTrackedState((s: TestState) => s.currentDocument.hasShapes);

            return <span data-has>{String(has)}</span>;
        }

        function ShapeList() {
            listRenders++;
            const doc = useTrackedState((s: TestState) => s.currentDocument);
            includesMatch = doc.allShapes.includes(doc.shapes.s1);

            return <span data-list>{doc.allShapes.map((shape) => shape.x).join(',')}</span>;
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <HasShapesBadge />
                    <ShapeList />
                </StoreProvider>
            );
        });

        expect(hasShapesRenders).toBe(1);
        expect(listRenders).toBe(1);
        expect(includesMatch).toBe(true);
        expect(container.querySelector('[data-list]')?.textContent).toBe('10,30');

        // Adding s3 keeps hasShapes === true: HasShapesBadge must NOT re-render, ShapeList MUST.
        act(() => {
            store.actions.addShape({ id: 's3', x: 50, y: 60 });
        });
        expect(hasShapesRenders).toBe(1);
        expect(listRenders).toBe(2);
        expect(container.querySelector('[data-list]')?.textContent).toBe('10,30,50');

        // Mutating s1.x inside derived allShapes must re-render ShapeList.
        act(() => {
            store.actions.moveShape({ id: 's1', x: 15, y: 20 });
        });
        expect(listRenders).toBe(3);
        expect(container.querySelector('[data-list]')?.textContent).toBe('15,30,50');

        store.dispose();
    });

    it('tracks nested reads on reactive objects returned inside plain object selectors', () => {
        const store = createFixtureStore();
        let renders = 0;

        function ShapeInspector() {
            renders++;
            const { shape, flag } = useTrackedState((s: TestState) => ({
                shape: s.currentDocument.shapes.s1,
                flag: s.flag
            }));

            return (
                <span data-inspector>
                    {shape.x}:{String(flag)}
                </span>
            );
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <ShapeInspector />
                </StoreProvider>
            );
        });

        expect(renders).toBe(1);
        expect(container.querySelector('[data-inspector]')?.textContent).toBe('10:true');

        // Unread sibling properties (s1.y, s2.x) must NOT re-render.
        act(() => {
            store.state.currentDocument.shapes.s1.y = 999;
            store.state.currentDocument.shapes.s2.x = 888;
        });
        expect(renders).toBe(1);

        // Mutating s1.x MUST re-render through the object returned by the selector.
        act(() => {
            store.state.currentDocument.shapes.s1.x = -12.5;
        });
        expect(renders).toBe(2);
        expect(container.querySelector('[data-inspector]')?.textContent).toBe('-12.5:true');

        store.dispose();
    });

    it('mounts useSelector in one render after prior mutations and skips reinstalling memoized selectors', () => {
        const store = createFixtureStore();
        // Bump store version before mount to catch any stale initial version check.
        store.state.a = 7;

        let renders = 0;
        let selectorRuns = 0;

        function MemoizedBadge({ unrelated }: { unrelated: number }) {
            renders++;
            const select = useCallback((s: TestState) => {
                selectorRuns++;

                return s.a * 2;
            }, []);
            const value = useSelector(select);

            return (
                <span data-badge>
                    {value}:{unrelated}
                </span>
            );
        }

        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <MemoizedBadge unrelated={1} />
                </StoreProvider>
            );
        });

        expect(renders).toBe(1);
        expect(selectorRuns).toBe(2); // 1 render read + 1 initial effect subscribe
        expect(container.querySelector('[data-badge]')?.textContent).toBe('14:1');

        // Unrelated parent re-render must not tear down/reinstall the memoized selector effect.
        act(() => {
            root.render(
                <StoreProvider value={store}>
                    <MemoizedBadge unrelated={2} />
                </StoreProvider>
            );
        });

        expect(renders).toBe(2);
        expect(selectorRuns).toBe(3); // 1 render read only, 0 extra effect re-runs
        expect(container.querySelector('[data-badge]')?.textContent).toBe('14:2');

        store.dispose();
    });

    it('coalesces batched nested reactions and avoids double-firing on direct replacement', () => {
        const store = createFixtureStore();
        const docCalls: number[] = [];
        const idsCalls: number[] = [];

        const stopDoc = store.reaction(
            (s) => s.documents.d1,
            (doc) => docCalls.push(doc.shapes.s1?.x ?? -1),
            { nested: true }
        );
        const stopIds = store.reaction(
            (s) => s.documents.d1.shapesIds,
            (ids) => idsCalls.push(ids.length),
            { nested: true }
        );

        // Multi-write batched action fires nested reaction once with final consistent state.
        store.batch(() => {
            store.state.documents.d1.shapes.s1.x = 11;
            store.state.documents.d1.shapes.s1.y = 22;
            store.state.documents.d1.shapes.s1.x = 33;
        });
        expect(docCalls).toEqual([33]);

        // Unrelated root key mutation must not trigger nested document reaction.
        store.state.a = 123;
        expect(docCalls).toEqual([33]);

        // In-place array push fires nested array reaction once.
        store.actions.addShape({ id: 's3', x: 50, y: 60 });
        expect(idsCalls).toEqual([3]);
        expect(docCalls).toEqual([33, 33]);

        // Direct replacement outside batch fires once with the fresh object (never stale).
        store.state.documents.d1 = {
            ...snapshot(store.state.documents.d1),
            shapes: { s1: { id: 's1', x: 99, y: 0 } },
            shapesIds: ['s1']
        } as TestState['documents']['d1'];
        expect(docCalls).toEqual([33, 33, 99]);

        // Direct replacement inside batch also fires once with the fresh object.
        store.batch(() => {
            store.state.documents.d1 = {
                ...snapshot(store.state.documents.d1),
                shapes: { s1: { id: 's1', x: 101, y: 0 } },
                shapesIds: ['s1']
            } as TestState['documents']['d1'];
        });
        expect(docCalls).toEqual([33, 33, 99, 101]);

        stopDoc();
        stopIds();
        store.dispose();
    });

    it('does not subscribe an active effect to keys it only writes', () => {
        const store = createFixtureStore();
        // Pre-initialize key signal on `b` by reading it in an unrelated effect.
        const stopOther = effect(() => {
            void store.state.b;
        });
        let runs = 0;

        const stop = effect(() => {
            runs++;
            store.state.b = store.state.a * 10;
        });

        expect(runs).toBe(1);
        expect(store.state.b).toBe(10);

        // External write to `b` must NOT re-run the writer effect (it only read `a`).
        store.state.b = 999;
        expect(runs).toBe(1);

        // Changing `a` still re-runs the effect once without looping.
        store.state.a = 3;
        expect(runs).toBe(2);
        expect(store.state.b).toBe(30);

        stop();
        stopOther();
        store.dispose();
    });

    it('keeps array element mutation paths accurate after unshift and reverse', () => {
        const store = createStore({
            state: {
                points: [
                    { x: 1, y: 2 },
                    { x: 3, y: 4 }
                ]
            },
            actions: {},
            effects: {}
        });
        const paths: string[] = [];
        const stop = store.addMutationListener(({ path }) => paths.push(path));

        // Wrap both elements before reordering.
        const first = store.state.points[0];
        void store.state.points[1];

        store.state.points.unshift({ x: 0, y: 0 });
        first.x = 10;
        store.state.points.reverse();
        first.y = 20;

        expect(paths).toEqual(['points', 'points.1.x', 'points', 'points.1.y']);

        stop();
        store.dispose();
    });

    it('preserves collecting-proxy identity for array lookups in event handlers and across StoreProvider swaps', () => {
        const store1 = createStore({
            state: {
                value: 1,
                items: [{ id: 'a' }, { id: 'b' }]
            },
            actions: {},
            effects: {}
        });
        const store2 = createStore({
            state: {
                value: 20,
                items: [{ id: 'x' }]
            },
            actions: {},
            effects: {}
        });

        let foundIndex = -1;

        function View() {
            const state = useTrackedState((s: typeof store1.state) => s);
            const selected = useSelector((s: typeof store1.state) => s.value);
            const first = state.items[0];

            return (
                <button
                    type="button"
                    data-val={`${state.value}:${selected}:${first.id}`}
                    onClick={() => {
                        foundIndex = state.items.indexOf(first);
                    }}
                >
                    check
                </button>
            );
        }

        act(() => {
            root.render(
                <StoreProvider value={store1}>
                    <View />
                </StoreProvider>
            );
        });

        expect(container.querySelector('button')?.getAttribute('data-val')).toBe('1:1:a');

        act(() => {
            container.querySelector('button')?.click();
        });
        expect(foundIndex).toBe(0);

        // Swap StoreProvider to store2: updates must follow store2 and ignore store1.
        act(() => {
            root.render(
                <StoreProvider value={store2}>
                    <View />
                </StoreProvider>
            );
        });
        expect(container.querySelector('button')?.getAttribute('data-val')).toBe('20:20:x');

        act(() => {
            store1.state.value = 999;
        });
        expect(container.querySelector('button')?.getAttribute('data-val')).toBe('20:20:x');

        act(() => {
            store2.state.value = 30;
        });
        expect(container.querySelector('button')?.getAttribute('data-val')).toBe('30:30:x');

        store1.dispose();
        store2.dispose();
    });
});
