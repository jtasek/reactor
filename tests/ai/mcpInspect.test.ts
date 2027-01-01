import { Chat } from 'src/ai/chat';
import { inspectAppSnapshot } from 'src/ai/mcpInspect';
import type { ProposedOperation } from 'src/ai/operations';
import { snapshot } from 'src/store';
import { dataListFixture } from '../support/dataList';
import { createTestStore } from '../support/store';

function fixture() {
    const { document } = dataListFixture();
    const { store } = createTestStore();
    store.actions.addDocument(snapshot(document));
    store.actions.openDocument(document.id);

    return { state: store.state, document: store.state.currentDocument };
}

it('never widens an empty selection to a whole-document inspection', () => {
    const { state, document } = fixture();
    expect(() => inspectAppSnapshot(state, document.id, { scope: 'selection' })).toThrow(/select/i);
});

it('omits sample values before measuring the metadata budget', () => {
    const { state, document } = fixture();
    document.dataRecords.ada.values.name = 'A'.repeat(33000);
    for (const scope of ['data', 'overview'] as const) {
        const { context } = inspectAppSnapshot(state, document.id, { scope });
        expect(context).toMatchObject({ data: { customers: { recordCount: 2 } } });
        expect(context).not.toHaveProperty('data.customers.records');
    }
});

it('does not interpolate sample labels into flow descriptions of reference writes', () => {
    const { state, document } = fixture();
    document.dataFields.contact = {
        id: 'contact',
        entityId: 'customers',
        name: 'Contact',
        type: 'reference',
        targetEntityId: 'customers',
        required: false,
        order: 1
    };
    const next = document.shapes.next;
    if (next.type !== 'instance') throw new Error('Invalid fixture');
    next.interactions = {
        activate: {
            type: 'recordField',
            entityId: 'customers',
            fieldId: 'contact',
            change: 'set',
            value: 'ada'
        }
    };
    for (const scope of ['flow', 'overview'] as const) {
        const { context } = inspectAppSnapshot(state, document.id, { scope });
        const serialized = JSON.stringify(context);
        expect(serialized).toContain('sets Contact');
        expect(serialized).not.toContain('Ada');
    }
    expect(document.dataRecords.ada.values.name).toBe('Ada');
});

it('supersedes a stale MCP proposal on a fresh revision, blocks fresh overlaps, and prevents duplicate apply', () => {
    const chat = new Chat('doc-1');
    const ops: ProposedOperation[] = [
        { op: 'updateShape', shape: 's1', changes: { name: 'Renamed' } }
    ];

    expect(
        chat.receiveProposal({
            proposalId: 'p1',
            prompt: 'First',
            operations: ops,
            revision: 'rev-1',
            model: 'Codex'
        })
    ).toEqual({ ok: true });

    // Same revision while pending is refused, and identical proposalId is deduplicated.
    expect(
        chat.receiveProposal({
            proposalId: 'p1',
            prompt: 'First',
            operations: ops,
            revision: 'rev-1',
            model: 'Codex'
        })
    ).toEqual({ ok: true });
    expect(
        chat.receiveProposal({
            proposalId: 'p2',
            prompt: 'Overlap',
            operations: ops,
            revision: 'rev-1',
            model: 'Codex'
        })
    ).toMatchObject({ ok: false });

    // Once rev-1 is stale, a fresh rev-2 proposal supersedes p1 cleanly.
    expect(chat.proposalStatus('p1', 'rev-2')).toMatchObject({ status: 'stale' });
    expect(
        chat.receiveProposal({
            proposalId: 'p3',
            prompt: 'Fresh',
            operations: ops,
            revision: 'rev-2',
            model: 'Codex'
        })
    ).toEqual({ ok: true });
    expect(chat.proposalStatus('p1', 'rev-2')).toMatchObject({ status: 'stale' });
    expect(chat.proposalStatus('p3', 'rev-2')).toEqual({ proposalId: 'p3', status: 'pending' });

    // Accepting applies once; a second accept is a no-op and never applies twice.
    let calls = 0;
    const apply = () => {
        calls++;

        return { applied: true as const, ids: { item: 'real-1' } };
    };
    expect(chat.accept(apply)).toBe(true);
    expect(chat.accept(apply)).toBe(false);
    expect(calls).toBe(1);
    expect(new Chat('another-doc').proposalStatus('p3', 'rev-3').status).toBe('dismissed');
    // Applied is remembered after New chat, and in the next chat once this one closes.
    chat.clear();
    for (const open of [chat, new Chat('doc-1')]) {
        expect(open.proposalStatus('p3', 'rev-3')).toEqual({
            proposalId: 'p3',
            status: 'applied',
            ids: { item: 'real-1' }
        });
    }
});

it('takes back a proposal its assistant never heard of, and keeps its summary out of the prompt', () => {
    const chat = new Chat('doc-2');
    const receive = (proposalId: string) =>
        chat.receiveProposal({
            proposalId,
            prompt: 'Rename it',
            operations: [{ op: 'updateShape', shape: 's1', changes: { name: 'Renamed' } }],
            revision: 'rev-1',
            model: 'Codex'
        });

    receive('q1');
    chat.withdrawProposal('q1');
    expect(chat.proposalStatus('q1', 'rev-1')).toEqual({ proposalId: 'q1', status: 'dismissed' });

    expect(receive('q2')).toEqual({ ok: true });
    chat.discard();
    expect(chat.proposalStatus('q2', 'rev-1')).toEqual({ proposalId: 'q2', status: 'dismissed' });
    expect(chat.getSnapshot().draft).toBe('');
});
