import { shapesUsingVariable } from 'src/app/editorVariables';
import { createComponent, createDocument, createShape } from 'src/app/factories';
import { inListOrder } from 'src/ui/components/Variables/ItemList';

const at = { position: { x: 0, y: 0 }, size: { width: 10, height: 10 } };

it('finds what a variable shows in, also through other variables and components', () => {
    const box = (name: string, variableId?: string) => ({
        ...createShape({ type: 'rectangle', name, order: name, ...at }),
        id: name,
        ...(variableId ? { bindings: { fill: variableId } } : {})
    });
    const instance = {
        ...createShape({
            type: 'instance',
            name: 'button',
            order: 'z',
            componentId: 'source',
            position: at.position,
            overrides: {}
        }),
        id: 'instance'
    };
    const document = createDocument({
        id: 'uses',
        shapes: {
            direct: box('direct', 'brand'),
            through: box('through', 'accent'),
            other: box('other'),
            inside: box('inside', 'brand'),
            instance
        },
        components: {
            source: createComponent({ id: 'source', sourceOnly: true, shapesIds: ['inside'] })
        },
        variables: {
            brand: { id: 'brand', name: 'brand', type: 'color', values: { default: '#112233' } },
            accent: {
                id: 'accent',
                name: 'accent',
                type: 'color',
                alias: 'brand',
                values: { default: '#112233' }
            }
        }
    });

    expect(shapesUsingVariable(document, 'brand').sort()).toEqual([
        'direct',
        'instance',
        'through'
    ]);
    expect(shapesUsingVariable(document, 'accent')).toEqual(['through']);
});

it('lists ungrouped names first, and numbers in counting order', () => {
    const names = ['space/12', 'space/2', 'color/ink', 'zoom', 'space/102'];

    expect(inListOrder(names.map((name) => ({ name }))).map(({ name }) => name)).toEqual([
        'zoom',
        'color/ink',
        'space/2',
        'space/12',
        'space/102'
    ]);
});
