import { recordDetailFixture } from './support/dataList';
import { effectText, flowMachine } from 'src/app/flowMachine';
import { projectFlow, reachableScreens } from 'src/app/flowProjection';
import {
    describeRecordFieldAction,
    recordFieldActionProblem,
    stateActionProblem
} from 'src/app/prototypeState';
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
        order: 0,
        required: true
    };
    document.dataFields.active = {
        id: 'active',
        name: 'Active',
        entityId: 'customers',
        type: 'boolean',
        order: 0,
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

it('shows record-field actions in Flow and marks them broken once the field is gone', () => {
    const { document, listRow } = fixture();
    addDetailActionButton(document, listRow, 'toggleDetail', {
        type: 'recordField',
        change: 'toggle',
        entityId: 'customers',
        fieldId: 'active'
    });
    document.groupsIds = Object.keys(document.groups);
    document.layersIds = Object.keys(document.layers);
    document.componentsIds = Object.keys(document.components);
    const transition = () =>
        flowMachine(document)
            .states.flatMap((state) => state.transitions)
            .find((item) => item.instanceId === 'toggleDetail');

    expect(transition()?.effect).toEqual({ kind: 'recordField', text: 'toggles Active' });
    expect(effectText(transition()!.effect)).toBe('toggles Active');
    expect(transition()?.broken).toBeUndefined();
    expect(
        flowMachine(document).states.some((state) =>
            state.idle.some((item) => item.instanceId === 'toggleDetail')
        )
    ).toBe(false);

    delete document.dataFields.active;
    expect(transition()?.broken).toBe(
        'The record field it changes is gone or its value no longer fits'
    );
});

it('names a referenced record instead of showing its ID', () => {
    const { document } = fixture();
    document.dataFields.manager = {
        id: 'manager',
        name: 'Manager',
        entityId: 'customers',
        type: 'reference',
        order: 0,
        targetEntityId: 'customers',
        required: false
    };
    const action: RecordFieldAction = {
        type: 'recordField',
        change: 'set',
        entityId: 'customers',
        fieldId: 'manager',
        value: 'grace'
    };
    expect(describeRecordFieldAction(document, action)).toBe('Set Manager to “Grace”');
    expect(describeRecordFieldAction(document, action, true)).toBe('sets Manager to “Grace”');
});

it('warns when the page shows no record for the control to change', () => {
    const { document, listRow } = fixture();
    addDetailActionButton(document, listRow, 'toggleDetail', {
        type: 'recordField',
        change: 'toggle',
        entityId: 'customers',
        fieldId: 'active'
    });
    const warned = () => {
        const warnings: string[] = [];
        projectPreview(document, {}, warnings);

        return warnings.some((warning) => warning.includes('this page shows none'));
    };
    expect(warned()).toBe(false);
    const detail = document.shapes.detail as InstanceShape;
    delete detail.dataList;
    expect(warned()).toBe(true);
});

it('validates, persists, projects and applies numeric add actions on state and record fields', () => {
    const { document, listRow, session } = fixture();
    document.prototypeBooleans.count = { id: 'count', name: 'Count', type: 'number', initial: 2 };
    document.prototypeBooleans.title = { id: 'title', name: 'Title', type: 'text', initial: 'Hi' };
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

    expect(
        stateActionProblem(document, { type: 'state', change: 'add', stateId: 'count', amount: 1 })
    ).toBeUndefined();
    expect(
        stateActionProblem(document, { type: 'state', change: 'add', stateId: 'title', amount: 1 })
    ).toBe('Only a number state can be changed by an amount; Title holds text.');
    expect(
        stateActionProblem(document, {
            type: 'state',
            change: 'add',
            stateId: 'count',
            amount: Number.POSITIVE_INFINITY
        })
    ).toBe('Choose a finite number to add to Count.');

    const addAge: RecordFieldAction = {
        type: 'recordField',
        change: 'add',
        entityId: 'customers',
        fieldId: 'age',
        amount: 4
    };
    const subAge: RecordFieldAction = {
        type: 'recordField',
        change: 'add',
        entityId: 'customers',
        fieldId: 'age',
        amount: -25
    };
    expect(recordFieldActionProblem(document, addAge)).toBeUndefined();
    expect(describeRecordFieldAction(document, addAge)).toBe('Add 4 to Age');
    expect(describeRecordFieldAction(document, addAge, true)).toBe('adds 4 to Age');
    expect(describeRecordFieldAction(document, subAge)).toBe('Subtract 25 from Age');
    expect(describeRecordFieldAction(document, subAge, true)).toBe('subtracts 25 from Age');
    expect(recordFieldActionProblem(document, { ...addAge, fieldId: 'name' })).toBe(
        'Only a number field can be changed by an amount; Name holds text.'
    );

    expect(readInteractions({ activate: addAge })).toEqual({ activate: addAge });
    expect(
        readInteractions({
            activate: { type: 'state', change: 'add', stateId: 'count', amount: -2 }
        })
    ).toEqual({
        activate: { type: 'state', change: 'add', stateId: 'count', amount: -2 }
    });
    expect(() =>
        readInteractions({
            activate: { type: 'recordField', change: 'add', entityId: 'customers', fieldId: 'age' }
        })
    ).toThrow();

    const increased = applyRecordFieldAction(document, session, 'ada', {
        change: 'add',
        entityId: 'customers',
        fieldId: 'age',
        amount: 4
    });
    expect(increased.problems).toEqual({});
    expect(sessionDocument(document, increased.session).dataRecords.ada.values.age).toBe(40);

    const tooYoung = applyRecordFieldAction(document, increased.session, 'ada', {
        change: 'add',
        entityId: 'customers',
        fieldId: 'age',
        amount: -25
    });
    expect(tooYoung.problems.age).toBe('Customer must be at least 18.');
    expect(tooYoung.session).toBe(increased.session);

    addDetailActionButton(document, listRow, 'plusAge', addAge);
    addDetailActionButton(document, listRow, 'plusCount', {
        type: 'recordField',
        change: 'add',
        entityId: 'customers',
        fieldId: 'age',
        amount: 1
    });
    (document.shapes.plusCount as InstanceShape).interactions = {
        activate: { type: 'state', change: 'add', stateId: 'count', amount: 1 }
    };

    const drawing = projectPreview(document, {});
    const checked = readPreview(JSON.parse(JSON.stringify(drawing)));
    expect(checked).not.toBeNull();
    expect(
        actionableRecordChange(
            checked!,
            'details',
            { id: 'ada', entityId: 'customers' },
            { change: 'add', entityId: 'customers', fieldId: 'age', amount: 4 }
        )
    ).toEqual({
        record: { id: 'ada', entityId: 'customers' },
        action: { change: 'add', entityId: 'customers', fieldId: 'age', amount: 4 }
    });
    expect(
        actionableRecordChange(
            checked!,
            'details',
            { id: 'ada', entityId: 'customers' },
            { change: 'add', entityId: 'customers', fieldId: 'age', amount: 99 }
        )
    ).toBeUndefined();

    document.groupsIds = Object.keys(document.groups);
    document.layersIds = Object.keys(document.layers);
    document.componentsIds = Object.keys(document.components);
    const flow = projectFlow(document);
    const plusTransition = flowMachine(document)
        .states.flatMap((state) => state.transitions)
        .find((item) => item.instanceId === 'plusCount');
    expect(plusTransition?.effect).toEqual({ kind: 'addState', state: 'Count', amount: 1 });
    expect(plusTransition?.effect && effectText(plusTransition.effect)).toBe('adds 1 to Count');
    expect(reachableScreens(flow, 'details').has('details')).toBe(true);
});

it('adds decimals without drift and counts an unset field from zero', () => {
    const { document, session } = fixture();
    document.dataFields.age.required = false;
    document.dataRecords.ada.values.age = null;
    const add = { change: 'add', entityId: 'customers', fieldId: 'age', amount: 0.1 } as const;
    let current = session;
    for (let press = 0; press < 3; press += 1) {
        current = applyRecordFieldAction(document, current, 'ada', add).session;
    }

    expect(sessionDocument(document, current).dataRecords.ada.values.age).toBe(0.3);
});
