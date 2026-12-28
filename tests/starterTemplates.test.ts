import { snapshot as json } from 'src/store';
import { v4 as newId } from 'uuid';
import { buildStarterTemplate } from 'src/templates/build';
import { STARTER_TEMPLATES, type StarterTemplateId } from 'src/templates/catalog';
import { createDocument } from 'src/app/factories';
import {
    serializePersistedState,
    restoreDocuments,
    migratePersistedState
} from 'src/app/services/documentStorage';
import { projectPreview } from 'src/preview/project';
import { breaksRule, dataProblems, dataRecords, runnableRules } from 'src/app/data';
import { createTestStore } from './support/store';

const EMPTY_STATES: Partial<Record<StarterTemplateId, string>> = {
    'list-detail': 'No projects yet',
    'sign-in': 'No projects yet',
    settings: 'No connected accounts'
};

it.each(STARTER_TEMPLATES)('keeps $name screens and native controls after saving', ({ id }) => {
    const pageCount = id === 'checkout' || id === 'forms' ? 4 : 3;
    const document = createDocument(buildStarterTemplate(id, newId));
    const saved = serializePersistedState({
        currentDocumentId: document.id,
        documents: { [document.id]: document }
    });
    const restored = restoreDocuments(migratePersistedState(saved)!)[document.id];
    expect(Object.keys(restored.shapes)).toHaveLength(Object.keys(document.shapes).length);
    expect(json(restored.dataRecords)).toEqual(json(document.dataRecords));
    expect(json(restored.dataRules)).toEqual(json(document.dataRules));
    expect(Object.values(restored.frames).filter((frame) => frame.kind === 'view')).toHaveLength(
        pageCount
    );
    expect(Object.values(restored.frames).filter((frame) => frame.definitionOnly)).toHaveLength(
        pageCount
    );
    const warnings: string[] = [];
    const preview = projectPreview(restored, {}, warnings);
    expect(preview.screens).toHaveLength(pageCount);
    expect(warnings).toEqual([]);
    const destinations = Object.values(restored.shapes).flatMap((shape) =>
        shape.type === 'instance' && shape.interactions?.activate?.type === 'navigate'
            ? [shape.interactions.activate.screenId]
            : []
    );
    expect(destinations.length).toBeGreaterThan(2);
    expect(
        destinations.every((destination) => restored.frames[destination]?.kind === 'screen')
    ).toBe(true);
    expect(JSON.stringify(preview)).toContain('button');
    if (EMPTY_STATES[id]) {
        expect(
            Object.values(restored.shapes).some(
                (shape) => shape.type === 'text' && shape.value === EMPTY_STATES[id]
            )
        ).toBe(true);
    }
    const controls = JSON.stringify(preview);
    const fields = Object.values(restored.shapes).filter(
        (shape) =>
            shape.type === 'instance' &&
            restored.components[shape.componentId]?.name === 'Text field'
    );
    // Fields show a hint, not their label a second time.
    fields.forEach((field) => {
        const { label, placeholder } = field.type === 'instance' ? field.overrides : {};
        expect(placeholder).toBeTruthy();
        expect(placeholder).not.toBe(label);
        expect(controls).toContain(`"placeholder":"${placeholder}"`);
    });
    expect(restored.camera.scale).toBeLessThan(1);
    expect(restored.dimensions).toEqual({});
});

it.each(STARTER_TEMPLATES)('gives $name a color and corners to change in one place', ({ id }) => {
    const { variables, shapes } = buildStarterTemplate(id, newId);
    const used = new Set(
        Object.values(shapes).flatMap((shape) => Object.values(shape.bindings ?? {}))
    );

    expect(Object.values(variables).map(({ name }) => name)).toEqual([
        'color/brand',
        'color/text',
        'radius/control'
    ]);
    Object.keys(variables).forEach((variableId) => expect(used).toContain(variableId));
});

it('keeps the checkout description together as one editable, wrapping text shape', () => {
    const { shapes } = buildStarterTemplate('checkout', newId);
    const description = Object.values(shapes).find(
        (shape) => shape.type === 'text' && shape.value.startsWith('An insulated steel bottle')
    );

    expect(description).toMatchObject({
        value: expect.stringContaining('and everything in between.'),
        wrapWidth: expect.any(Number)
    });
});

it('creates independent documents with access and leaves existing artwork alone', async () => {
    const { store } = createTestStore();
    await store.onInitialize();
    const originalId = store.state.currentDocumentId;
    const first = buildStarterTemplate('forms', newId);
    const second = buildStarterTemplate('forms', newId);
    store.actions.newDocumentFromTemplate(first);
    const firstId = store.state.currentDocumentId;
    store.actions.newDocumentFromTemplate(second);
    expect(store.state.currentDocumentId).not.toBe(firstId);
    expect(store.state.documents[originalId]).toBeDefined();
    expect(store.state.documentAccess[firstId]).toEqual({ role: 'admin' });
    expect(Object.keys(first.shapes).some((id) => id in second.shapes)).toBe(false);
    expect(Object.keys(first.frames).some((id) => id in second.frames)).toBe(false);
});

it('numbers repeated starters like new documents', async () => {
    const { store } = createTestStore();
    await store.onInitialize();
    store.actions.newDocumentFromTemplate(buildStarterTemplate('forms', newId));
    store.actions.newDocumentFromTemplate(buildStarterTemplate('forms', newId));
    store.actions.newDocumentFromTemplate(buildStarterTemplate('forms', newId));
    const names = Object.values(store.state.documents).map(({ name }) => name);
    expect(names).toEqual(
        expect.arrayContaining(['Forms starter', 'Forms starter 2', 'Forms starter 3'])
    );
});

it('shows sample data: a repeated list, a selected record and a form rule', () => {
    const projects = createDocument(buildStarterTemplate('list-detail', newId));
    const requests = createDocument(buildStarterTemplate('forms', newId));
    for (const document of [projects, requests]) {
        const lists = Object.values(document.shapes).flatMap((shape) =>
            shape.type === 'instance' && shape.dataList ? [shape.dataList] : []
        );
        expect(lists.map((list) => list.mode ?? 'list')).toEqual(['list', 'record']);
        expect(dataProblems(document)).toEqual([]);
        expect(Object.keys(document.dataRecords).length).toBeGreaterThan(2);
        expect(JSON.stringify(projectPreview(document, {}, []))).toContain('recordEntity');
    }
    const [entityId] = Object.keys(requests.dataEntities);
    const [rule] = runnableRules(requests, entityId);
    expect(rule.message).toBe('Urgent requests need details.');
    expect(
        dataRecords(requests, entityId).filter((record) => breaksRule(rule, record.values))
    ).toEqual([]);
    const urgent = dataRecords(requests, entityId).find((record) =>
        Object.values(record.values).includes('Urgent')
    )!;
    expect(breaksRule(rule, { ...urgent.values, [rule.fieldId!]: null })).toBe(true);
});
