import { dataDocumentContext, documentContext, MAX_CONTEXT_BYTES } from 'src/ai/context';
import { createComponent, createDocument, createShape } from 'src/app/factories';
import { fixtureDocument } from './harness';
import { prototypeDocument } from '../support/prototype';
import { dataListFixture } from '../support/dataList';
import { describeComponentProp } from 'src/app/componentProps';
import { responsiveDocument } from '../support/responsiveModes';

const label = (value: string) => ({ type: 'text', position: { x: 0, y: 0 }, value });

describe('AI document context', () => {
    it('keeps selected artwork editable when the document has hundreds of Flow controls', () => {
        const document = prototypeDocument();
        const control = document.shapes.next;
        for (let index = 0; index < 310; index += 1) {
            const id = `control-${index}`;
            document.shapes[id] = { ...control, id };
            document.shapesIds.push(id);
        }
        document.selectedShapesIds = ['next'];

        expect(() => documentContext(document)).not.toThrow();
        expect(documentContext(document).flow.screens).toEqual({});
        document.selectedShapesIds = [];
        expect(() => documentContext(document)).toThrow('Select a page or some shapes');
    });

    it('resolves width-selected modes independently of Theme for each selected Screen view', () => {
        const document = responsiveDocument();
        const mobile = documentContext({
            ...document,
            selectedShapesIds: [],
            selectedFrameId: 'mobile'
        });
        const desktop = documentContext({
            ...document,
            selectedShapesIds: [],
            selectedFrameId: 'desktop'
        });

        expect(mobile.variables.font.resolved).toMatchObject({
            value: 14,
            modeId: 'xs',
            usesBaseValue: false
        });
        expect(mobile.variables.ink.resolved.value).toBe('#ddeeff');
        expect(mobile.resolution.sources.media).toBe('Page width · 360px');
        expect(desktop.variables.font.resolved.value).toBe(20);
        expect(desktop.variables.ink.resolved).toMatchObject({
            value: '#112233',
            modeId: 'light',
            usesBaseValue: true
        });
    });

    it('describes component property types, source defaults, role links and alternate dependencies', () => {
        const document = fixtureDocument({ shapes: { title: label('Continue') } });
        document.components.button = createComponent({
            id: 'button',
            name: 'Button',
            shapesIds: ['title'],
            props: [{ id: 'caption', label: 'Title: Text', shapeId: 'title', key: 'text' }],
            interaction: { role: 'button', props: { label: 'caption' } },
            variantIds: ['compact']
        });
        document.components.compact = createComponent({ id: 'compact', name: 'Compact' });
        document.shapes.instance = createShape({
            id: 'instance',
            name: 'Button',
            order: 'a1',
            type: 'instance',
            componentId: 'button',
            position: { x: 0, y: 0 },
            overrides: {}
        });
        document.shapesIds.push('instance');
        document.selectedShapesIds = ['instance'];
        const before = JSON.stringify(document);
        const { components } = documentContext(document);

        expect(components.button.props).toEqual([
            describeComponentProp(document.components.button, 'caption', document)
        ]);
        expect(components.button.props[0]).toMatchObject({
            id: 'caption',
            type: 'text',
            defaultValue: 'Continue',
            key: 'text'
        });
        expect(components.button.interaction).toEqual({
            role: 'button',
            props: { label: 'caption' }
        });
        expect(components.button.role).toEqual({
            role: 'button',
            props: { label: 'Continue' },
            problems: []
        });
        expect(components.compact.name).toBe('Compact');
        expect(JSON.stringify(document)).toBe(before);
    });

    it('keeps authored alias values and describes resolution in the selected view', () => {
        const document = prototypeDocument();
        document.variables.palette = {
            id: 'palette',
            name: 'Palette',
            type: 'color',
            dimensionId: 'theme',
            values: { default: '#ffffff', dark: '#111111' }
        };
        document.variables.surface = {
            id: 'surface',
            name: 'Surface',
            type: 'color',
            alias: 'palette',
            values: { default: '#ff0000' }
        };
        const context = documentContext({
            ...document,
            selectedShapesIds: [],
            groupsIds: [],
            layersIds: [],
            componentsIds: [],
            selectedFrameId: 'view'
        });

        expect(context.resolution).toMatchObject({
            scope: 'frame',
            frameId: 'view',
            modes: { theme: 'dark' }
        });
        expect(context.variables.surface).toMatchObject({
            value: '#ff0000',
            alias: 'palette',
            resolved: {
                value: '#111111',
                definitionId: 'palette',
                dimensionId: 'theme',
                modeId: 'dark',
                usesBaseValue: false,
                problems: []
            }
        });
        delete document.variables.palette.values.dark;
        const fallback = documentContext({
            ...document,
            selectedShapesIds: [],
            groupsIds: [],
            layersIds: [],
            componentsIds: [],
            selectedFrameId: 'view'
        });
        expect(fallback.variables.surface.resolved).toMatchObject({
            value: '#ffffff',
            usesBaseValue: true
        });
        expect(document.variables.surface.values.default).toBe('#ff0000');
    });

    it('sends the selection and its group, without unrelated shapes or variables', () => {
        const document = fixtureDocument({
            shapes: {
                title: label('Title'),
                caption: label('Caption'),
                private: label('Unrelated private text')
            },
            groups: { card: { name: 'Card', shapes: ['title', 'caption'] } },
            variables: { secret: { name: 'Secret', type: 'text', value: 'Private variable' } }
        });

        document.selectedShapesIds = ['title'];
        const before = JSON.stringify(document);
        const context = documentContext(document);

        expect(Object.keys(context.shapes)).toEqual(['title', 'caption']);
        expect(context.groups).toEqual({ card: { name: 'Card', shapes: ['title', 'caption'] } });
        expect(context.variables).toEqual({});
        expect(context.components).toEqual({});
        expect(context.selection).toEqual(['title']);
        expect(JSON.stringify(context)).not.toMatch(/private|Secret|Private variable/);
        expect(JSON.stringify(document)).toBe(before);
    });

    it('follows bindings and nested text templates, including cycles and escaped text', () => {
        const document = fixtureDocument({
            shapes: {
                title: {
                    ...label('Welcome Ada'),
                    template: '${greeting$Greeting}',
                    bindings: { fill: 'brand' }
                }
            },
            variables: {
                brand: { name: 'Brand', type: 'color', value: '#3366ff' },
                greeting: { name: 'Greeting', type: 'text', value: '${name$Name} \\${Secret}' },
                name: { name: 'Name', type: 'text', value: '${Greeting}' },
                secret: { name: 'Secret', type: 'text', value: 'Not referenced' }
            }
        });

        document.selectedShapesIds = ['title'];
        const { variables } = documentContext(document);

        expect(Object.keys(variables).sort()).toEqual(['brand', 'greeting', 'name']);
        expect(variables.greeting.value).toBe('${name$Name} \\${Secret}');
    });

    it('includes nested component sources and their variable and override dependencies', () => {
        const document = fixtureDocument({
            shapes: {
                card: {
                    type: 'instance',
                    componentId: 'outer',
                    position: { x: 10, y: 10 },
                    overrides: { heading: '${title$Title}', color: { variableId: 'accent' } }
                },
                unrelated: label('Private canvas content')
            },
            variables: {
                title: { name: 'Title', type: 'text', value: 'Hello' },
                accent: { name: 'Accent', type: 'color', value: '#ff6600' },
                sourceColor: { name: 'Source color', type: 'color', value: '#000000' },
                unused: { name: 'Unused', type: 'text', value: 'Private' }
            }
        });
        const nested = createShape({
            name: 'Nested',
            order: 'a0',
            type: 'instance',
            componentId: 'inner',
            position: { x: 0, y: 0 },
            overrides: {}
        });
        const source = createShape({
            name: 'Source',
            order: 'a0',
            type: 'text',
            position: { x: 0, y: 0 },
            value: 'Source text',
            bindings: { fill: 'sourceColor' }
        });

        document.components = {
            outer: createComponent({
                id: 'outer',
                name: 'Card',
                shapesIds: [nested.id],
                sourceShapes: { [nested.id]: nested }
            }),
            inner: createComponent({
                id: 'inner',
                name: 'Label',
                shapesIds: [source.id],
                sourceShapes: { [source.id]: source }
            }),
            unused: createComponent({ id: 'unused', name: 'Private component' })
        };
        document.selectedShapesIds = ['card'];
        const context = documentContext(document);

        expect(Object.keys(context.shapes)).toEqual(['card']);
        expect(Object.keys(context.components).sort()).toEqual(['inner', 'outer']);
        expect(context.components.inner.shapes[source.id]).toMatchObject({ value: 'Source text' });
        expect(Object.keys(context.variables).sort()).toEqual(['accent', 'sourceColor', 'title']);
        expect(JSON.stringify(context)).not.toMatch(/Private|createdBy|modifiedBy|selected/);
    });

    it('keeps small documents and their design system available with no selection', () => {
        const document = fixtureDocument({
            shapes: { title: label('Welcome') },
            variables: { brand: { name: 'Brand', type: 'color', value: '#3366ff' } }
        });

        document.selectedShapesIds = [];
        const context = documentContext(document);

        expect(context.selection).toEqual([]);
        expect(Object.keys(context.shapes)).toEqual(['title']);
        expect(context.variables.brand.value).toBe('#3366ff');
    });

    it('rejects oversized UTF-8 context instead of silently truncating it', () => {
        const document = fixtureDocument({
            shapes: { title: label('🎨'.repeat(MAX_CONTEXT_BYTES / 4)) }
        });

        document.selectedShapesIds = ['title'];
        expect(() => documentContext(document)).toThrow(/select fewer items/i);
    });

    it('allows a small selection from a document that is too large to send whole', () => {
        const document = fixtureDocument({
            shapes: {
                title: label('Welcome'),
                private: label('x'.repeat(MAX_CONTEXT_BYTES))
            }
        });

        document.selectedShapesIds = [];
        expect(() => documentContext(document)).toThrow(/select a page or some shapes/i);
        document.selectedShapesIds = ['title'];
        expect(Object.keys(documentContext(document).shapes)).toEqual(['title']);
    });

    it('never widens a stale field selection to the full Data context', () => {
        const { document } = dataListFixture();
        delete document.dataEntities.customers;
        expect(() => dataDocumentContext(document, 'name')).toThrow(/field is unavailable/i);
        delete document.dataFields.name;
        expect(() => dataDocumentContext(document, 'name')).toThrow(/field is unavailable/i);
    });

    it('bounds the number of records even when their JSON would fit', () => {
        const document = fixtureDocument({
            variables: Object.fromEntries(
                Array.from({ length: 301 }, (_, index) => [
                    String(index),
                    {
                        name: String(index),
                        type: 'boolean',
                        value: false
                    }
                ])
            )
        });

        document.selectedShapesIds = [];
        expect(() => documentContext(document)).toThrow(/select a page or some shapes/i);
    });

    it('charges fields and runnable rules to the same context budget, but not record names', () => {
        const { document, instance } = dataListFixture();
        document.selectedShapesIds = [instance.id];
        // One entity, 298 fields and one rule fit exactly.
        for (let index = 1; index < 298; index++) {
            const id = `f${index}`;
            document.dataFields[id] = { ...document.dataFields.name, id };
        }
        document.dataRules.required = {
            id: 'required',
            entityId: 'customers',
            order: 0,
            message: 'Enter a name',
            check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'name' } }
        };
        expect(() => dataDocumentContext(document)).not.toThrow();
        expect(() => documentContext(document)).toThrow(/too large/i);
        document.dataRecords.third = { ...document.dataRecords.ada, id: 'third' };
        expect(() => dataDocumentContext(document)).not.toThrow();
        document.dataFields.last = { ...document.dataFields.name, id: 'last' };
        expect(() => dataDocumentContext(document)).toThrow(/too much data/i);
    });

    it('flags bindings whose entity or component property no longer exists', () => {
        const { document, instance } = dataListFixture();
        document.selectedShapesIds = [instance.id];
        const binding = () => documentContext(document).graph.controls[instance.id].bindings!;
        instance.dataList!.fields.deleted = 'name';
        expect(binding().fields.deleted).toMatchObject({ fieldPath: ['name'], missing: true });
        delete document.dataEntities.customers;
        expect(binding().fields.label).toMatchObject({ fieldPath: ['name'], missing: true });
    });

    it('keeps component source drawing order and ends cyclic component references', () => {
        const document = fixtureDocument({
            shapes: {
                card: {
                    type: 'instance',
                    componentId: 'card',
                    position: { x: 0, y: 0 },
                    overrides: {}
                }
            }
        });
        const lower = createShape({
            type: 'text',
            name: 'Lower',
            order: 'a0',
            position: { x: 0, y: 0 },
            value: 'Lower'
        });
        const upper = createShape({
            type: 'instance',
            name: 'Upper',
            order: 'a1',
            position: { x: 0, y: 0 },
            componentId: 'card',
            overrides: {}
        });

        document.components.card = createComponent({
            id: 'card',
            shapesIds: [upper.id, lower.id],
            sourceShapes: { [upper.id]: upper, [lower.id]: lower }
        });
        document.selectedShapesIds = ['card'];
        const context = documentContext(document);

        expect(Object.keys(context.components)).toEqual(['card']);
        expect(Object.keys(context.components.card.shapes)).toEqual([lower.id, upper.id]);
    });

    it('sends text mode values and the variables they show', () => {
        const document = createDocument({
            dimensions: {
                density: {
                    id: 'density',
                    name: 'Density',
                    order: 0,
                    defaultModeId: 'small',
                    modes: {
                        small: { id: 'small', name: 'Small', order: 0 },
                        large: { id: 'large', name: 'Large', order: 1 }
                    }
                }
            },
            variables: {
                name: { id: 'name', name: 'Name', type: 'text', values: { default: 'Ada' } },
                copy: {
                    id: 'copy',
                    name: 'Copy',
                    type: 'text',
                    dimensionId: 'density',
                    values: { default: 'Hi', large: 'Hello ${name$Name}' }
                }
            }
        });
        const context = documentContext({ ...document, selectedShapesIds: [] });

        expect(context.variables.copy).toMatchObject({
            dimensionId: 'density',
            modeValues: { large: 'Hello ${name$Name}' }
        });
        expect(context.variables.name).toMatchObject({ value: 'Ada' });
    });
    it('lists component source members in drawing order without unrelated shapes', () => {
        const shape = (id: string, order: string) => ({
            ...createShape({ type: 'text', position: { x: 0, y: 0 }, value: id, name: id, order }),
            id
        });
        const shapes = {
            top: shape('top', 'a2'),
            bottom: shape('bottom', 'a0'),
            other: shape('other', 'a1')
        };
        const document = createDocument({ shapes });
        document.components.card = createComponent({
            id: 'card',
            name: 'Card',
            shapesIds: ['top', 'missing', 'bottom', 'top']
        });
        document.shapes.instance = {
            ...createShape({
                type: 'instance',
                position: { x: 0, y: 0 },
                componentId: 'card',
                overrides: {},
                name: 'Card',
                order: 'a3'
            }),
            id: 'instance'
        } as typeof document.shapes.instance;
        document.shapesIds.push('instance');

        const { components } = documentContext({ ...document, selectedShapesIds: [] });

        expect(Object.keys(components.card.shapes)).toEqual(['bottom', 'top']);
    });

    it('describes a selected control’s bindings, rules and effective action targets without unrelated entities', () => {
        const { document, instance } = dataListFixture();
        document.dataEntities.companies = { id: 'companies', name: 'Companies' };
        document.dataEntities.secrets = { id: 'secrets', name: 'Private Audit Log' };
        document.dataFields.company = {
            ...document.dataFields.name,
            id: 'company',
            name: 'Company',
            type: 'reference',
            required: false,
            targetEntityId: 'companies'
        };
        document.dataFields.companyName = {
            ...document.dataFields.name,
            id: 'companyName',
            entityId: 'companies',
            name: 'Company name'
        };
        document.dataFields.secretNote = {
            ...document.dataFields.name,
            id: 'secretNote',
            entityId: 'secrets',
            name: 'Secret note'
        };
        document.dataRecords.secret1 = {
            id: 'secret1',
            entityId: 'secrets',
            order: 0,
            values: { secretNote: 'Top secret' }
        };
        document.dataRules.customerNameRequired = {
            id: 'customerNameRequired',
            entityId: 'customers',
            order: 0,
            message: 'Name is required',
            check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'name' } },
            fieldId: 'name'
        };
        document.dataRules.secretRule = {
            id: 'secretRule',
            entityId: 'secrets',
            order: 0,
            message: 'Secret rule',
            check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'secretNote' } }
        };
        instance.dataList!.fields = { label: 'company.companyName' };
        const source = document.components[instance.componentId];
        source.interactions = {
            activate: {
                type: 'recordField',
                change: 'reset',
                entityId: 'customers',
                fieldId: 'name'
            }
        };
        delete instance.interactions;

        document.selectedShapesIds = [instance.id];
        const context = documentContext(document);

        expect(context.graph.controls[instance.id]).toEqual({
            bindings: {
                entityId: 'customers',
                mode: 'list',
                gap: 8,
                fields: {
                    label: {
                        fieldPath: ['company', 'companyName'],
                        entityId: 'companies',
                        fieldId: 'companyName'
                    }
                }
            },
            action: {
                type: 'recordField',
                change: 'reset',
                entityId: 'customers',
                fieldId: 'name',
                inherited: true
            }
        });
        expect(Object.keys(context.data).sort()).toEqual(['companies', 'customers']);
        expect(context.data.customers.rules).toEqual([
            {
                id: 'customerNameRequired',
                check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'name' } },
                message: 'Name is required',
                fieldId: 'name'
            }
        ]);
        expect(JSON.stringify(context)).not.toMatch(/Private Audit Log|Top secret|Secret rule/);

        instance.interactions = {
            activate: {
                type: 'recordField',
                change: 'reset',
                entityId: 'customers',
                fieldId: 'name',
                then: { type: 'navigate', screenId: 'deleted-page' }
            }
        };
        expect(documentContext(document).graph.controls[instance.id].action).toMatchObject({
            problem: 'The page it opens is unavailable.'
        });
        // The record step fails first, before the next page can be reached.
        delete document.dataFields.name;
        expect(documentContext(document).graph.controls[instance.id].action).toMatchObject({
            problem: 'The field it changes was deleted.'
        });

        // Explicit removal suppresses the inherited action from the effective graph.
        instance.interactions = { activate: null };
        expect(documentContext(document).graph.controls[instance.id].action).toBeUndefined();

        // Surviving broken references are flagged at their source.
        instance.dataList!.fields = { label: 'deleted-field' };
        instance.interactions = {
            activate: {
                type: 'recordField',
                change: 'reset',
                entityId: 'customers',
                fieldId: 'deleted-field'
            }
        };
        expect(documentContext(document).graph.controls[instance.id]).toMatchObject({
            bindings: {
                fields: {
                    label: { fieldPath: ['deleted-field'], missing: true }
                }
            },
            action: {
                type: 'recordField',
                fieldId: 'deleted-field',
                inherited: false,
                problem: 'The field it changes was deleted.'
            }
        });
    });

    it('describes a selected field in Data context using G1 uses and omits unrelated entities', () => {
        const { document, instance } = dataListFixture();
        document.dataEntities.secrets = { id: 'secrets', name: 'Private Audit Log' };
        document.dataFields.secretNote = {
            ...document.dataFields.name,
            id: 'secretNote',
            entityId: 'secrets',
            name: 'Secret note'
        };
        document.dataRecords.secret1 = {
            id: 'secret1',
            entityId: 'secrets',
            order: 0,
            values: { secretNote: 'Top secret' }
        };
        const source = document.components[instance.componentId];
        source.interactions = {
            activate: {
                type: 'recordField',
                change: 'reset',
                entityId: 'customers',
                fieldId: 'name'
            }
        };
        delete instance.interactions;
        document.shapes.suppressed = {
            ...instance,
            id: 'suppressed',
            name: 'Suppressed control',
            dataList: undefined,
            interactions: { activate: null }
        };
        document.shapesIds.push('suppressed');
        document.dataRules.checkName = {
            id: 'checkName',
            entityId: 'customers',
            order: 0,
            message: 'Enter a name',
            check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'name' } },
            fieldId: 'name'
        };

        const context = dataDocumentContext(document, 'name');

        expect(context.selectedField).toEqual({
            entityId: 'customers',
            fieldId: 'name',
            name: 'Name',
            type: 'text',
            uses: [
                {
                    kind: 'read',
                    instanceId: instance.id,
                    instanceName: 'Name field',
                    screenId: 'home',
                    screenName: document.frames.home.name,
                    propertyId: 'label',
                    fieldPath: ['name']
                },
                {
                    kind: 'write',
                    instanceId: instance.id,
                    instanceName: 'Name field',
                    screenId: 'home',
                    screenName: document.frames.home.name,
                    entityId: 'customers',
                    fieldId: 'name',
                    change: 'reset',
                    inherited: true
                },
                {
                    kind: 'rule',
                    ruleId: 'checkName',
                    entityId: 'customers',
                    messageOnly: false
                }
            ]
        });
        expect(Object.keys(context.data)).toEqual(['customers']);
        expect(JSON.stringify(context)).not.toMatch(
            /Private Audit Log|Top secret|Suppressed control/
        );
    });

    it('rejects oversized Data context and asks for a smaller selection', () => {
        const { document } = dataListFixture();
        document.dataEntities.huge = { id: 'huge', name: 'Huge' };
        document.dataFields.hugeText = {
            ...document.dataFields.name,
            id: 'hugeText',
            entityId: 'huge',
            name: 'x'.repeat(MAX_CONTEXT_BYTES)
        };

        expect(() => dataDocumentContext(document)).toThrow(/select a field/i);
        // Selecting a smaller field from another entity still fits within the budget.
        const scoped = dataDocumentContext(document, 'name');
        expect(Object.keys(scoped.data)).toEqual(['customers']);
    });

    it('names the page of a control on a separate design', () => {
        const { document, instance } = dataListFixture();
        document.frames.narrow = {
            ...document.frames.home,
            id: 'narrow',
            name: 'Narrow',
            kind: 'frame',
            screenLayout: true,
            parentFrameId: 'home'
        };
        instance.parentFrameId = 'narrow';

        expect(dataDocumentContext(document, 'name').selectedField?.uses[0]).toMatchObject({
            screenId: 'home',
            screenName: document.frames.home.name
        });
    });

    it('shares the entities a selected field’s records refer to', () => {
        const { document } = dataListFixture();
        document.dataEntities.companies = { id: 'companies', name: 'Companies' };
        document.dataFields.company = {
            ...document.dataFields.name,
            id: 'company',
            name: 'Company',
            type: 'reference',
            targetEntityId: 'companies'
        };
        document.dataRecords.acme = { id: 'acme', entityId: 'companies', order: 0, values: {} };

        const { data } = dataDocumentContext(document, 'name');

        expect(Object.keys(data.companies.records)).toEqual(['acme']);
    });

    it('offers an instance with no list the entities it can show, without their records', () => {
        const { document, instance } = dataListFixture();
        delete instance.dataList;
        document.selectedShapesIds = [instance.id];

        expect(documentContext(document).data.customers).toMatchObject({
            name: 'Customers',
            fields: { name: { name: 'Name' } },
            outline: true,
            recordCount: 2,
            records: {}
        });
    });

    it('describes controls only for a selection, since the whole document has them in flow', () => {
        const { document, instance } = dataListFixture();
        document.selectedShapesIds = [];
        expect(
            documentContext({ ...document, groupsIds: [], componentsIds: [] }).graph.controls
        ).toEqual({});

        document.selectedFrameId = 'home';
        expect(Object.keys(documentContext(document).graph.controls)).toContain(instance.id);
    });

    it('keeps unrelated sample names and rules out of a selected page', () => {
        const { document } = dataListFixture();
        document.selectedShapesIds = [];
        document.selectedFrameId = 'details';
        document.dataRules.required = {
            id: 'required',
            entityId: 'customers',
            order: 0,
            message: 'Enter a name',
            check: { kind: 'isSet', operand: { kind: 'field', fieldId: 'name' } }
        };
        const { data } = documentContext(document);
        expect(data.customers.records).toEqual({});
        expect(data.customers.rules).toBeUndefined();
        expect(data.customers.fields.name.name).toBe('Name');
        document.selectedFrameId = 'home';
        expect(documentContext(document).data.customers.records.ada).toBe('Ada');
    });

    it('checks action targets against the owning page and component family', () => {
        const { document, instance } = dataListFixture();
        document.selectedShapesIds = [instance.id];
        const problem = () => documentContext(document).graph.controls[instance.id].action?.problem;
        instance.interactions = { activate: { type: 'toggleVisibility', instanceId: 'next' } };
        expect(problem()).toBeUndefined();
        document.shapes.next.parentFrameId = 'details';
        expect(problem()).toMatch(/on its page/i);
        document.shapes.next.parentFrameId = 'home';
        instance.interactions = {
            activate: { type: 'changeVariant', instanceId: 'next', variantId: 'input' }
        };
        expect(problem()).toMatch(/variant/i);
        instance.interactions = { activate: { type: 'navigate', screenId: 'details' } };
        expect(problem()).toBeUndefined();
        document.frames.details.visible = false;
        expect(problem()).toMatch(/page/i);
    });

    it('says why an action whose target still exists cannot run', () => {
        const { document, instance } = dataListFixture();
        document.selectedShapesIds = [instance.id];
        instance.interactions = {
            activate: {
                type: 'recordField',
                change: 'toggle',
                entityId: 'customers',
                fieldId: 'name'
            }
        };

        expect(documentContext(document).graph.controls[instance.id].action?.problem).toContain(
            'Only a yes/no field can be switched'
        );
    });

    it('describes the instances inside a selected component and the entities they use', () => {
        const { document, instance } = dataListFixture();
        instance.interactions = {
            activate: {
                type: 'recordField',
                change: 'reset',
                entityId: 'customers',
                fieldId: 'name'
            }
        };
        document.components.card = createComponent({
            id: 'card',
            name: 'Card',
            shapesIds: [instance.id]
        });
        delete instance.parentFrameId;
        document.shapes.card = {
            ...structuredClone(instance),
            id: 'card',
            componentId: 'card',
            overrides: {},
            parentFrameId: 'home',
            dataList: { entityId: 'customers', fields: {}, gap: 8 },
            interactions: { activate: null }
        };
        document.shapesIds.push('card');
        document.selectedShapesIds = ['card'];

        const context = documentContext(document);

        expect(context.graph.controls[instance.id].action).toEqual({
            ...instance.interactions.activate,
            inherited: false
        });
        expect(context.data.customers.recordCount).toBe(2);
    });
});
