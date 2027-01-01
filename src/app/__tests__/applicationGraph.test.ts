import { fieldUses, incomingReferences } from '../applicationGraph';
import { listsUsing } from '../dataLists';
import { snapshot } from 'src/store';
import { dataListFixture, recordDetailFixture } from '../../../tests/support/dataList';
import {
    createCopies,
    DOCUMENT_ID,
    edit,
    settle,
    shownDocument
} from '../../../tests/support/collaboration';

it('counts mappings on authored instances once across records and Page sizes', () => {
    const { document, instance } = recordDetailFixture();
    for (const width of [320, 960]) {
        const id = `view-${width}`;
        document.frames[id] = {
            ...document.frames.home,
            id,
            kind: 'view',
            screenId: 'home',
            size: { width, height: 480 }
        };
    }
    instance.dataList!.fields = { label: 'name', subtitle: 'name' };
    expect(fieldUses(document).get('name')).toEqual([
        { kind: 'read', instanceId: 'name', propertyId: 'label', fieldPath: ['name'] },
        { kind: 'read', instanceId: 'name', propertyId: 'subtitle', fieldPath: ['name'] },
        { kind: 'read', instanceId: 'detail', propertyId: 'label', fieldPath: ['name'] }
    ]);
    expect(listsUsing(document, { fieldId: 'name' })).toBe(2);
});

it('separates incoming references from the fields read through a one-hop binding', () => {
    const { document, instance } = dataListFixture();
    document.dataEntities.companies = { id: 'companies', name: 'Companies' };
    const fields = document.dataFields;
    fields.company = {
        ...fields.name,
        id: 'company',
        name: 'Company',
        type: 'reference',
        targetEntityId: 'companies'
    };
    fields.title = { ...fields.name, id: 'title', entityId: 'companies' };
    fields.address = { ...fields.title, id: 'address', name: 'Address' };
    expect(incomingReferences(document, 'companies')).toEqual([fields.company]);
    expect(fieldUses(document).has('title')).toBe(false);
    expect(listsUsing(document, { entityId: 'companies' })).toBe(0);

    instance.dataList!.fields.subtitle = 'company.title';
    const uses = fieldUses(document);
    expect(uses.get('company')).toEqual([
        {
            kind: 'read',
            instanceId: 'name',
            propertyId: 'subtitle',
            fieldPath: ['company', 'title']
        }
    ]);
    expect(uses.get('title')).toEqual(uses.get('company'));
    expect(uses.has('address')).toBe(false);
    expect(listsUsing(document, { entityId: 'companies' })).toBe(1);
});

it('keeps stable targets after rename, concurrent instance deletion and undo', async () => {
    const { document } = recordDetailFixture();
    const copies = await createCopies(2, (store) =>
        store.actions.addDocument({ ...snapshot(document), id: DOCUMENT_ID })
    );
    const [a, b] = copies;
    for (const copy of copies) {
        copy.store.actions.openDocument(DOCUMENT_ID);
    }
    const stale = fieldUses(shownDocument(a))
        .get('name')!
        .find((use) => use.kind === 'read' && use.instanceId === 'detail');
    if (stale?.kind !== 'read') {
        throw new Error('Missing detail binding');
    }
    edit(a, (actions) => {
        actions.editData({
            kind: 'updateField',
            documentId: DOCUMENT_ID,
            id: 'name',
            changes: { name: 'Full name' }
        });
    });
    edit(b, (actions) => actions.removeShape('detail'));
    settle(copies);
    for (const copy of copies) {
        const current = shownDocument(copy);
        expect(current.dataFields.name.name).toBe('Full name');
        expect(fieldUses(current).get('name')).toEqual([
            { kind: 'read', instanceId: 'name', propertyId: 'label', fieldPath: ['name'] }
        ]);
    }
    a.store.actions.inspectDataBinding({ ...stale, documentId: DOCUMENT_ID });
    expect(a.store.state.ui.inspector.bindingFocus).toBeUndefined();
    b.collaboration.undo(DOCUMENT_ID);
    settle(copies);
    expect(fieldUses(shownDocument(a)).get('name')).toContainEqual(stale);
    expect(shownDocument(a).dataFields.name.name).toBe('Full name');
});

it('counts each validation rule once across conditions and message placement', () => {
    const { document } = dataListFixture();
    const operand = { kind: 'field', fieldId: 'name' } as const;
    document.dataRules.check = {
        id: 'check',
        entityId: 'customers',
        order: 0,
        message: 'Enter the customer name',
        when: { kind: 'isSet', operand },
        check: { kind: 'not', condition: { kind: 'isSet', operand } },
        fieldId: 'name'
    };
    expect(
        fieldUses(document)
            .get('name')
            ?.map((use) => use.kind)
    ).toEqual(['read', 'rule']);
    document.dataRules.check.fieldId = 'other';
    expect(fieldUses(document).get('other')).toEqual([
        { kind: 'rule', ruleId: 'check', entityId: 'customers', messageOnly: true }
    ]);
    expect(listsUsing(document, { fieldId: 'name' })).toBe(1);
});

it('indexes effective record writes by instance, preserving broken targets and ignoring visual variants', () => {
    const { document, instance } = dataListFixture();
    const source = document.components[instance.componentId];
    const action = {
        type: 'recordField',
        change: 'reset',
        entityId: 'customers',
        fieldId: 'name'
    } as const;
    source.interactions = { activate: action };
    source.variantIds = ['other'];
    document.components.other = {
        ...source,
        id: 'other',
        variantIds: [],
        interactions: { activate: null }
    };
    instance.variantId = 'other';
    delete instance.interactions;
    const writes = (id: string) =>
        fieldUses(document)
            .get(id)
            ?.filter((use) => use.kind === 'write') ?? [];
    expect(writes('name')).toEqual([
        {
            kind: 'write',
            instanceId: instance.id,
            entityId: 'customers',
            fieldId: 'name',
            change: 'reset',
            inherited: true
        }
    ]);
    instance.interactions = { activate: { ...action, fieldId: 'gone', change: 'add', amount: 1 } };
    expect(writes('name')).toEqual([]);
    expect(writes('gone')).toMatchObject([{ inherited: false, change: 'add', fieldId: 'gone' }]);
    expect(listsUsing(document, { fieldId: 'gone' })).toBe(0);
    instance.interactions = { activate: null };
    expect(writes('name')).toEqual([]);
    expect(writes('gone')).toEqual([]);
    instance.interactions = { activate: { type: 'navigate', screenId: 'details' } };
    expect(writes('name')).toEqual([]);
});

it('validates reverse field jumps and rejects stale write jumps', async () => {
    const { document, instance } = dataListFixture();
    const source = document.components[instance.componentId];
    source.interactions = {
        activate: {
            type: 'recordField',
            change: 'reset',
            entityId: 'customers',
            fieldId: 'name'
        }
    };
    const [copy] = await createCopies(1, (store) =>
        store.actions.addDocument({ ...snapshot(document), id: DOCUMENT_ID })
    );
    copy.store.actions.openDocument(DOCUMENT_ID);

    copy.store.actions.inspectDataField({
        documentId: DOCUMENT_ID,
        entityId: 'customers',
        fieldId: 'missing'
    });
    expect(copy.store.state.ui.inspector.fieldFocus).toBeUndefined();

    copy.store.actions.inspectDataField({
        documentId: DOCUMENT_ID,
        entityId: 'customers',
        fieldId: 'name'
    });
    expect(copy.store.state.ui.inspector.fieldFocus).toEqual({
        documentId: DOCUMENT_ID,
        entityId: 'customers',
        fieldId: 'name'
    });
    copy.store.actions.clearFieldFocus();
    expect(copy.store.state.ui.inspector.fieldFocus).toBeUndefined();

    const write = fieldUses(shownDocument(copy))
        .get('name')!
        .find((use) => use.kind === 'write');
    if (write?.kind !== 'write') {
        throw new Error('Missing write use');
    }
    copy.store.actions.inspectDataBinding({ ...write, documentId: DOCUMENT_ID });
    expect(copy.store.state.ui.inspector.bindingFocus).toEqual({
        ...write,
        documentId: DOCUMENT_ID
    });
    copy.store.actions.clearBindingFocus();

    edit(copy, (actions) => {
        actions.editInteractions({
            target: 'instance',
            id: instance.id,
            settings: { activate: null }
        });
    });
    copy.store.actions.inspectDataBinding({ ...write, documentId: DOCUMENT_ID });
    expect(copy.store.state.ui.inspector.bindingFocus).toBeUndefined();
});
