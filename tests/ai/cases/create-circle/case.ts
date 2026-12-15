import { defineCase } from '../../expected';
export default defineCase({
    fixture: {},
    prompt: 'Add a circle named Card centered at (80,60), radius 25, filled #ff6600.',
    reference: [
        [
            {
                op: 'addShape',
                key: 'card',
                shape: {
                    name: 'Card',
                    type: 'ellipse',
                    position: { x: 55, y: 35 },
                    size: { width: 50, height: 50 },
                    fill: '#ff6600'
                }
            }
        ]
    ],
    expected: {
        counts: { shapes: 1, variables: 0, groups: 0 },
        shapes: {
            Card: {
                type: 'ellipse',
                position: { x: 55, y: 35 },
                size: { width: 50, height: 50 },
                fill: '#ff6600'
            }
        }
    }
});
