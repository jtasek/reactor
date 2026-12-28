import { describe, expect, it } from 'vitest';
import { neededChanges, toggleChange } from 'src/ai/proposalChoice';
import type { ProposedOperation } from 'src/ai/operations';

const operations = [
    { op: 'addVariable', key: 'brand', name: 'color/brand', type: 'color', value: '#0f766e' },
    {
        op: 'addShape',
        key: 'box',
        shape: {
            type: 'rectangle',
            position: { x: 0, y: 0 },
            size: { width: 10, height: 10 },
            bindings: { fill: 'brand' }
        }
    },
    { op: 'updateShape', shape: 'title', changes: { value: 'Uses ${color/brand}' } },
    { op: 'deleteShapes', shapes: ['old'] }
] as ProposedOperation[];

describe('choosing which changes of a proposal to accept', () => {
    const needed = neededChanges(operations);

    it('links a change to the additions it uses', () => {
        expect(needed.map((others) => [...others])).toEqual([[], [0], [0], []]);
    });

    it('leaves out what needs a change that is left out, and brings back what a change needs', () => {
        const left = toggleChange(new Set(), needed, 0);

        expect([...left]).toEqual([0, 1, 2]);
        expect([...toggleChange(left, needed, 1)]).toEqual([2]);
        expect([...toggleChange(new Set(), needed, 3)]).toEqual([3]);
    });
});
