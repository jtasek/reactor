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
        { instanceId: 'name', propertyId: 'label', fieldPath: ['name'] },
        { instanceId: 'name', propertyId: 'subtitle', fieldPath: ['name'] },
        { instanceId: 'detail', propertyId: 'label', fieldPath: ['name'] }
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
        { instanceId: 'name', propertyId: 'subtitle', fieldPath: ['company', 'title'] }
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
        .find((use) => use.instanceId === 'detail')!;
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
            { instanceId: 'name', propertyId: 'label', fieldPath: ['name'] }
        ]);
    }
    a.store.actions.inspectDataBinding({ ...stale, documentId: DOCUMENT_ID });
    expect(a.store.state.ui.inspector.bindingFocus).toBeUndefined();
    b.collaboration.undo(DOCUMENT_ID);
    settle(copies);
    expect(fieldUses(shownDocument(a)).get('name')).toContainEqual(stale);
    expect(shownDocument(a).dataFields.name.name).toBe('Full name');
});
