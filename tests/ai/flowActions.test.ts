import { describe, expect, it } from 'vitest';
import { propose } from 'src/ai/client';
import { Chat } from 'src/ai/chat';
import { dataDocumentContext, documentContext, flowDocumentContext } from 'src/ai/context';
import { describeOperation } from 'src/ai/describe';
import { LOCAL_MODEL_TIMING, localSend } from 'src/ai/localModel';
import { interpret } from 'src/ai/local/interpret';
import { readOperations } from 'src/ai/operations';
import { serializePersistedState } from 'src/app/services/documentStorage';
import { startScreen } from 'src/app/screens';
import type { Document } from 'src/app/types';
import { snapshot } from 'src/store';
import { toolsFor } from '../../server/aiTasks';
import {
    activationFixture,
    activationOperation,
    idleActivationFixture
} from '../support/activation';
import { createCopies, DOCUMENT_ID, settle, shownDocument } from '../support/collaboration';
import { previewFixture } from '../support/preview';
import { createTestStore } from '../support/store';

/** Home with an unlinked Continue button and Details, and a second control when asked. */
function fixture({ second = false } = {}) {
    const document = previewFixture();
    const next = document.shapes.next;
    if (next.type !== 'instance') {
        throw new Error('Expected the Continue button');
    }
    next.interactions = { activate: null };
    if (second) {
        document.shapes.skip = {
            ...next,
            id: 'skip',
            name: 'Continue later',
            order: 'a5',
            position: { x: 24, y: 160 }
        };
    }

    return document;
}

async function storeWith(document: Document) {
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    const { store } = createTestStore({ reactor: JSON.stringify(saved) });
    await store.onInitialize();

    return store;
}

/** What the chat shares of the document, as the editor holds it. */
const contextOf = async (document: Document) =>
    documentContext((await storeWith(document)).state.currentDocument);

const proposeLocally = async (document: Document, prompt: string) => {
    const store = await storeWith(document);
    Object.assign(LOCAL_MODEL_TIMING, { eventMs: 0 });
    const result = await propose({
        send: localSend,
        documentId: document.id,
        request: { task: 'edit', prompt, context: documentContext(store.state.currentDocument) },
        check: (operations) =>
            store.actions.checkOperations({ documentId: document.id, operations }),
        signal: new AbortController().signal
    });

    return { store, result };
};

describe('the flow the chat shares', () => {
    it('lists each page’s controls with their labels, what they do, and the start', async () => {
        const document = fixture();
        Object.assign(document.shapes.next, {
            interactions: { activate: { type: 'navigate', screenId: 'details' } }
        });

        expect((await contextOf(document)).flow).toEqual({
            startScreenId: 'home',
            screens: {
                home: {
                    name: 'Home',
                    controls: {
                        next: { name: 'Continue button', label: 'Continue', does: 'opens Details' },
                        name: { name: 'Name field', label: 'Your name' }
                    }
                },
                details: { name: 'Details', controls: {} }
            },
            states: {}
        });
    });
});

describe('setting what a tap does', () => {
    it('reads setAction as the change to the control’s action, described as Flow says it', () => {
        const document = fixture();
        const operations = readOperations({
            op: 'setAction',
            control: 'next',
            action: { type: 'navigate', screenId: 'details' }
        });

        expect(operations).toEqual([
            {
                op: 'updateShape',
                shape: 'next',
                changes: { interactions: { activate: { type: 'navigate', screenId: 'details' } } }
            }
        ]);
        expect(describeOperation(operations[0], document)).toBe(
            'On “Home”, “Continue button” opens “Details”'
        );
    });

    it('refuses actions the Flow menu would refuse', async () => {
        const document = fixture();
        const store = await storeWith(document);
        const check = (action: unknown) =>
            store.actions.checkOperations({
                documentId: document.id,
                operations: readOperations({ op: 'setAction', control: 'next', action })
            });

        expect(check({ type: 'navigate', screenId: 'details' })).toEqual({ valid: true });
        expect(check(null)).toEqual({ valid: true });
        expect(check({ type: 'navigate', screenId: 'nowhere' })).toMatchObject({
            valid: false,
            problem: expect.stringContaining('nowhere is not a page.')
        });
        expect(check({ type: 'toggleVisibility', instanceId: 'next' })).toMatchObject({
            valid: false,
            problem: expect.stringContaining('another instance on its page')
        });
        expect(check({ type: 'state', change: 'toggle', stateId: 'missing' })).toMatchObject({
            valid: false,
            problem: expect.stringContaining('The state it changes was deleted.')
        });
    });

    it.each(['details', 'home'])(
        'validates a moved control against its new page (%s)',
        async (targetPage) => {
            const document = fixture({ second: true });
            document.shapes.skip.parentFrameId = targetPage;
            const store = await storeWith(document);
            const result = store.actions.checkOperations({
                documentId: document.id,
                operations: [
                    {
                        op: 'updateShape',
                        shape: 'next',
                        changes: {
                            parentFrameId: 'details',
                            interactions: {
                                activate: { type: 'toggleVisibility', instanceId: 'skip' }
                            }
                        }
                    }
                ]
            });

            expect(result.valid).toBe(targetPage === 'details');
            expect(store.state.currentDocument.shapes.next.parentFrameId).toBe('home');
        }
    );

    it('validates against a target moved in the same batch', async () => {
        const document = fixture({ second: true });
        const store = await storeWith(document);
        const result = store.actions.checkOperations({
            documentId: document.id,
            operations: [
                {
                    op: 'updateShape',
                    shape: 'next',
                    changes: {
                        parentFrameId: 'details',
                        interactions: { activate: { type: 'toggleVisibility', instanceId: 'skip' } }
                    }
                },
                { op: 'updateShape', shape: 'skip', changes: { parentFrameId: 'details' } }
            ]
        });

        expect(result).toEqual({ valid: true });
    });

    it('links a control from a sentence with the local test model', async () => {
        const document = fixture();
        const { store, result } = await proposeLocally(
            document,
            'Open Details when I click Continue'
        );

        expect(result).toMatchObject({
            kind: 'proposed',
            operations: [
                {
                    op: 'updateShape',
                    shape: 'next',
                    changes: {
                        interactions: { activate: { type: 'navigate', screenId: 'details' } }
                    }
                }
            ]
        });
        if (result.kind !== 'proposed') {
            return;
        }
        expect(
            store.actions.applyOperations({
                documentId: document.id,
                by: { kind: 'person' },
                operations: result.operations
            })
        ).toEqual({ applied: true, ids: {} });
        expect(store.state.currentDocument.shapes.next).toMatchObject({
            interactions: { activate: { type: 'navigate', screenId: 'details' } }
        });
    });

    it('starts the prototype on a page', async () => {
        const document = fixture();
        const { store, result } = await proposeLocally(document, 'start on Details');

        expect(result).toMatchObject({
            kind: 'proposed',
            operations: [{ op: 'updateFrame', frame: 'details', changes: { start: true } }]
        });
        if (result.kind !== 'proposed') {
            return;
        }
        expect(describeOperation(result.operations[0], document)).toBe(
            'Start the prototype on “Details”'
        );
        store.actions.applyOperations({
            documentId: document.id,
            by: { kind: 'person' },
            operations: result.operations
        });
        expect(startScreen(store.state.currentDocument)?.id).toBe('details');
    });
});

describe('record workflows', () => {
    const { action } = activationOperation;

    it('shares the same steps and outcomes on the canvas, in Flow and in Prototype', async () => {
        const document = (await storeWith(activationFixture())).state.currentDocument;
        const flow = flowDocumentContext(document, 'details');
        expect(flow.data.customers.fields.active.type).toBe('boolean');
        expect(flow.data.customers.rules).toMatchObject([{ id: 'activeNeedsCompany' }]);
        expect(JSON.stringify(flow)).not.toMatch(/Ada|Grace/);
        expect(flow.graph.recordTargets).toMatchObject({
            name: ['customers'],
            activate: ['customers']
        });
        expect(flow.graph.workflows.activate).toMatchObject({
            steps: [
                {
                    type: 'recordField',
                    change: 'set',
                    entityId: 'customers',
                    fieldId: 'active',
                    value: true
                },
                action.then
            ],
            outcomes: { success: 'navigate', failure: 'stay' }
        });
        expect(documentContext(document).graph.workflows).toEqual(flow.graph.workflows);
        const selected = documentContext({ ...document, selectedShapesIds: ['activate'] });
        expect(selected.graph.workflows).toEqual(flow.graph.workflows);
        expect(readOperations(activationOperation, [], selected)).toHaveLength(1);
    });

    it('proposes one reviewed change, matches the manual edit and undoes both steps together', async ({
        onTestFinished
    }) => {
        const seed = idleActivationFixture();
        const copies = await createCopies(2, (store) =>
            store.actions.addDocument({ ...snapshot(seed), id: DOCUMENT_ID })
        );
        onTestFinished(() => copies.forEach(({ collaboration }) => collaboration.dispose()));
        const [a, b] = copies;
        const { actions } = a.store;
        actions.openDocument(DOCUMENT_ID);
        const chat = new Chat(DOCUMENT_ID);
        chat.setDraft('Activate the customer, then open Home on success.');
        const events = [
            { type: 'start', requestId: 'activation', model: 'test' },
            { type: 'operation', operation: activationOperation },
            { type: 'done' }
        ];
        await chat.send({
            scope: 'flow',
            context: flowDocumentContext(shownDocument(a)),
            send: async () => new Response(events.map((event) => JSON.stringify(event)).join('\n')),
            check: (operations) => actions.checkOperations({ documentId: DOCUMENT_ID, operations })
        });
        const proposal = chat.getSnapshot().turns[0].proposal!;
        expect(proposal.operations).toHaveLength(1);
        expect(describeOperation(proposal.operations[0], seed)).toBe(
            'On “Details”, “Activate customer” sets Active to true, then opens “Home”'
        );
        expect(shownDocument(a).shapes.activate).toMatchObject({
            interactions: { activate: null }
        });
        const authors = a.collaboration.undoAuthors(DOCUMENT_ID);
        expect(
            chat.accept(({ operations, model, requestId }) =>
                actions.applyOperations({
                    documentId: DOCUMENT_ID,
                    by: { kind: 'ai', model, requestId },
                    operations
                })
            )
        ).toBe(true);
        settle(copies);
        const manual = await storeWith(seed);
        manual.actions.editInteractions({
            target: 'instance',
            id: 'activate',
            settings: { activate: action }
        });
        expect(shownDocument(b).shapes.activate).toEqual(
            manual.state.currentDocument.shapes.activate
        );
        expect(shownDocument(b).dataRecords).toEqual(seed.dataRecords);
        expect(a.collaboration.undoAuthors(DOCUMENT_ID)).toEqual([
            ...authors,
            expect.objectContaining({ kind: 'ai', requestId: 'activation' })
        ]);
        a.collaboration.undo(DOCUMENT_ID);
        settle(copies);
        expect(shownDocument(b).shapes.activate).toMatchObject({
            interactions: { activate: null }
        });
    });

    it('limits both targets to the inspected controls, current records, fields and pages', async () => {
        const document = (await storeWith(idleActivationFixture())).state.currentDocument;
        const flow = flowDocumentContext(document);
        const read = (changes: object) =>
            readOperations({ ...activationOperation, ...changes }, [], flow);
        expect(() => read({ control: 'next' })).toThrow(/record/i);
        expect(() => read({ action: { ...action, entityId: 'orders' } })).toThrow(/record/i);
        expect(() => read({ action: { ...action, fieldId: 'missing' } })).toThrow(/field/i);
        expect(() =>
            read({ action: { ...action, then: { type: 'navigate', screenId: 'gone' } } })
        ).toThrow(/page/i);
        expect(() =>
            readOperations(activationOperation, [], dataDocumentContext(document))
        ).toThrow();
        expect(() =>
            readOperations(
                activationOperation,
                [],
                documentContext({ ...document, selectedShapesIds: ['name'] })
            )
        ).toThrow();
        expect(() => read({ action: { ...action, then: action } })).toThrow();
        expect(() => read({ action: { ...action, change: 'toggle' } })).toThrow();
        expect(() => read({ action: undefined })).toThrow();
        expect(() =>
            readOperations(
                {
                    op: 'updateShape',
                    shape: 'next',
                    changes: { interactions: { activate: action } }
                },
                [],
                flow
            )
        ).toThrow();
    });

    it('advertises only the supported record changes and validates field types before review', async () => {
        const store = await storeWith(idleActivationFixture());
        const document = store.state.currentDocument;
        const context = flowDocumentContext(document);
        const tools = toolsFor({ task: 'edit', prompt: 'Activate', scope: 'prototype', context });
        expect(tools.find(({ name }) => name === 'setAction')).toHaveProperty(
            'parameters.properties.action.anyOf',
            expect.arrayContaining(
                ['set', 'add', 'toggle', 'reset'].map((change) =>
                    expect.objectContaining({
                        properties: expect.objectContaining({
                            type: { type: 'string', enum: ['recordField'] },
                            change: { type: 'string', enum: expect.arrayContaining([change]) },
                            then: expect.objectContaining({ required: ['type', 'screenId'] })
                        })
                    })
                )
            )
        );
        for (const [change, valid] of [
            [{ change: 'toggle' }, true],
            [{ change: 'reset' }, true],
            [{ change: 'add', amount: 1 }, false],
            [{ change: 'set', value: 'yes' }, false]
        ] as const) {
            const operations = readOperations(
                {
                    ...activationOperation,
                    action: {
                        type: 'recordField',
                        entityId: 'customers',
                        fieldId: 'active',
                        ...change
                    }
                },
                [],
                context
            );
            expect(
                store.actions.checkOperations({ documentId: document.id, operations }).valid
            ).toBe(valid);
        }
    });
});

describe('local test model link sentences', () => {
    const read = async (prompt: string, document = fixture()) =>
        interpret(prompt, (await contextOf(document)) as never);
    const link = {
        op: 'setAction',
        control: 'next',
        action: { type: 'navigate', screenId: 'details' }
    };

    it.each([
        'open Details when I click Continue',
        'go to the Details page when someone taps the Continue button',
        'When I tap Continue on Home, open Details',
        'link Continue button to Details',
        'Continue opens Details'
    ])('reads “%s”', async (prompt) => {
        expect(await read(prompt)).toEqual({ operations: [link], text: '' });
    });

    it.each(['make Continue bigger to fit', 'the Continue button goes to the top'])(
        'leaves “%s” to the other requests',
        async (prompt) => {
            expect((await read(prompt)).text).not.toContain('No page is named like');
        }
    );

    it('takes a link away', async () => {
        expect((await read('unlink Continue')).operations).toEqual([
            { op: 'setAction', control: 'next', action: null }
        ]);
    });

    it('asks which control when two fit equally, offering a sentence for each', async () => {
        const { operations, text } = await read(
            'open Details when I click Continue',
            fixture({ second: true })
        );

        expect(operations).toEqual([]);
        expect(text).toBe(
            [
                'Which “Continue”? Pick one:',
                '- `open Details when I click Continue button on Home`',
                '- `open Details when I click Continue later on Home`'
            ].join('\n')
        );
        expect(
            (
                await read(
                    'open Details when I click Continue later on Home',
                    fixture({ second: true })
                )
            ).operations
        ).toEqual([{ ...link, control: 'skip' }]);
    });

    it('takes the control on the page the player shows when another page has one too', () => {
        const flow = {
            currentScreenId: 'details',
            screens: {
                home: { name: 'Home', controls: { next: { name: 'Continue' } } },
                details: { name: 'Details', controls: { done: { name: 'Continue' } } }
            }
        };

        expect(interpret('open Home when I click Continue', { flow } as never)).toEqual({
            operations: [
                { ...link, control: 'done', action: { ...link.action, screenId: 'home' } }
            ],
            text: ''
        });
        expect(
            interpret('open Home when I click Continue', {
                flow: { ...flow, currentScreenId: undefined }
            } as never).text
        ).toContain('Which “Continue”?');
    });

    it('lists what a tap can do and what each control does now', async () => {
        const document = fixture();
        Object.assign(document.shapes.next, {
            interactions: { activate: { type: 'navigate', screenId: 'details' } }
        });
        const { operations, text } = await read('list actions', document);

        expect(operations).toEqual([]);
        expect(text).toContain('**What a tap can do**');
        expect(text).toContain('- set, toggle or reset a state');
        expect(text).toContain(
            '**On Home**\n- Continue button: opens Details\n- Name field: does nothing yet'
        );
        expect(text).toContain('**On Details**\n- none');
    });

    it('lists the events, pages, controls and states, on one page when named', async () => {
        const document = fixture();
        document.prototypeBooleans.open = { id: 'open', name: 'menuOpen', initial: false };

        expect((await read('list events on Home', document)).text).toBe(
            [
                '**What starts an action**',
                '- a tap or click on a control, or Space and Enter while it has focus',
                '- Enter in a text field that has an action',
                '**On Home**',
                '- Continue button: no action',
                '- Name field: no action'
            ].join('\n')
        );
        expect((await read('what pages are there?', document)).text).toBe(
            '**Pages**\n- Home (start)\n- Details'
        );
        expect((await read('show controls', document)).text).toContain(
            '- Continue button: does nothing yet'
        );
        expect((await read('list states', document)).text).toBe(
            '**States**\n- menuOpen: yes or no, starts false'
        );
        expect((await read('list actions on Settings', document)).text).toContain(
            'No page is named like `Settings`.'
        );
        expect((await read('what controls are on Details', document)).text).toBe(
            '**On Details**\n- none'
        );
        expect(interpret('list pages', { flow: { screens: {} } } as never).text).toContain(
            'No pages are shared.'
        );
    });

    it('names the pages when the one asked for is missing', async () => {
        expect((await read('open Settings when I click Continue')).text).toBe(
            'No page is named like `Settings`. Pages: `Home` · `Details`'
        );
    });

    it('offers a link example made from the document’s pages in help', async () => {
        expect((await read('help')).text).toContain(
            '**Link**\n- `open Details when I click Continue`'
        );
    });
});
