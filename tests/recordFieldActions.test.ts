import { recordDetailFixture } from './support/dataList';
import { describeRecordFieldAction, recordFieldActionProblem } from 'src/app/prototypeState';
import {
    migratePersistedState,
    readInteractions,
    serializePersistedState
} from 'src/app/services/documentStorage';
import { projectPreview } from 'src/preview/project';
import {
    actionableRecordChange,
    applyRecordFieldAction,
    sessionDocument,
    type RecordSession
} from 'src/preview/recordForms';
import { readPreview, type PreviewNode } from 'src/shared/previewProtocol';
import type { InstanceShape, RecordFieldAction } from 'src/app/types';

function fixture() {
    const { document, instance } = recordDetailFixture();
    document.dataFields.age = {
        id: 'age',
        name: 'Age',
        entityId: 'customers',
        type: 'number',
        required: true
    };
    document.dataFields.active = {
        id: 'active',
        name: 'Active',
        entityId: 'customers',
        type: 'boolean',
        required: true
    };
    document.dataRecords.ada.values = { name: 'Ada', age: 36, active: true };
    document.dataRecords.grace.values = { name: 'Grace', age: 85, active: false };
    const session: RecordSession = { documentId: document.id, records: {} };

    return { document, listRow: instance, session };
}

function addDetailActionButton(
    document: ReturnType<typeof fixture>['document'],
    template: InstanceShape,
    id: string,
    action: RecordFieldAction
) {
    const button: InstanceShape = {
        ...structuredClone(template),
        id,
        name: 'Action',
        order: 'a6',
        parentFrameId: 'details',
        position: { x: 424, y: 180 },
        dataList: undefined,
        interactions: { activate: action }
    };
    document.shapes[id] = button;
    document.shapesIds.push(id);
}

it('validates and describes record-field actions', () => {
    const { document } = fixture();
    const toggleActive: RecordFieldAction = {
        type: 'recordField',
        change: 'toggle',
        entityId: 'customers',
        fieldId: 'active'
    };
    expect(recordFieldActionProblem(document, toggleActive)).toBeUndefined();
    expect(describeRecordFieldAction(document, toggleActive)).toBe('Toggle Active');

    const setAge: RecordFieldAction = {
        type: 'recordField',
        change: 'set',
        entityId: 'customers',
        fieldId: 'age',
        value: 40
    };
    expect(recordFieldActionProblem(document, setAge)).toBeUndefined();
    expect(describeRecordFieldAction(document, setAge)).toBe('Set Age to 40');

    const resetName: RecordFieldAction = {
        type: 'recordField',
        change: 'reset',
        entityId: 'customers',
        fieldId: 'name'
    };
    expect(recordFieldActionProblem(document, resetName)).toBeUndefined();
    expect(describeRecordFieldAction(document, resetName)).toBe('Reset Name');

    expect(recordFieldActionProblem(document, { ...toggleActive, entityId: 'missing' })).toBe(
        'The entity it changes was deleted.'
    );
    expect(recordFieldActionProblem(document, { ...toggleActive, fieldId: 'missing' })).toBe(
        'The field it changes was deleted.'
    );
    expect(recordFieldActionProblem(document, { ...toggleActive, fieldId: 'name' })).toBe(
        'Only a yes/no field can be switched; Name holds text.'
    );
    expect(recordFieldActionProblem(document, { ...setAge, value: 'not-a-number' })).toBe(
        'Age must be number.'
    );
});

it('persists and reads valid record-field actions and drops invalid ones', () => {
    const { document, listRow } = fixture();
    const action: RecordFieldAction = {
        type: 'recordField',
        change: 'set',
        entityId: 'customers',
        fieldId: 'name',
        value: 'Countess'
    };
    addDetailActionButton(document, listRow, 'renameButton', action);

    const serialized = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    const restored = migratePersistedState(serialized);
    const restoredButton = restored?.documents[document.id]?.shapes.renameButton;
    expect(
        restoredButton?.type === 'instance' ? restoredButton.interactions?.activate : undefined
    ).toEqual(action);

    expect(() =>
        readInteractions({
            activate: {
                type: 'recordField',
                change: 'set',
                entityId: 'customers',
                fieldId: 'name'
            }
        })
    ).toThrow();
});

it('applies set, toggle, and reset locally and enforces entity rules atomically', () => {
    const { document, session } = fixture();
    document.dataRules.adult = {
        id: 'adult',
        entityId: 'customers',
        check: {
            kind: 'greater',
            left: { kind: 'field', fieldId: 'age' },
            right: { kind: 'value', value: 17 }
        },
        message: 'Customer must be at least 18.',
        fieldId: 'age',
        order: 0
    };

    const toggled = applyRecordFieldAction(document, session, 'ada', {
        change: 'toggle',
        entityId: 'customers',
        fieldId: 'active'
    });
    expect(toggled.problems).toEqual({});
    expect(sessionDocument(document, toggled.session).dataRecords.ada.values.active).toBe(false);
    expect(document.dataRecords.ada.values.active).toBe(true);

    const rejected = applyRecordFieldAction(document, toggled.session, 'ada', {
        change: 'set',
        entityId: 'customers',
        fieldId: 'age',
        value: 12
    });
    expect(rejected.problems.age).toBe('Customer must be at least 18.');
    expect(rejected.session).toBe(toggled.session);

    const renamed = applyRecordFieldAction(document, toggled.session, 'ada', {
        change: 'set',
        entityId: 'customers',
        fieldId: 'name',
        value: 'Countess'
    });
    expect(renamed.problems).toEqual({});
    expect(sessionDocument(document, renamed.session).dataRecords.ada.values.name).toBe('Countess');

    const reset = applyRecordFieldAction(document, renamed.session, 'ada', {
        change: 'reset',
        entityId: 'customers',
        fieldId: 'name'
    });
    expect(reset.problems).toEqual({});
    expect(sessionDocument(document, reset.session).dataRecords.ada.values.name).toBe('Ada');
    expect(sessionDocument(document, reset.session).dataRecords.ada.values.active).toBe(false);
});

it('projects record-field actions on detail screens and list rows and validates over preview protocol', () => {
    const { document, listRow } = fixture();
    const toggleActive: RecordFieldAction = {
        type: 'recordField',
        change: 'toggle',
        entityId: 'customers',
        fieldId: 'active'
    };
    addDetailActionButton(document, listRow, 'toggleDetail', toggleActive);
    listRow.interactions = { activate: toggleActive };

    const drawing = projectPreview(document, {});
    const checked = readPreview(JSON.parse(JSON.stringify(drawing)));
    expect(checked).not.toBeNull();

    const collect = (
        nodes: PreviewNode[]
    ): NonNullable<PreviewNode['control']>['changeRecordField'][] =>
        nodes.flatMap((node) => [
            ...(node.control?.changeRecordField ? [node.control.changeRecordField] : []),
            ...(node.children ? collect(node.children) : [])
        ]);

    const details = checked!.screens.find((screen) => screen.id === 'details')!;
    expect(collect(details.nodes)).toContainEqual({
        change: 'toggle',
        entityId: 'customers',
        fieldId: 'active'
    });

    const home = checked!.screens.find((screen) => screen.id === 'home')!;
    expect(collect(home.nodes)).toEqual([
        { change: 'toggle', entityId: 'customers', fieldId: 'active', recordId: 'ada' },
        { change: 'toggle', entityId: 'customers', fieldId: 'active', recordId: 'grace' }
    ]);

    expect(
        actionableRecordChange(
            checked!,
            'details',
            { id: 'ada', entityId: 'customers' },
            { change: 'toggle', entityId: 'customers', fieldId: 'active' }
        )
    ).toEqual({
        record: { id: 'ada', entityId: 'customers' },
        action: { change: 'toggle', entityId: 'customers', fieldId: 'active' }
    });
    expect(
        actionableRecordChange(
            checked!,
            'home',
            { id: 'grace', entityId: 'customers' },
            { change: 'toggle', entityId: 'customers', fieldId: 'active', recordId: 'grace' }
        )
    ).toEqual({
        record: { id: 'grace', entityId: 'customers' },
        action: { change: 'toggle', entityId: 'customers', fieldId: 'active', recordId: 'grace' }
    });
    // Rejects forged actions that are not authored on the screen or target another record.
    expect(
        actionableRecordChange(
            checked!,
            'details',
            { id: 'ada', entityId: 'customers' },
            { change: 'set', entityId: 'customers', fieldId: 'name', value: 'Forged' }
        )
    ).toBeUndefined();
    expect(
        actionableRecordChange(
            checked!,
            'home',
            { id: 'missing', entityId: 'customers' },
            { change: 'toggle', entityId: 'customers', fieldId: 'active' }
        )
    ).toBeUndefined();
});
