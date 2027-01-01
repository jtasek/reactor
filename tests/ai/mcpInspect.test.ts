import { inspectAppSnapshot } from 'src/ai/mcpInspect';
import { snapshot } from 'src/store';
import { dataListFixture } from '../support/dataList';
import { createTestStore } from '../support/store';

function fixture() {
    const { document } = dataListFixture();
    const { store } = createTestStore();
    store.actions.addDocument(snapshot(document));
    store.actions.openDocument(document.id);

    return { state: store.state, document: store.state.currentDocument };
}

it('never widens an empty selection to a whole-document inspection', () => {
    const { state, document } = fixture();
    expect(() => inspectAppSnapshot(state, document.id, { scope: 'selection' })).toThrow(/select/i);
});

it('omits sample values before measuring the metadata budget', () => {
    const { state, document } = fixture();
    document.dataRecords.ada.values.name = 'A'.repeat(33000);
    for (const scope of ['data', 'overview'] as const) {
        const { context } = inspectAppSnapshot(state, document.id, { scope });
        expect(context).toMatchObject({ data: { customers: { recordCount: 2 } } });
        expect(context).not.toHaveProperty('data.customers.records');
    }
});

it('does not interpolate sample labels into flow descriptions of reference writes', () => {
    const { state, document } = fixture();
    document.dataFields.contact = {
        id: 'contact',
        entityId: 'customers',
        name: 'Contact',
        type: 'reference',
        targetEntityId: 'customers',
        required: false,
        order: 1
    };
    const next = document.shapes.next;
    if (next.type !== 'instance') throw new Error('Invalid fixture');
    next.interactions = {
        activate: {
            type: 'recordField',
            entityId: 'customers',
            fieldId: 'contact',
            change: 'set',
            value: 'ada'
        }
    };
    for (const scope of ['flow', 'overview'] as const) {
        const { context } = inspectAppSnapshot(state, document.id, { scope });
        const serialized = JSON.stringify(context);
        expect(serialized).toContain('sets Contact');
        expect(serialized).not.toContain('Ada');
    }
    expect(document.dataRecords.ada.values.name).toBe('Ada');
});
