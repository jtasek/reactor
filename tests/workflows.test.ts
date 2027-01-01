import { flowMachine } from 'src/app/flowMachine';
import { projectFlow } from 'src/app/flowProjection';
import {
    migratePersistedState,
    restoreDocuments,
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
import { snapshot as json } from 'src/store';
import { createCopies, DOCUMENT_ID, settle, shownDocument } from './support/collaboration';
import { recordDetailFixture } from './support/dataList';

const nodes = (items: PreviewNode[]): PreviewNode[] =>
    items.flatMap((item) => [
        item,
        ...nodes([...(item.children ?? []), ...Object.values(item.records ?? {})])
    ]);

/**
 * Customer activation workflow fixture:
 * - Boolean Active field and optional Company text field on Customers
 * - Rule: when Active is true, Company is required
 * - Ada has a Company (inactive); Grace is missing Company (inactive)
 * - Activate customer button on the detail Page sets Active = true, then returns to Home (list)
 */
function activationFixture() {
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
        interactions: {
            activate: {
                type: 'recordField' as const,
                change: 'set' as const,
                entityId: 'customers',
                fieldId: 'active',
                value: true,
                then: { type: 'navigate' as const, screenId: 'home' }
            }
        }
    };
    document.shapes.activate = activateButton;
    document.shapesIds.push('activate');

    return document;
}

describe('R9.1 workflows: record change followed by navigation on success', () => {
    it('validates the record change before navigation, blocks on rule error, and keeps authored samples unchanged', () => {
        const document = activationFixture();
        const drawing = projectPreview(document, {});
        const parsed = readPreview({ ...drawing, images: {} });

        const activateControl = nodes(parsed.screens.find((s) => s.id === 'details')!.nodes).find(
            (node) => node.control?.label === 'Activate customer'
        )?.control;

        expect(activateControl?.navigateTo).toBeUndefined();
        expect(activateControl?.changeRecordField).toEqual({
            entityId: 'customers',
            fieldId: 'active',
            change: 'set',
            value: true,
            thenNavigateTo: 'home'
        });

        const emptySession: RecordSession = { documentId: document.id, records: {} };

        // Grace is missing Company: validation fails, session stays unchanged.
        const graceCheck = actionableRecordChange(
            parsed,
            'details',
            { id: 'grace', entityId: 'customers' },
            activateControl?.changeRecordField
        );
        expect(graceCheck).toBeDefined();
        const graceResult = applyRecordFieldAction(
            document,
            emptySession,
            graceCheck!.record.id,
            graceCheck!.action
        );
        expect(graceResult.problems).toEqual({
            company: 'Company is required for active customers.'
        });
        expect(graceResult.session.records).toEqual({});

        // Ada has Company: validation succeeds in session memory only; Grace and authored samples stay untouched.
        const adaCheck = actionableRecordChange(
            parsed,
            'details',
            { id: 'ada', entityId: 'customers' },
            activateControl?.changeRecordField
        );
        expect(adaCheck).toBeDefined();
        const adaResult = applyRecordFieldAction(
            document,
            emptySession,
            adaCheck!.record.id,
            adaCheck!.action
        );
        expect(adaResult.problems).toEqual({});
        expect(adaResult.session.records.ada.values).toEqual({ active: true });
        expect(sessionDocument(document, adaResult.session).dataRecords.ada.values.active).toBe(
            true
        );
        expect(sessionDocument(document, adaResult.session).dataRecords.grace.values.active).toBe(
            false
        );
        // Authored samples remain unchanged.
        expect(document.dataRecords.ada.values.active).toBe(false);
        expect(document.dataRecords.grace.values.active).toBe(false);

        // Restart clears the session back to authored samples.
        const restarted: RecordSession = { documentId: document.id, records: {} };
        expect(sessionDocument(document, restarted).dataRecords.ada.values.active).toBe(false);

        // readPreview rejects a tampered thenNavigateTo referring to a missing page.
        const broken = structuredClone(drawing);
        const brokenControl = nodes(broken.screens.find((s) => s.id === 'details')!.nodes).find(
            (node) => node.control?.label === 'Activate customer'
        )?.control;
        brokenControl!.changeRecordField!.thenNavigateTo = 'missing-page';
        expect(() => readPreview({ ...broken, images: {} })).toThrow(/missing or hidden page/);
    });

    it('preserves old single actions and round-trips recordField + then through durable storage', () => {
        const document = activationFixture();
        const base = document.shapes.activate;
        if (base.type !== 'instance') {
            throw new Error('Expected instance');
        }
        // Add an old-style single recordField action without `then`.
        document.shapes.single = {
            ...structuredClone(base),
            id: 'single',
            name: 'Toggle active only',
            order: 'a7',
            interactions: {
                activate: {
                    type: 'recordField',
                    change: 'toggle',
                    entityId: 'customers',
                    fieldId: 'active'
                }
            }
        };
        document.shapesIds.push('single');

        const persisted = serializePersistedState({
            currentDocumentId: document.id,
            documents: { [document.id]: document }
        });
        const restored = restoreDocuments(migratePersistedState(persisted)!)[document.id];

        expect(
            restored.shapes.activate.type === 'instance' && restored.shapes.activate.interactions
        ).toEqual({
            activate: {
                type: 'recordField',
                change: 'set',
                entityId: 'customers',
                fieldId: 'active',
                value: true,
                then: { type: 'navigate', screenId: 'home' }
            }
        });
        expect(
            restored.shapes.single.type === 'instance' && restored.shapes.single.interactions
        ).toEqual({
            activate: {
                type: 'recordField',
                change: 'toggle',
                entityId: 'customers',
                fieldId: 'active'
            }
        });
    });

    it('shows both steps in Flow and authors the next action as a single Yjs undo step', async () => {
        const seed = activationFixture();
        // Start without `then`, then author it via editInteractions.
        if (
            seed.shapes.activate.type === 'instance' &&
            seed.shapes.activate.interactions?.activate?.type === 'recordField'
        ) {
            delete seed.shapes.activate.interactions.activate.then;
        }
        const copies = await createCopies(2, (store) =>
            store.actions.addDocument({ ...json(seed), id: DOCUMENT_ID })
        );
        const [a, b] = copies;
        a.store.actions.openDocument(DOCUMENT_ID);

        a.store.actions.editInteractions({
            target: 'instance',
            id: 'activate',
            settings: {
                activate: {
                    type: 'recordField',
                    change: 'set',
                    entityId: 'customers',
                    fieldId: 'active',
                    value: true,
                    then: { type: 'navigate', screenId: 'home' }
                }
            }
        });
        settle(copies);

        const flow = projectFlow(shownDocument(b));
        const detailsControls = flow.find((screen) => screen.id === 'details')!.controls;
        const activateFlow = detailsControls.find((control) => control.instanceId === 'activate')!;
        expect(activateFlow.target).toBe('home');
        expect(activateFlow.changesRecord?.text).toBe('sets Active to true, then opens “Home”');
        expect(activateFlow.changesRecord?.missing).toBe(false);

        const machine = flowMachine(shownDocument(b));
        const transition = machine.states
            .find((state) => state.id === 'details')!
            .transitions.find((item) => item.instanceId === 'activate')!;
        expect(transition.effect).toEqual({
            kind: 'recordField',
            text: 'sets Active to true, then opens “Home”'
        });

        // One undo step removes `then` cleanly across both copies.
        a.collaboration.undo(DOCUMENT_ID);
        settle(copies);
        const afterUndo = shownDocument(b).shapes.activate;
        expect(
            afterUndo.type === 'instance' &&
                afterUndo.interactions?.activate?.type === 'recordField' &&
                afterUndo.interactions.activate.then
        ).toBeUndefined();
    });
});
