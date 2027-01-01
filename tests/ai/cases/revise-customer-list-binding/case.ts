import { fieldUses } from 'src/app/applicationGraph';
import type { AiCase, Fixture } from '../../harness';

export const starterFixture = {
    frames: {
        listPage: {
            kind: 'screen',
            name: 'Customers',
            position: { x: 0, y: 0 },
            size: { width: 390, height: 844 },
            fill: '#ffffff',
            start: true
        },
        detailPage: {
            kind: 'screen',
            name: 'Customer detail',
            position: { x: 460, y: 0 },
            size: { width: 390, height: 844 },
            fill: '#ffffff'
        }
    },
    shapes: {
        title: { type: 'text', position: { x: 0, y: 0 }, value: 'Name', fontSize: 16 },
        subtitle: { type: 'text', position: { x: 0, y: 24 }, value: 'Company', fontSize: 12 },
        row: {
            type: 'instance',
            name: 'Customer row',
            componentId: 'customerRow',
            parentFrameId: 'listPage',
            position: { x: 24, y: 96 },
            overrides: {}
        }
    },
    components: {
        customerRow: {
            name: 'Customer row',
            shapesIds: ['title', 'subtitle'],
            sourceOnly: true,
            props: [
                { id: 'title', label: 'Title', shapeId: 'title', key: 'text' },
                { id: 'subtitle', label: 'Subtitle', shapeId: 'subtitle', key: 'text' }
            ]
        }
    }
} satisfies Fixture;

const testCase: AiCase = {
    fixture: {
        ...starterFixture,
        shapes: {
            ...starterFixture.shapes,
            row: {
                ...starterFixture.shapes.row,
                position: { x: 64, y: 140 },
                dataList: {
                    entityId: 'customers',
                    fields: { title: 'name' },
                    gap: 12
                },
                interactions: {
                    activate: { type: 'navigate', screenId: 'detailPage' }
                }
            }
        },
        data: {
            entities: {
                customers: { name: 'Customers', labelFieldId: 'name' }
            },
            fields: {
                name: {
                    entityId: 'customers',
                    name: 'Name',
                    type: 'text',
                    required: true,
                    order: 0
                },
                company: {
                    entityId: 'customers',
                    name: 'Company',
                    type: 'text',
                    required: false,
                    order: 1
                }
            },
            records: {
                ada: {
                    entityId: 'customers',
                    order: 0,
                    values: { name: 'Ada Lovelace', company: 'Analytical Engine' }
                },
                grace: {
                    entityId: 'customers',
                    order: 1,
                    values: { name: 'Grace Hopper', company: 'Compiler Lab' }
                }
            }
        }
    },
    selection: ['row'],
    prompt: 'Show the customer Company on the second line of the selected Customer row.',
    reference: [
        [
            {
                op: 'updateShape',
                shape: 'row',
                changes: {
                    dataList: {
                        entityId: 'customers',
                        fields: { title: 'name', subtitle: 'company' },
                        gap: 12,
                        mode: 'list'
                    }
                }
            }
        ]
    ],
    check(document) {
        try {
            const row = document.shapes.row;
            if (row?.type !== 'instance') {
                return ['Expected Customer row to remain a component instance.'];
            }
            expect(document.shapesIds).toEqual(['title', 'subtitle', 'row']);
            expect(row.id).toBe('row');
            expect(row.componentId).toBe('customerRow');
            expect(row.parentFrameId).toBe('listPage');
            expect(document.frames.detailPage?.kind).toBe('screen');
            expect(Object.keys(document.dataEntities)).toEqual(['customers']);
            expect(Object.keys(document.dataRecords).sort()).toEqual(['ada', 'grace']);
            expect(row.position).toEqual({ x: 64, y: 140 });
            expect(row.interactions?.activate).toEqual({
                type: 'navigate',
                screenId: 'detailPage'
            });
            expect(row.dataList).toEqual({
                entityId: 'customers',
                fields: { title: 'name', subtitle: 'company' },
                gap: 12
            });
            const uses = fieldUses(document);
            expect(uses.get('name')).toContainEqual({
                kind: 'read',
                instanceId: 'row',
                propertyId: 'title',
                fieldPath: ['name']
            });
            expect(uses.get('company')).toContainEqual({
                kind: 'read',
                instanceId: 'row',
                propertyId: 'subtitle',
                fieldPath: ['company']
            });

            return [];
        } catch (error) {
            return [error instanceof Error ? error.message : String(error)];
        }
    }
};

export default testCase;
