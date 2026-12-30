import { instructionsFor, toolsFor } from '../server/aiTasks';
import { dataDocumentContext, flowDocumentContext } from 'src/ai/context';
import { complete } from 'src/ai/local/complete';
import { help, interpret } from 'src/ai/local/interpret';
import { readOperations } from 'src/ai/operations';
import { createTestStore } from './support/store';

describe('Page-scoped AI', () => {
    it('narrows server tools and instructions per page scope', () => {
        const dataTools = toolsFor({
            task: 'edit',
            prompt: 'Add Customers',
            context: {},
            scope: 'data'
        });
        expect(dataTools.map((tool) => tool.name)).toEqual(['addEntity', 'addRecords']);
        expect(
            instructionsFor({ task: 'edit', prompt: 'Add Customers', context: {}, scope: 'data' })
        ).toContain('data model');

        const flowTools = toolsFor({
            task: 'edit',
            prompt: 'Link screens',
            context: {},
            scope: 'flow'
        });
        expect(flowTools.map((tool) => tool.name)).toEqual(['updateFrame', 'setAction']);
        expect(
            instructionsFor({ task: 'edit', prompt: 'Link screens', context: {}, scope: 'flow' })
        ).toContain('setAction');

        const prototypeTools = toolsFor({
            task: 'edit',
            prompt: 'Tap Continue',
            context: {},
            scope: 'prototype'
        });
        expect(prototypeTools.map((tool) => tool.name)).toEqual(['updateFrame', 'setAction']);
        expect(
            instructionsFor({
                task: 'edit',
                prompt: 'Tap Continue',
                context: {},
                scope: 'prototype'
            })
        ).toContain('currentScreenId');

        const canvasTools = toolsFor({
            task: 'edit',
            prompt: 'Add box',
            context: {},
            scope: 'canvas'
        });
        expect(canvasTools.length).toBeGreaterThan(dataTools.length);
    });

    it('builds scoped contexts for Data and Flow/Prototype', () => {
        const { store } = createTestStore();
        const document = store.state.currentDocument;
        const dataCtx = dataDocumentContext(document);

        expect(dataCtx.scope).toBe('data');
        expect('shapes' in dataCtx).toBe(false);
        expect('frames' in dataCtx).toBe(false);

        const flowCtx = flowDocumentContext(document, undefined, 'flow');
        expect(flowCtx.scope).toBe('flow');
    });

    it('interprets Data-scoped offline prompts into valid checked operations', () => {
        const { store } = createTestStore();
        const documentId = store.state.currentDocumentId;
        const context = dataDocumentContext(store.state.currentDocument);
        const reading = interpret(
            'add entity "Products" with Title, Price (number), In stock (boolean) and 2 sample records',
            context
        );

        expect(reading.operations).toHaveLength(2);
        const operations = reading.operations.flatMap((op) => readOperations(op));
        const check = store.actions.checkOperations({ documentId, operations });
        expect(check.valid).toBe(true);

        const applied = store.actions.applyOperations({
            documentId,
            by: { kind: 'ai', model: 'local-test-model', requestId: 'req-1' },
            operations
        });
        expect(applied.applied).toBe(true);

        const updatedContext = dataDocumentContext(store.state.currentDocument);
        const listed = interpret('list entities', updatedContext);
        expect(listed.text).toContain('**Products** (2 records)');

        const duplicate = interpret('add entity "Products" with Title', updatedContext);
        expect(duplicate.operations).toHaveLength(0);
        expect(duplicate.text).toContain('already exists');

        const more = interpret('add 2 sample records to Products', updatedContext);
        expect(more.operations).toHaveLength(1);
        expect(
            store.actions.checkOperations({
                documentId,
                operations: more.operations.flatMap((op) => readOperations(op))
            }).valid
        ).toBe(true);
    });

    it('tailors offline help and Tab completion to the active page scope', () => {
        expect(help({ scope: 'data', data: {} })).toContain('data model');
        expect(help({ scope: 'data', data: {} })).not.toContain('red rectangle');
        expect(complete('add', { scope: 'data', data: {} })).toContain('entity "Customers"');

        expect(help({ scope: 'flow' })).toContain('pages and links');
        expect(help({ scope: 'prototype' })).toContain('what taps do');
        expect(complete('li', { scope: 'flow' })).toBe('st actions');
    });
});
