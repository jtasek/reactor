import { propose } from 'src/ai/client';
import { documentContext } from 'src/ai/context';
import { fieldUses } from 'src/app/applicationGraph';
import { dataFields, dataRecords } from 'src/app/data';
import { DOCUMENT_ID, createCopies, edit, settle, shownDocument } from '../support/collaboration';
import { fixtureDocument, startHarness, type Fixture } from './harness';
import { answer, MODELS, replay } from './replay';

const starterFixture: Fixture = {
    frames: {
        listPage: {
            kind: 'screen',
            name: 'Customers',
            position: { x: 0, y: 0 },
            size: { width: 390, height: 844 },
            fill: '#ffffff',
            start: true
        },
        detailPage: {
            kind: 'screen',
            name: 'Customer detail',
            position: { x: 460, y: 0 },
            size: { width: 390, height: 844 },
            fill: '#ffffff'
        }
    },
    shapes: {
        title: { type: 'text', position: { x: 0, y: 0 }, value: 'Name', fontSize: 16 },
        subtitle: { type: 'text', position: { x: 0, y: 24 }, value: 'Company', fontSize: 12 },
        row: {
            type: 'instance',
            name: 'Customer row',
            componentId: 'customerRow',
            parentFrameId: 'listPage',
            position: { x: 24, y: 96 },
            overrides: {}
        }
    },
    components: {
        customerRow: {
            name: 'Customer row',
            shapesIds: ['title', 'subtitle'],
            sourceOnly: true,
            props: [
                { id: 'title', label: 'Title', shapeId: 'title', key: 'text' },
                { id: 'subtitle', label: 'Subtitle', shapeId: 'subtitle', key: 'text' }
            ]
        }
    }
};

describe('G2 graph-backed AI editing', () => {
    let harness: Awaited<ReturnType<typeof startHarness>>;

    beforeAll(async () => {
        harness = await startHarness();
    });
    afterAll(async () => {
        await harness.close();
    });

    it('creates customers, preserves manual position and navigation across a fresh-chat revision, and undoes only the second AI edit', async () => {
        const copies = await createCopies(2, (store) => {
            store.actions.addDocument(fixtureDocument(starterFixture));
        });
        const [a] = copies;
        const serverDocumentId = await harness.createServerDocument();

        // Chat 1: create Customers (Name, Company) with sample records and bind Name to the row title.
        const firstCalls = [
            {
                name: 'addEntity',
                input: {
                    key: 'customers',
                    name: 'Customers',
                    fields: [
                        { key: 'name', name: 'Name', type: 'text', required: true },
                        { key: 'company', name: 'Company', type: 'text', required: false }
                    ],
                    labelField: 'name',
                    records: [
                        { values: { name: 'Ada Lovelace', company: 'Analytical Engine' } },
                        { values: { name: 'Grace Hopper', company: 'Compiler Lab' } }
                    ]
                }
            },
            {
                name: 'updateShape',
                input: {
                    shape: 'row',
                    changes: {
                        dataList: {
                            entityId: 'customers',
                            fields: { title: 'name' },
                            gap: 8
                        }
                    }
                }
            }
        ];
        harness.answerWith(
            replay([answer({ calls: firstCalls })], {
                provider: 'anthropic',
                model: MODELS.anthropic
            }).provider
        );

        const firstProposal = await propose({
            send: harness.send,
            documentId: serverDocumentId,
            request: {
                task: 'edit',
                prompt: 'Create a Customers entity with Name and Company fields and 2 sample customers, and bind Name to the Customer row title.',
                context: documentContext(shownDocument(a))
            },
            check: (operations) =>
                a.store.actions.checkOperations({ documentId: DOCUMENT_ID, operations }),
            signal: new AbortController().signal,
            onEvent: () => {}
        });
        if (firstProposal.kind !== 'proposed') {
            throw new Error(`Expected first proposal, got ${firstProposal.kind}`);
        }
        // Unaccepted proposal leaves both copies untouched.
        expect(Object.keys(shownDocument(a).dataEntities)).toHaveLength(0);

        const firstApplied = a.store.actions.applyOperations({
            documentId: DOCUMENT_ID,
            by: { kind: 'ai', model: firstProposal.model, requestId: firstProposal.requestId },
            operations: firstProposal.operations
        });
        expect(firstApplied.applied).toBe(true);
        settle(copies);

        const afterFirst = shownDocument(a);
        const entity = Object.values(afterFirst.dataEntities)[0];
        expect(entity?.name).toBe('Customers');
        const fields = dataFields(afterFirst, entity.id);
        const nameField = fields.find((field) => field.name === 'Name')!;
        const companyField = fields.find((field) => field.name === 'Company')!;
        expect(dataRecords(afterFirst, entity.id)).toHaveLength(2);
        expect(afterFirst.shapes.row.type === 'instance' && afterFirst.shapes.row.dataList).toEqual(
            {
                entityId: entity.id,
                fields: { title: nameField.id },
                gap: 8
            }
        );

        // Manual edits between chats: move the list by hand and link the row to the detail Page.
        const movedPosition = { x: 72, y: 148 };
        a.collaboration.startBatch(DOCUMENT_ID, { kind: 'person' });
        edit(a, (actions) => {
            actions.applyOperations({
                documentId: DOCUMENT_ID,
                by: { kind: 'person' },
                operations: [
                    {
                        op: 'updateShape',
                        shape: 'row',
                        changes: { position: movedPosition }
                    }
                ]
            });
        });
        a.collaboration.startBatch(DOCUMENT_ID, { kind: 'person' });
        edit(a, (actions) => {
            actions.editInteractions({
                target: 'instance',
                id: 'row',
                settings: { activate: { type: 'navigate', screenId: 'detailPage' } }
            });
        });
        settle(copies);

        // Fresh Chat 2 with Customer row selected: verify G1 graph context and add Company on line two.
        a.store.actions.selectShape('row');
        const secondContext = documentContext(shownDocument(a));
        expect(secondContext.graph.controls.row).toEqual({
            bindings: {
                entityId: entity.id,
                mode: 'list',
                fields: {
                    title: {
                        fieldPath: [nameField.id],
                        entityId: entity.id,
                        fieldId: nameField.id
                    }
                }
            },
            action: {
                type: 'navigate',
                screenId: 'detailPage',
                inherited: false
            }
        });
        expect(Object.keys(secondContext.data)).toEqual([entity.id]);

        const secondCalls = [
            {
                name: 'updateShape',
                input: {
                    shape: 'row',
                    changes: {
                        dataList: {
                            entityId: entity.id,
                            fields: { title: nameField.id, subtitle: companyField.id },
                            gap: 8
                        }
                    }
                }
            }
        ];
        harness.answerWith(
            replay([answer({ calls: secondCalls })], {
                provider: 'anthropic',
                model: MODELS.anthropic
            }).provider
        );

        const secondProposal = await propose({
            send: harness.send,
            documentId: serverDocumentId,
            request: {
                task: 'edit',
                prompt: 'Show Company on the second line of the selected Customer row.',
                context: secondContext
            },
            check: (operations) =>
                a.store.actions.checkOperations({ documentId: DOCUMENT_ID, operations }),
            signal: new AbortController().signal,
            onEvent: () => {}
        });
        if (secondProposal.kind !== 'proposed') {
            throw new Error(`Expected second proposal, got ${secondProposal.kind}`);
        }

        const secondApplied = a.store.actions.applyOperations({
            documentId: DOCUMENT_ID,
            by: { kind: 'ai', model: secondProposal.model, requestId: secondProposal.requestId },
            operations: secondProposal.operations
        });
        expect(secondApplied.applied).toBe(true);
        settle(copies);

        for (const copy of copies) {
            const doc = shownDocument(copy);
            const row = doc.shapes.row;
            expect(row?.type).toBe('instance');
            if (row?.type !== 'instance') continue;
            expect(row.id).toBe('row');
            expect(row.position).toEqual(movedPosition);
            expect(row.interactions?.activate).toEqual({
                type: 'navigate',
                screenId: 'detailPage'
            });
            expect(row.dataList).toEqual({
                entityId: entity.id,
                fields: { title: nameField.id, subtitle: companyField.id },
                gap: 8
            });
            expect(fieldUses(doc).get(nameField.id)).toContainEqual({
                kind: 'read',
                instanceId: 'row',
                propertyId: 'title',
                fieldPath: [nameField.id]
            });
            expect(fieldUses(doc).get(companyField.id)).toContainEqual({
                kind: 'read',
                instanceId: 'row',
                propertyId: 'subtitle',
                fieldPath: [companyField.id]
            });
        }

        // Undo removes only the second AI edit; manual position, navigation, and first AI edit stay.
        a.collaboration.undo(DOCUMENT_ID);
        settle(copies);

        for (const copy of copies) {
            const doc = shownDocument(copy);
            const row = doc.shapes.row;
            expect(row?.type).toBe('instance');
            if (row?.type !== 'instance') continue;
            expect(row.id).toBe('row');
            expect(row.position).toEqual(movedPosition);
            expect(row.interactions?.activate).toEqual({
                type: 'navigate',
                screenId: 'detailPage'
            });
            expect(row.dataList).toEqual({
                entityId: entity.id,
                fields: { title: nameField.id },
                gap: 8
            });
            expect(dataRecords(doc, entity.id)).toHaveLength(2);
            expect(fieldUses(doc).get(companyField.id)).toBeUndefined();
        }
    });
});
