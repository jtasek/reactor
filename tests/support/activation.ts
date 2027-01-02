import { recordDetailFixture } from './dataList';

export const activationOperation = {
    op: 'setAction',
    control: 'activate',
    action: {
        type: 'recordField',
        change: 'set',
        entityId: 'customers',
        fieldId: 'active',
        value: true,
        then: { type: 'navigate', screenId: 'home' }
    }
} as const;

/**
 * Customer activation workflow fixture:
 * - Boolean Active field and optional Company text field on Customers
 * - Rule: when Active is true, Company is required
 * - Ada has a Company (inactive); Grace is missing Company (inactive)
 * - Activate customer button on the detail Page sets Active = true, then returns to Home (list)
 */
export function activationFixture() {
    const { document } = recordDetailFixture();
    document.dataFields.company = {
        id: 'company',
        entityId: 'customers',
        name: 'Company',
        type: 'text',
        order: 1,
        required: false
    };
    document.dataFields.active = {
        id: 'active',
        entityId: 'customers',
        name: 'Active',
        type: 'boolean',
        order: 2,
        required: true
    };
    document.dataRules.activeNeedsCompany = {
        id: 'activeNeedsCompany',
        entityId: 'customers',
        fieldId: 'company',
        order: 0,
        message: 'Company is required for active customers.',
        when: {
            kind: 'equals',
            left: { kind: 'field', fieldId: 'active' },
            right: { kind: 'value', value: true }
        },
        check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'company' } }
    };
    document.dataRecords.ada.values = { name: 'Ada', company: 'Analytical Engines', active: false };
    document.dataRecords.grace.values = { name: 'Grace', company: '', active: false };

    const next = document.shapes.next;
    if (next.type !== 'instance') {
        throw new Error('Expected instance fixture');
    }
    const activateButton = {
        ...structuredClone(next),
        id: 'activate',
        name: 'Activate customer',
        parentFrameId: 'details',
        position: { x: 424, y: 180 },
        order: 'a6',
        overrides: { label: 'Activate customer' },
        interactions: { activate: structuredClone(activationOperation.action) }
    };
    document.shapes.activate = activateButton;
    document.shapesIds.push('activate');

    return document;
}

export function idleActivationFixture() {
    const document = activationFixture();
    Object.assign(document.shapes.activate, { interactions: { activate: null } });

    return document;
}
