import { Chat } from 'src/ai/chat';
import { documentContext } from 'src/ai/context';
import { readOperation } from 'src/ai/operations';
import { fieldUses } from 'src/app/applicationGraph';
import { dataFields, dataRecords } from 'src/app/data';
import { authoringKeys } from 'src/app/screenAuthoring';
import { projectPreview } from 'src/preview/project';
import type { PreviewNode } from 'src/shared/previewProtocol';
import { toolsFor } from '../../server/aiTasks';
import {
    DOCUMENT_ID,
    createCopies,
    edit,
    settle,
    sharedContent,
    shownDocument,
    type Copy
} from '../support/collaboration';
import { starterFixture } from './cases/revise-customer-list-binding/case';
import { fixtureDocument, startHarness } from './harness';
import { answer, replay } from './replay';

function content(copy: Copy) {
    // Undo is itself an edit and updates the document's modification time.
    const { fields, ...entities } = sharedContent(copy);

    return { ...entities, name: fields.name };
}

function lines(node: PreviewNode): string[] {
    return node.text === undefined ? (node.children ?? []).flatMap(lines) : [node.text];
}

describe('G2 graph-backed AI editing', () => {
    let harness: Awaited<ReturnType<typeof startHarness>>;

    beforeAll(async () => {
        harness = await startHarness();
    });
    afterAll(async () => {
        await harness.close();
    });

    it('accepts explicit list and record modes on AI input and still rejects unknown modes', () => {
        const tools = toolsFor({ task: 'edit', prompt: 'Bind the row', context: {} });
        const modes = ['list', 'record'];
        expect(tools.find(({ name }) => name === 'addShape')).toHaveProperty(
            'parameters.properties.shape.properties.dataList.properties.mode.enum',
            modes
        );
        expect(tools.find(({ name }) => name === 'updateShape')).toHaveProperty(
            'parameters.properties.changes.properties.dataList.anyOf.0.properties.mode.enum',
            modes
        );
        const list = { entityId: 'customers', fields: { title: 'name' }, gap: 12 };
        const add = (mode: string) =>
            readOperation({
                op: 'addShape',
                key: 'row',
                shape: { ...starterFixture.shapes.row, dataList: { ...list, mode } }
            });
        expect(add('list')).toMatchObject({ shape: { dataList: list } });
        expect(add('list')).not.toHaveProperty('shape.dataList.mode');
        expect(add('record')).toMatchObject({ shape: { dataList: { ...list, mode: 'record' } } });
        expect(() => add('invalid')).toThrow(/binding mode/);
        const detail = { ...list, mode: 'record', fields: { ...list.fields, subtitle: 'company' } };
        expect(
            readOperation({ op: 'updateShape', shape: 'row', changes: { dataList: detail } })
        ).toMatchObject({ changes: { dataList: detail } });
        expect(
            readOperation({ op: 'updateShape', shape: 'row', changes: { dataList: null } })
        ).toMatchObject({ changes: { dataList: null } });
    });

    it('revises the selected row in a fresh chat and undoes only that revision on both copies', async ({
        onTestFinished
    }) => {
        const copies = await createCopies(2, (store) => {
            store.actions.addDocument(fixtureDocument(starterFixture));
        });
        onTestFinished(() => copies.forEach(({ collaboration }) => collaboration.dispose()));
        const [a] = copies;
        const { actions } = a.store;
        const serverDocumentId = await harness.createServerDocument();

        async function proposeAndAccept(
            prompt: string,
            calls: Array<{ name: string; input: object }>
        ) {
            const before = content(a);
            const authors = a.collaboration.undoAuthors(DOCUMENT_ID);
            const chat = new Chat(serverDocumentId);
            const document = shownDocument(a);
            harness.answerWith(replay([answer({ calls })]).provider);
            chat.setDraft(prompt);
            await chat.send({
                send: harness.send,
                context: documentContext(document),
                reservedKeys: authoringKeys(document),
                check: (operations) =>
                    actions.checkOperations({ documentId: DOCUMENT_ID, operations })
            });
            const { turns } = chat.getSnapshot();
            expect(turns).toMatchObject([{ status: 'proposed' }]);
            settle(copies);
            for (const copy of copies) {
                expect(content(copy)).toEqual(before);
            }
            expect(
                chat.accept(({ model, requestId, operations }) =>
                    actions.applyOperations({
                        documentId: DOCUMENT_ID,
                        by: { kind: 'ai', model, requestId },
                        operations
                    })
                )
            ).toBe(true);
            settle(copies);
            expect(a.collaboration.undoAuthors(DOCUMENT_ID)).toEqual([
                ...authors,
                expect.objectContaining({ kind: 'ai', requestId: turns[0].proposal?.requestId })
            ]);
        }

        await proposeAndAccept(
            'Create Customers with Name and Company, add two sample customers and bind Name to the row title.',
            [
                {
                    name: 'addEntity',
                    input: {
                        key: 'customers',
                        name: 'Customers',
                        fields: [
                            { key: 'name', name: 'Name', type: 'text', required: true },
                            { key: 'company', name: 'Company', type: 'text' }
                        ],
                        labelField: 'name'
                    }
                },
                {
                    name: 'addRecords',
                    input: {
                        entity: 'customers',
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
                                gap: 12
                            }
                        }
                    }
                }
            ]
        );
        const document = shownDocument(a);
        const [entity] = Object.values(document.dataEntities);
        expect(entity.name).toBe('Customers');
        const [name, company] = dataFields(document, entity.id);
        expect([name.name, company.name]).toEqual(['Name', 'Company']);
        const records = dataRecords(document, entity.id);
        expect(records).toHaveLength(2);
        expect(fieldUses(document).has(company.id)).toBe(false);

        const position = { x: 72, y: 148 };
        expect(
            actions.applyOperations({
                documentId: DOCUMENT_ID,
                by: { kind: 'person' },
                operations: [{ op: 'updateShape', shape: 'row', changes: { position } }]
            }).applied
        ).toBe(true);
        const activate = { type: 'navigate', screenId: 'detailPage' } as const;
        edit(a, (actions) => {
            actions.editInteractions({ target: 'instance', id: 'row', settings: { activate } });
        });
        settle(copies);
        actions.selectShape('row');
        const beforeRevision = content(a);
        const { graph, data, selection } = documentContext(document);
        expect(selection).toEqual(['row']);
        expect(Object.keys(data)).toEqual([entity.id]);
        expect(graph.controls.row.action).toEqual({ ...activate, inherited: false });
        const binding = graph.controls.row.bindings!;
        expect(binding).toMatchObject({
            entityId: entity.id,
            mode: 'list',
            gap: 12,
            fields: { title: { fieldPath: [name.id], fieldId: name.id } }
        });

        await proposeAndAccept('Show Company on the second line of the selected Customer row.', [
            {
                name: 'updateShape',
                input: {
                    shape: 'row',
                    changes: {
                        dataList: {
                            entityId: binding.entityId,
                            mode: binding.mode,
                            gap: binding.gap,
                            fields: { title: binding.fields.title.fieldId, subtitle: company.id }
                        }
                    }
                }
            }
        ]);

        for (const copy of copies) {
            const doc = shownDocument(copy);
            expect(fieldUses(doc).get(company.id)).toEqual([
                { kind: 'read', instanceId: 'row', propertyId: 'subtitle', fieldPath: [company.id] }
            ]);
            expect(doc.shapes.row).toMatchObject({
                id: 'row',
                position,
                parentFrameId: 'listPage',
                interactions: { activate },
                dataList: {
                    entityId: entity.id,
                    fields: { title: name.id, subtitle: company.id },
                    gap: 12
                }
            });
            const list = projectPreview(doc, {}).screens[0].nodes.find(
                (node) => node.control?.role === 'list'
            )!;
            expect(list.children?.map(lines)).toEqual([
                ['Ada Lovelace', 'Analytical Engine'],
                ['Grace Hopper', 'Compiler Lab']
            ]);
            expect(list.children?.map((item) => item.children?.[0].control)).toMatchObject(
                records.map(({ id }) => ({
                    navigateTo: 'detailPage',
                    record: { entityId: entity.id, id }
                }))
            );
        }

        a.collaboration.undo(DOCUMENT_ID);
        settle(copies);
        for (const copy of copies) {
            expect(content(copy)).toEqual(beforeRevision);
        }
    });
});
