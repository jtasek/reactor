import { readClipboard, writeClipboard } from 'src/app/clipboard';
import { createShape } from 'src/app/factories';
import { SHAPE_PROPERTIES, applyProperty } from 'src/app/properties';
import { readEntity } from 'src/app/services/documentStorage';
import type { Shape, Text } from 'src/app/types';
import { shapeGeometryKey } from 'src/app/utils';

const text = (fill?: string) => {
    const shape = createShape({
        type: 'text',
        name: 'text-1',
        position: { x: 0, y: 20 },
        value: 'Hello',
        order: 'a0'
    }) as Text;

    return fill === undefined ? shape : { ...shape, fill };
};
const line = createShape({
    type: 'line',
    name: 'line-1',
    start: { x: 0, y: 0 },
    end: { x: 10, y: 10 },
    order: 'a0'
});

const fillProperty = SHAPE_PROPERTIES.find((property) => property.key === 'fill')!;

const saved = (shape: Shape) =>
    JSON.parse(JSON.stringify({ ...shape, selected: undefined, active: undefined }));

describe('text fill color', () => {
    it('is edited through the unified fill property, leaving lines unfillable', () => {
        const shape = text();

        expect(fillProperty).toMatchObject({ group: 'Appearance', kind: 'color' });
        expect(fillProperty.read(shape, {} as never)).toBe('');
        expect(fillProperty.read(line, {} as never)).toBeUndefined();

        applyProperty(fillProperty, shape, '#aa0000');
        expect(shape.fill).toBe('#aa0000');

        applyProperty(fillProperty, shape, 'blue');
        expect(shape.fill).toBe('#aa0000');

        applyProperty(fillProperty, shape, '');
        expect(shape).not.toHaveProperty('fill');
    });

    it('is saved and read back, and an invalid one makes the text invalid', () => {
        expect(readEntity('shapes', saved(text('#123456')))).toMatchObject({
            fill: '#123456'
        });
        expect(readEntity('shapes', saved(text()))).not.toHaveProperty('fill');
        expect(() => readEntity('shapes', saved(text('url(#x)')))).toThrow();
    });

    it('leaves the text unmeasured, as it does not change its size', () => {
        expect(shapeGeometryKey(text('#aa0000'))).toBe(shapeGeometryKey(text()));
    });

    it('is copied and pasted with the text', () => {
        const [copied] = readClipboard(writeClipboard([text('#00ff00')])).shapes;

        expect(copied).toMatchObject({ fill: '#00ff00' });
    });
});
