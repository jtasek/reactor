import { instanceBox, instanceSource, instanceTransform } from 'src/app/componentSource';
import { measureContextualText } from 'src/app/textMeasurement';
import {
    readEntity,
    restoreDocuments,
    serializePersistedState
} from 'src/app/services/documentStorage';
import type { InstanceShape, Text } from 'src/app/types';
import { projectPreview } from 'src/preview/project';
import { readPreview } from 'src/shared/previewProtocol';
import { createTestStore } from './support/store';

describe('text sizingMode and resizable instances', () => {
    it('respects Text.sizingMode in measurement and validates it on durable reads', () => {
        const longText = 'One two three four five six seven eight nine ten';
        const wrapped = measureContextualText({
            value: longText,
            fontSize: 16,
            wrapWidth: 60,
            sizingMode: 'auto-height',
            position: { x: 0, y: 16 }
        });
        const unwrapped = measureContextualText({
            value: longText,
            fontSize: 16,
            wrapWidth: 60,
            sizingMode: 'auto-width',
            position: { x: 0, y: 16 }
        });

        expect(wrapped.textLayout.lines.length).toBeGreaterThan(1);
        expect(unwrapped.textLayout.lines).toHaveLength(1);

        const valid = readEntity('shapes', {
            id: 't1',
            name: 'Label',
            type: 'text',
            order: 'a0',
            locked: false,
            visible: true,
            position: { x: 10, y: 20 },
            value: 'Hi',
            fill: '#112233',
            sizingMode: 'fixed'
        }) as Text;
        expect(valid.sizingMode).toBe('fixed');
        expect(valid.fill).toBe('#112233');

        expect(() =>
            readEntity('shapes', {
                id: 't1',
                name: 'Label',
                type: 'text',
                order: 'a0',
                locked: false,
                visible: true,
                position: { x: 10, y: 20 },
                value: 'Hi',
                sizingMode: 'stretch'
            })
        ).toThrow('Invalid text sizing mode');
    });

    it('resizes component instances independently of source artwork, persists size, and projects valid preview transforms', () => {
        const { store } = createTestStore();
        const document = () => store.state.currentDocument;

        const screenId = store.actions.editFrame({
            kind: 'add',
            position: { x: 0, y: 0 },
            size: { width: 400, height: 300 }
        })!;
        store.actions.editFrame({ kind: 'update', id: screenId, changes: { kind: 'screen' } });

        store.actions.addShape({
            type: 'rectangle',
            parentFrameId: screenId,
            position: { x: 20, y: 20 },
            size: { width: 100, height: 50 },
            fill: '#3366ff'
        });
        store.actions.createComponentFromSelection();

        const instanceId = document().selectedShapesIds[0];
        const instance = () => document().shapes[instanceId] as InstanceShape;
        const source = instanceSource(document(), instance())!;

        expect(source.box).toMatchObject({ width: 100, height: 50 });
        expect(instanceBox(instance(), source)).toMatchObject({ width: 100, height: 50 });

        // Resize the instance to 200x100 (2x scale).
        store.actions.resizeShape({
            shapeId: instanceId,
            handlerType: 'bottomRight',
            position: { x: 220, y: 120 }
        });

        expect(instance().size).toEqual({ width: 200, height: 100 });
        expect(instanceBox(instance(), source)).toMatchObject({
            topLeft: { x: 20, y: 20 },
            width: 200,
            height: 100
        });
        expect(instanceTransform(instance(), source)).toBe(
            'translate(20 20) scale(2 2) translate(-20 -20)'
        );

        // Source artwork itself stays untouched at 100x50.
        expect(instanceSource(document(), instance())!.box).toMatchObject({
            width: 100,
            height: 50
        });

        // Persists and restores cleanly.
        const restored = restoreDocuments(serializePersistedState(store.state))[document().id];
        expect((restored.shapes[instanceId] as InstanceShape).size).toEqual({
            width: 200,
            height: 100
        });

        // Preview projection emits a valid scale transform accepted by readPreview.
        const projected = projectPreview(document(), {}, [], { modes: {}, screenId });
        expect(() => readPreview({ ...projected, images: {} })).not.toThrow();
        expect(String(projected.screens[0].nodes[0].attrs.transform)).toContain('scale(2 2)');

        // Detaching a resized instance preserves its scaled geometry.
        store.actions.detachInstances([instanceId]);
        const detachedId = document().selectedShapesIds[0];
        expect(document().shapes[detachedId]).toMatchObject({
            type: 'rectangle',
            position: { x: 20, y: 20 },
            size: { width: 200, height: 100 }
        });
    });
});
