import { Chat } from 'src/ai/chat';
import { readOperation } from 'src/ai/operations';
import { previewProposal } from 'src/ai/preview';
import { documentRevision, STALE_REVISION_PROBLEM } from 'src/app/documentRevision';
import type { Operation } from 'src/app/operations';
import { snapshot as json } from 'src/store';
import { dataListFixture } from '../support/dataList';
import { createTestStore } from '../support/store';
import { operations as screenOperations } from './cases/create-responsive-screen/case';

describe('visual proposal drafts', () => {
    it('stages responsive screens without changing the document or allocating real IDs', () => {
        const { store } = createTestStore();
        const document = store.state.currentDocument;
        const before = JSON.stringify(document.frames);
        const result = previewProposal(document, screenOperations.map(readOperation));

        expect(result.valid).toBe(true);
        expect(JSON.stringify(document.frames)).toBe(before);
        expect(document.shapesIds).toHaveLength(0);

        if (!result.valid) {
            throw new Error(result.problem);
        }

        expect(Object.values(result.document.frames).some((frame) => frame.kind === 'view')).toBe(
            true
        );
        expect(result.document.shapesIds.length).toBeGreaterThan(0);
        result.document.shapes[result.document.shapesIds[0]].name = 'Draft only';
        expect(document.shapesIds).toHaveLength(0);
    });

    it('reflects current values and refuses a proposal after its target is deleted', () => {
        const { store } = createTestStore();
        const document = store.state.currentDocument;
        store.actions.addShape({
            type: 'rectangle',
            name: 'Original',
            position: { x: 0, y: 0 },
            size: { width: 40, height: 20 }
        });
        const id = document.shapesIds[0];
        const operations: Operation[] = [
            { op: 'updateShape', shape: id, changes: { name: 'Proposed' } }
        ];
        const result = previewProposal(document, operations);

        expect(result.valid).toBe(true);
        expect(document.shapes[id].name).toBe('Original');

        if (!result.valid) {
            throw new Error(result.problem);
        }

        expect(result.document.shapes[id].name).toBe('Proposed');
        expect([...result.changes.ids]).toEqual([id]);
        expect(result.changes.removed).toEqual([]);
        store.actions.applyOperations({
            documentId: document.id,
            by: { kind: 'person' },
            operations: [{ op: 'deleteShapes', shapes: [id] }]
        });
        expect(previewProposal(document, operations).valid).toBe(false);
    });

    it('names what a proposal adds and changes, and where deleted shapes were', () => {
        const { store } = createTestStore();
        const document = store.state.currentDocument;
        store.actions.addShape({
            type: 'rectangle',
            name: 'Kept',
            position: { x: 0, y: 0 },
            size: { width: 40, height: 20 }
        });
        store.actions.addShape({
            type: 'rectangle',
            name: 'Removed',
            position: { x: 100, y: 50 },
            size: { width: 30, height: 10 }
        });
        const [kept, removed] = document.shapesIds;
        const result = previewProposal(document, [
            { op: 'updateShape', shape: kept, changes: { fill: '#ff0000' } },
            { op: 'deleteShapes', shapes: [removed] },
            {
                op: 'addShape',
                key: 'added',
                shape: {
                    type: 'rectangle',
                    name: 'Added',
                    position: { x: 200, y: 0 },
                    size: { width: 10, height: 10 }
                }
            }
        ]);

        if (!result.valid) {
            throw new Error(result.problem);
        }

        const added = result.document.shapesIds.find((id) => id !== kept)!;

        expect(new Set(result.changes.ids)).toEqual(new Set([kept, added]));
        expect(result.changes.removed).toHaveLength(1);
        expect(result.changes.removed[0].topLeft).toEqual({ x: 100, y: 50 });
        expect(result.changes.removed[0].width).toBe(30);
    });

    it('lists affected read and write bindings alongside the draft without mutating the document', () => {
        const { document: seed } = dataListFixture();
        const { store } = createTestStore();
        store.actions.addDocument({ ...json(seed), id: 'bindings-doc' });
        store.actions.openDocument('bindings-doc');
        const document = store.state.currentDocument;
        const emailFieldId = 'email';
        document.dataFields[emailFieldId] = {
            id: emailFieldId,
            entityId: 'customers',
            name: 'Email',
            type: 'text',
            required: false,
            order: 1
        };

        const beforeRevision = documentRevision(store.state, document.id);
        const result = previewProposal(document, [
            {
                op: 'updateShape',
                shape: 'name',
                changes: {
                    dataList: { entityId: 'customers', fields: { label: emailFieldId }, gap: 8 },
                    interactions: {
                        activate: {
                            type: 'recordField',
                            entityId: 'customers',
                            fieldId: emailFieldId,
                            change: 'set',
                            value: 'updated@example.com'
                        }
                    }
                }
            }
        ]);

        expect(result.valid).toBe(true);
        if (!result.valid) {
            throw new Error(result.problem);
        }

        expect(result.bindings).toEqual([
            {
                kind: 'read',
                change: 'changed',
                controlId: 'name',
                control: 'Name field',
                property: 'Label',
                previous: 'Customers.Name',
                target: 'Customers.Email'
            },
            {
                kind: 'write',
                change: 'added',
                controlId: 'name',
                control: 'Name field',
                target: 'sets Email to “updated@example.com” in Customers'
            }
        ]);
        expect(document.shapes.name).toMatchObject({
            dataList: { entityId: 'customers', fields: { label: 'name' }, gap: 8 }
        });
        expect(documentRevision(store.state, document.id)).toBe(beforeRevision);

        // Switching binding mode from list to record is also reported as a changed binding.
        const modeSwitch = previewProposal(document, [
            {
                op: 'updateShape',
                shape: 'name',
                changes: {
                    dataList: {
                        entityId: 'customers',
                        mode: 'record',
                        fields: { label: 'name' },
                        gap: 8
                    }
                }
            }
        ]);
        expect(modeSwitch.valid).toBe(true);
        if (!modeSwitch.valid) {
            throw new Error(modeSwitch.problem);
        }
        expect(modeSwitch.bindings).toEqual([
            {
                kind: 'read',
                change: 'changed',
                controlId: 'name',
                control: 'Name field',
                previous: 'repeats over Customers',
                target: 'shows the selected Customers record'
            }
        ]);

        // Leaving out the last field removes only that read; the list still repeats.
        const noFields = previewProposal(document, [
            {
                op: 'updateShape',
                shape: 'name',
                changes: { dataList: { entityId: 'customers', fields: {}, gap: 8 } }
            }
        ]);
        expect(noFields).toMatchObject({
            valid: true,
            bindings: [{ change: 'removed', property: 'Label', previous: 'Customers.Name' }]
        });
        expect(noFields.valid && noFields.bindings).toHaveLength(1);
    });

    it('keeps a field read distinct from a list whose control ID contains the property ID', () => {
        const { document, instance } = dataListFixture();
        const { store } = createTestStore();
        document.shapes['name:label'] = {
            ...structuredClone(instance),
            id: 'name:label',
            order: 'a5',
            name: '',
            dataList: { entityId: 'customers', fields: {}, gap: 8 }
        };
        document.shapesIds.push('name:label');
        store.actions.addDocument(json(document));
        const result = previewProposal(store.state.documents[document.id], [
            { op: 'deleteShapes', shapes: ['name', 'name:label'] }
        ]);
        expect(result).toMatchObject({
            valid: true,
            bindings: [
                { change: 'removed', controlId: 'name', previous: 'repeats over Customers' },
                {
                    change: 'removed',
                    controlId: 'name',
                    property: 'Label',
                    previous: 'Customers.Name'
                },
                { change: 'removed', control: 'name:label', previous: 'repeats over Customers' }
            ]
        });
    });

    it('leaves the document unchanged when a proposal is dismissed or invalid', async () => {
        const { store } = createTestStore();
        const document = store.state.currentDocument;
        store.actions.addShape({
            type: 'rectangle',
            name: 'Card',
            position: { x: 0, y: 0 },
            size: { width: 40, height: 20 }
        });
        const id = document.shapesIds[0];
        const beforeSnapshot = JSON.stringify(json(document.shapes));
        const revision = documentRevision(store.state, document.id);

        // Dismissed proposal in local Chat state never mutates the document.
        const chat = new Chat(document.id);
        chat.setDraft('Rename Card');
        const responseLine = JSON.stringify({
            type: 'operation',
            operation: { op: 'updateShape', shape: id, changes: { name: 'Renamed' } }
        });
        const doneLine = JSON.stringify({ type: 'done', model: 'test', requestId: 'req-1' });
        await chat.send({
            context: {},
            revision,
            check: (operations) =>
                store.actions.checkOperations({ documentId: document.id, operations }),
            send: async () =>
                new Response(`${responseLine}\n${doneLine}\n`, {
                    status: 200,
                    headers: { 'content-type': 'application/x-ndjson' }
                })
        });

        expect(chat.getSnapshot().turns[0].status).toBe('proposed');
        expect(chat.getSnapshot().turns[0].revision).toBe(revision);
        chat.discard();
        expect(chat.getSnapshot().turns[0].status).toBe('discarded');
        expect(JSON.stringify(json(document.shapes))).toBe(beforeSnapshot);
        expect(documentRevision(store.state, document.id)).toBe(revision);

        // Invalid batch fails cleanly without mutating the document.
        const invalid = store.actions.applyOperations({
            documentId: document.id,
            by: { kind: 'ai', model: 'test', requestId: 'req-2' },
            revision,
            operations: [{ op: 'updateShape', shape: 'missing-shape', changes: { name: 'Nope' } }]
        });
        expect(invalid.applied).toBe(false);
        expect(JSON.stringify(json(document.shapes))).toBe(beforeSnapshot);
        expect(documentRevision(store.state, document.id)).toBe(revision);

        // Selection, camera, and component-edit view state do not invalidate the revision, but a local edit does immediately.
        store.actions.selectShape(id);
        document.camera.position.x = 10;
        document.editingComponentId = 'comp-1';
        expect(documentRevision(store.state, document.id)).toBe(revision);

        store.actions.updateShape({ id, name: 'Manual' });
        const stale = store.actions.applyOperations({
            documentId: document.id,
            by: { kind: 'ai', model: 'test', requestId: 'req-3' },
            revision,
            operations: [{ op: 'updateShape', shape: id, changes: { name: 'Stale' } }]
        });
        expect(stale).toEqual({ applied: false, problem: STALE_REVISION_PROBLEM });
        expect(document.shapes[id].name).toBe('Manual');
    });
});
