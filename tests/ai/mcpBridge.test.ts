// @vitest-environment jsdom
import { McpBridge } from 'src/ai/mcpBridge';
import { chatFor } from 'src/ai/chat';
import { documentRevision } from 'src/app/documentRevision';
import { createTestStore } from '../support/store';

const json = (status: number, body: object) => Response.json(body, { status });

/** A bridge paired to the open document, whose server answers each poll from `polls`, then waits. */
async function paired({ polls, answer = 204 }: { polls: Response[]; answer?: number }) {
    const { store } = createTestStore();
    const documentId = store.state.currentDocumentId;
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    const showChat = vi.fn();
    let sessionNumber = 0;

    store.state.account = {
        kind: 'signedIn',
        id: 'ada',
        name: 'Ada',
        email: 'ada@example.com'
    };
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init: RequestInit) => {
            calls.push({
                method: init.method!,
                url,
                body: init.body ? JSON.parse(init.body as string) : undefined
            });
            if (url.endsWith('/poll')) {
                return polls.shift() ?? new Promise<Response>(() => {});
            }
            if (url.includes('/responses/')) {
                return new Response(null, { status: answer });
            }

            return init.method === 'DELETE'
                ? new Response(null, { status: 204 })
                : json(201, {
                      session: { id: `s${++sessionNumber}`, clientName: 'Codex' },
                      token: 'token',
                      endpoint: '/api/mcp'
                  });
        })
    );

    const bridge = new McpBridge(documentId);
    const connect = () =>
        bridge.connect('Codex', {
            getState: () => store.state,
            checkOperations: store.actions.checkOperations,
            showChat
        });

    return { store, documentId, bridge, connect, calls, showChat, polls };
}

const propose = (revision: string) =>
    json(200, {
        request: {
            id: 'proposal',
            tool: 'propose_changes',
            input: {
                revision,
                operations: [
                    { op: 'addVariable', key: 'v', name: 'Accent', type: 'number', value: 4 }
                ]
            }
        }
    });

afterEach(() => vi.unstubAllGlobals());

it('opens the chat on a proposal, and takes it back when the assistant stopped waiting', async () => {
    const kept = await paired({ polls: [] });
    kept.polls.push(propose(documentRevision(kept.store.state, kept.documentId)));
    await kept.connect();
    await vi.waitFor(() => expect(kept.calls.at(-1)?.url).toMatch(/\/poll$/));
    await vi.waitFor(() => expect(kept.showChat).toHaveBeenCalledOnce());
    expect(chatFor(kept.documentId).getSnapshot().turns.at(-1)?.status).toBe('proposed');
    kept.bridge.disconnect();
    expect(chatFor(kept.documentId).getSnapshot().turns.at(-1)?.status).toBe('cancelled');

    const lost = await paired({ polls: [], answer: 404 });
    lost.polls.push(propose(documentRevision(lost.store.state, lost.documentId)));
    chatFor(lost.documentId).clear();
    await lost.connect();
    await vi.waitFor(() =>
        expect(chatFor(lost.documentId).getSnapshot().turns.at(-1)?.status).toBe('cancelled')
    );
    lost.bridge.disconnect();
});

it('revokes a late pairing without replacing the connection opened after Cancel', async () => {
    const { connect, bridge, calls } = await paired({ polls: [] });
    const first = connect();
    bridge.disconnect();
    await connect();
    expect(await first).toBe(false);
    expect(calls.filter(({ method }) => method === 'DELETE').map(({ url }) => url)).toEqual([
        '/api/mcp/sessions/s1'
    ]);
    expect(calls.filter(({ url }) => url.endsWith('/poll')).map(({ url }) => url)).toEqual([
        '/api/mcp/sessions/s2/poll'
    ]);
    expect(bridge.getSnapshot().session?.id).toBe('s2');
    bridge.disconnect();
});

it('forgets applied IDs when pairing again with a different assistant', async () => {
    const { store, documentId, connect, bridge, polls, calls, showChat } = await paired({
        polls: []
    });
    const chat = chatFor(documentId);
    chat.clear();
    const revision = documentRevision(store.state, documentId);
    polls.push(propose(revision));
    await connect();
    await vi.waitFor(() => expect(showChat).toHaveBeenCalledOnce());
    expect(chat.accept(() => ({ applied: true, ids: { v: 'real-id' } }))).toBe(true);
    chat.clear();
    expect(chat.proposalStatus('proposal', revision).status).toBe('applied');
    bridge.disconnect();
    expect(chat.proposalStatus('proposal', revision).status).toBe('dismissed');
    polls.push(
        json(200, {
            request: { id: 'query', tool: 'proposal_status', input: { proposalId: 'proposal' } }
        })
    );
    await connect();
    await vi.waitFor(() =>
        expect(calls.find(({ url }) => url.endsWith('/responses/query'))?.body).toMatchObject({
            status: 'dismissed'
        })
    );
    bridge.disconnect();
});

it('refuses proposals for a locked document', async () => {
    const { store, documentId, connect, bridge, calls, polls, showChat } = await paired({
        polls: []
    });
    store.state.documents[documentId].locked = true;
    polls.push(propose(documentRevision(store.state, documentId)));
    await connect();
    await vi.waitFor(() =>
        expect(calls.find(({ url }) => url.includes('/responses/'))?.body).toEqual({
            status: 'invalid',
            diagnostics: [{ problem: 'The document is locked in Reactor.' }]
        })
    );
    expect(showChat).not.toHaveBeenCalled();
    bridge.disconnect();
});

it('ends the server session when AI is turned off, and answers nothing after the person left', async () => {
    const off = await paired({ polls: [json(403, { code: 'AI_OFF' })] });
    await off.connect();
    await vi.waitFor(() => expect(off.bridge.getSnapshot().status).toBe('disconnected'));
    expect(off.bridge.getSnapshot().error).toBe('AI is turned off for this workspace.');
    expect(off.calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/mcp/sessions/s1' });

    let release!: (response: Response) => void;
    const left = await paired({
        polls: [new Promise<Response>((resolve) => (release = resolve)) as unknown as Response]
    });
    await left.connect();
    left.store.state.account = { kind: 'signedOut' } as typeof left.store.state.account;
    release(json(200, { request: { id: 'r', tool: 'inspect_app', input: { scope: 'overview' } } }));
    await vi.waitFor(() => expect(left.bridge.getSnapshot().status).toBe('disconnected'));
    expect(left.calls.some(({ url }) => url.includes('/responses/'))).toBe(false);
});

it('ends pairing when another signed-in account takes over the same document', async () => {
    const { store, bridge, connect, calls } = await paired({ polls: [] });
    const pairing = connect();
    store.state.account = {
        kind: 'signedIn',
        id: 'grace',
        name: 'Grace',
        email: 'grace@example.com'
    };
    expect(await pairing).toBe(false);
    expect(bridge.getSnapshot().status).toBe('disconnected');
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/mcp/sessions/s1' });
});

it('stays paired when the person cancels leaving, and ends when the page goes', async () => {
    const { bridge, connect } = await paired({ polls: [] });
    const sendBeacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
    await connect();

    window.dispatchEvent(new Event('beforeunload'));
    expect(bridge.getSnapshot().status).toBe('connected');
    expect(sendBeacon).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    expect(bridge.getSnapshot().status).toBe('disconnected');
    expect(sendBeacon).toHaveBeenCalledExactlyOnceWith('/api/mcp/sessions/s1/close');
});
