// @vitest-environment jsdom
import { act, createElement, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { vi } from 'vitest';
import { StoreProvider } from 'src/store';
import { registerEditor } from 'src/pages/registerEditor';
import { Shape } from 'src/ui/components/Shape/Shape';
import { useComponentSource } from 'src/app/hooks';
import { createTestStore } from './support/store';
import { useScreenViewContainers } from 'src/app/frameHooks';
import { projectScreenViews } from 'src/app/screenProjection';
import { ScreenViews } from 'src/ui/components/Frames/ScreenViews';
import { containerStatesOf } from 'src/app/containerState';
import { registerCommand } from 'src/app/actions/startup';
import * as commands from 'src/commands';

declare global {
    var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mountSvg(element: React.ReactElement) {
    const container = document.createElement('div');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    container.appendChild(svg);
    document.body.appendChild(container);
    const root: Root = createRoot(svg);
    act(() => {
        root.render(element);
    });

    return {
        svg,
        unmount() {
            act(() => {
                root.unmount();
            });
            container.remove();
        }
    };
}

describe('a shape on the canvas', () => {
    it('does not subscribe a hidden shape to unrelated group edits when container states come from props', () => {
        registerEditor();
        Object.values(commands).forEach(registerCommand);
        const { store } = createTestStore();
        [0, 20, 40].forEach((x) =>
            store.actions.addShape({
                type: 'rectangle',
                position: { x, y: 0 },
                size: { width: 10, height: 10 },
                selected: true
            })
        );
        store.actions.submitCommandLine('group');
        const [shapeId] = store.state.currentDocument.shapesIds;
        const [groupId] = Object.keys(store.state.currentDocument.groups);
        store.actions.hideGroup(groupId);

        const states = containerStatesOf(store.state.currentDocument);
        const onRender = vi.fn();
        const mounted = mountSvg(
            createElement(
                StoreProvider,
                { value: store },
                createElement(
                    Profiler,
                    { id: 'hidden-shape', onRender },
                    createElement(Shape, { shapeId, states })
                )
            )
        );

        expect(mounted.svg.innerHTML).toBe('');
        expect(onRender).toHaveBeenCalledTimes(1);

        // Mutating group fields must not re-render a shape that receives container states via props.
        act(() => {
            store.actions.updateGroup({ id: groupId, name: 'Renamed' });
            store.actions.lockGroup(groupId);
        });
        expect(onRender).toHaveBeenCalledTimes(1);

        mounted.unmount();
    });

    it('does not place Screen view artwork for absent container selections', () => {
        registerEditor();
        const { store } = createTestStore();
        const screenId = store.actions.editFrame({
            kind: 'add',
            position: { x: 100, y: 80 },
            size: { width: 300, height: 200 }
        })!;
        store.actions.editFrame({ kind: 'update', id: screenId, changes: { kind: 'screen' } });
        store.actions.addShape({
            type: 'rectangle',
            parentFrameId: screenId,
            position: { x: 120, y: 100 },
            size: { width: 40, height: 30 },
            selected: true
        });
        const { view, projection } = projectScreenViews(store.state.currentDocument)[0];
        const shapes = vi.fn(() => projection!.shapes);
        const input = {
            ...projection!,
            get shapes() {
                return shapes();
            }
        };
        const Containers = () => {
            expect(useScreenViewContainers(view.id, input, true)).toEqual([]);

            return null;
        };

        renderToStaticMarkup(
            createElement(StoreProvider, { value: store }, createElement(Containers))
        );
        expect(shapes).not.toHaveBeenCalled();
    });

    it('renders Screen view selection apart from projected artwork', () => {
        registerEditor();
        const { store } = createTestStore();
        const screenId = store.actions.editFrame({
            kind: 'add',
            position: { x: 100, y: 80 },
            size: { width: 300, height: 200 }
        })!;
        store.actions.editFrame({ kind: 'update', id: screenId, changes: { kind: 'screen' } });
        store.actions.addShape({
            type: 'rectangle',
            parentFrameId: screenId,
            position: { x: 120, y: 100 },
            size: { width: 40, height: 30 },
            selected: true
        });
        const [shapeId] = store.state.currentDocument.shapesIds;

        const markup = renderToStaticMarkup(
            createElement(StoreProvider, { value: store }, createElement(ScreenViews))
        );
        expect(markup).toContain(`data-shape-id="${shapeId}"`);
    });

    it('draws an instance without re-rendering when its source member is selected or hovered', () => {
        registerEditor();
        const { store } = createTestStore();
        store.actions.addShape({
            type: 'rectangle',
            position: { x: 10, y: 20 },
            size: { width: 30, height: 40 },
            selected: false
        });
        const [memberId] = store.state.currentDocument.shapesIds;
        store.actions.addComponent({ shapesIds: [memberId] });
        const [componentId] = store.state.currentDocument.componentsIds;
        store.actions.insertComponentAt({ componentId, position: { x: 100, y: 100 } });
        const instanceId = store.state.currentDocument.shapesIds.find(
            (id) => store.state.currentDocument.shapes[id].type === 'instance'
        )!;
        const states = containerStatesOf(store.state.currentDocument);
        const onRender = vi.fn();
        const mounted = mountSvg(
            createElement(
                StoreProvider,
                { value: store },
                createElement(
                    Profiler,
                    { id: 'instance-shape', onRender },
                    createElement(Shape, { shapeId: instanceId, states })
                )
            )
        );

        expect(mounted.svg.innerHTML).toContain('<rect');
        expect(onRender).toHaveBeenCalledTimes(1);

        act(() => {
            store.actions.selectShape(memberId);
            store.actions.activateShape(memberId);
        });
        expect(onRender).toHaveBeenCalledTimes(1);

        // Visual edits on the source member DO re-render the instance.
        act(() => {
            store.actions.updateShape({ id: memberId, fill: '#ff0000' });
        });
        expect(onRender).toHaveBeenCalledTimes(2);

        mounted.unmount();
    });
});

it('subscribes useComponentSource to member order rather than unrelated canvas additions', () => {
    const { store } = createTestStore();
    store.actions.addShape({
        type: 'rectangle',
        position: { x: 0, y: 0 },
        size: { width: 20, height: 20 }
    });
    store.actions.addShape({
        type: 'rectangle',
        position: { x: 30, y: 0 },
        size: { width: 20, height: 20 }
    });
    const ids = [...store.state.currentDocument.shapesIds];
    store.actions.addComponent({ id: 'card', shapesIds: ids });

    let renders = 0;
    let seen: string[] = [];
    const Source = () => {
        renders++;
        seen = useComponentSource('card')?.shapes.map(({ id }) => id) ?? [];

        return null;
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
        root.render(createElement(StoreProvider, { value: store }, createElement(Source)));
    });

    expect(seen).toEqual(ids);
    expect(renders).toBe(1);

    // Adding an unrelated canvas shape changes `document.shapesIds`, not the component's members.
    act(() => {
        store.actions.addShape({
            type: 'rectangle',
            position: { x: 90, y: 0 },
            size: { width: 10, height: 10 }
        });
    });
    expect(renders).toBe(1);

    // Reordering a component member DOES update `useComponentSource`.
    act(() => {
        store.actions.bringShapesToFront([ids[0]]);
    });
    expect(renders).toBe(2);
    expect(seen).toEqual([ids[1], ids[0]]);

    act(() => {
        root.unmount();
    });
    container.remove();
});
