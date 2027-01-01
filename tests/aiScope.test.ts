import { instructionsFor, toolsFor, type AiRequest } from '../server/aiTasks';
import type { AiScope } from 'src/shared/aiScope';
import { dataDocumentContext, flowDocumentContext } from 'src/ai/context';
import { complete } from 'src/ai/local/complete';
import { help, interpret } from 'src/ai/local/interpret';
import { readOperations } from 'src/ai/operations';
import { Chat } from 'src/ai/chat';
import { localSend } from 'src/ai/localModel';
import type { Document } from 'src/app/types';
import { dataListFixture } from './support/dataList';
import { createTestStore } from './support/store';

const dataContext = (document: Document) => ({
    ...dataDocumentContext(document),
    scope: 'data' as const
});

/** What a sentence on Data proposes, as entity fields and the number of sample records. */
const proposed = (prompt: string) => {
    const [entity, records] = interpret(prompt, { scope: 'data', data: {} }).operations as Array<{
        fields?: Array<{ name: string; type: string; required: boolean }>;
        records?: unknown[];
    }>;

    return {
        fields: entity?.fields?.map(({ name, type }) => `${name} ${type}`),
        records: records?.records?.length ?? 0
    };
};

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
        ).toContain('data of a Reactor design document');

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

        expect('shapes' in dataCtx).toBe(false);
        expect('frames' in dataCtx).toBe(false);

        expect('shapes' in flowDocumentContext(document)).toBe(false);
    });

    it('interprets Data-scoped offline prompts into valid checked operations', () => {
        const { store } = createTestStore();
        const documentId = store.state.currentDocumentId;
        const context = dataContext(store.state.currentDocument);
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

        const updatedContext = dataContext(store.state.currentDocument);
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

    it('says offline that a selected field shares only part of the data', () => {
        const { document } = dataListFixture();
        document.dataEntities.orders = { id: 'orders', name: 'Orders' };
        const context = { ...dataDocumentContext(document, 'name'), scope: 'data' as const };

        expect(interpret('list entities', context).text).toContain('Entities shared with Name');
        expect(interpret('add 2 records to Orders', context).text).toContain('All fields');
        expect(interpret('add 2 records to Customers', context).operations).toHaveLength(1);
    });

    it('tailors offline help and Tab completion to the active page scope', () => {
        expect(help({ scope: 'data', data: {} })).toContain('data model');
        expect(help({ scope: 'data', data: {} })).not.toContain('red rectangle');
        expect(complete('add', { scope: 'data', data: {} })).toContain('entity "Customers"');

        expect(help({ scope: 'flow' })).toContain('pages and links');
        expect(help({ scope: 'prototype' })).toContain('what taps do');
        expect(complete('li', { scope: 'flow' })).toBe('st actions');
    });

    it('keeps the full rules for data and flow in the narrower instructions', () => {
        const instructions = (scope: AiScope, image?: AiRequest['image']) =>
            instructionsFor({ task: 'edit', prompt: 'Change it', context: {}, scope, image });

        expect(instructions('data')).toContain('with pasted data keep every row');
        expect(instructions('flow')).toContain('call no tool and ask which one');
        expect(instructions('prototype')).toContain('call no tool and ask which one');
        // An image brings the canvas instructions, whose tools Data does not offer.
        expect(instructions('data', { mediaType: 'image/png', data: '' })).toBe(
            instructions('data')
        );
    });

    it('reads fields and sample records as they are commonly written', () => {
        expect(proposed('add entity Customers with Name, Email, and Active.')).toEqual({
            fields: ['Name text', 'Email text', 'Active boolean'],
            records: 0
        });
        expect(proposed('add entity Customers with 3 sample records')).toEqual({
            fields: ['Name text'],
            records: 3
        });
        expect(proposed('add entity Customers with Name, and sample records')).toEqual({
            fields: ['Name text'],
            records: 3
        });
        expect(proposed('add entity Products with Title, Price (number, required)')).toEqual({
            fields: ['Title text', 'Price number'],
            records: 0
        });
        expect(
            interpret('add entity Tasks with Title, Status (choice: Open, Closed)', {
                scope: 'data'
            }).text
        ).toContain('can’t make choice fields offline');
    });

    it('says why an offline change would not apply', async () => {
        const { store } = createTestStore();
        const documentId = store.state.currentDocumentId;
        const chat = new Chat(documentId);
        chat.setDraft('add entity Customers with Name, Name');
        await chat.send({
            context: dataDocumentContext(store.state.currentDocument),
            scope: 'data',
            send: localSend,
            check: (operations) => store.actions.checkOperations({ documentId, operations })
        });

        expect(chat.getSnapshot().turns[0]).toMatchObject({
            status: 'failed',
            problem: expect.stringContaining('field name Name is taken')
        });
    });

    it('finishes a link sentence from the pages on Flow', () => {
        const control = { name: 'Continue' };

        expect(
            complete('open de', {
                scope: 'flow',
                flow: {
                    screens: {
                        home: { name: 'Home', controls: { button: control } },
                        details: { name: 'Details', controls: {} }
                    }
                }
            })
        ).toBe('tails when I click Continue');
    });
});
