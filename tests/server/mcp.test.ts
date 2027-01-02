import type { ProposedOperation } from 'src/ai/operations';
import { inspectAppSnapshot } from 'src/ai/mcpInspect';
import { documentRevision } from 'src/app/documentRevision';
import {
    MCP_EDITOR_OPERATIONS,
    type McpInspectResult,
    type McpSessionSummary,
    type McpTabRequest
} from 'src/shared/mcp';
import { snapshot as json } from 'src/store';
import { dataListFixture } from '../support/dataList';
import { createTestStore } from '../support/store';
import { ORIGIN, serve, type DocumentSummary } from './support';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function mcpCall(
    address: string,
    token: string,
    body: object,
    extraHeaders: Record<string, string> = {}
) {
    return fetch(`${address}/api/mcp`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
            ...extraHeaders
        },
        body: JSON.stringify(body)
    });
}

describe('Streamable HTTP MCP server (G3 read-only)', () => {
    it('pairs a signed-in tab, serves inspect_app with G2 revision and metadata only, and enforces origin/auth', async () => {
        const server = await serve();
        const alice = await server.user('alice@example.com');
        const bob = await server.user('bob@example.com');

        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Customer directory' }
            })
        );

        // Bob cannot pair to Alice's document.
        const bobPair = await server.call('POST', '/mcp/sessions', {
            cookie: bob.cookie,
            body: { documentId: doc.id, clientName: 'Bob Assistant' }
        });
        expect(bobPair.status).toBe(404);

        // Alice pairs her open editor tab to the chosen document.
        const paired = await server.json<{
            session: McpSessionSummary;
            token: string;
            endpoint: string;
        }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id, clientName: 'Claude Desktop' }
            })
        );
        expect(paired.endpoint).toBe('/api/mcp');
        expect(paired.token).toBeTruthy();
        expect(paired.session).toMatchObject({
            documentId: doc.id,
            clientName: 'Claude Desktop',
            connected: true
        });
        expect(paired.session).not.toHaveProperty('token');

        // Listing sessions shows the connected client to Alice, never to Bob, and never leaks the token.
        const aliceSessions = await server.json<McpSessionSummary[]>(
            server.call('GET', `/mcp/sessions?documentId=${doc.id}`, { cookie: alice.cookie })
        );
        expect(aliceSessions).toHaveLength(1);
        expect(JSON.stringify(aliceSessions)).not.toContain(paired.token);
        const bobSessions = await server.json<McpSessionSummary[]>(
            server.call('GET', '/mcp/sessions', { cookie: bob.cookie })
        );
        expect(bobSessions).toEqual([]);

        // Unauthenticated and untrusted cross-origin browser requests are refused.
        const unauth = await fetch(`${server.address}/api/mcp`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
        });
        expect(unauth.status).toBe(401);

        const crossOrigin = await mcpCall(
            server.address,
            paired.token,
            { jsonrpc: '2.0', id: 1, method: 'ping' },
            { origin: 'https://evil.example' }
        );
        expect(crossOrigin.status).toBe(403);

        // Initialize and list tools over Streamable HTTP without browser cookies or Origin.
        const init = (await (
            await mcpCall(server.address, paired.token, {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-06-18',
                    capabilities: {},
                    clientInfo: { name: 'test', version: '1' }
                }
            })
        ).json()) as {
            result: {
                protocolVersion: string;
                serverInfo: { name: string };
                capabilities: { tools: object };
            };
        };
        expect(init.result.serverInfo.name).toBe('reactor');
        expect(init.result.protocolVersion).toBe('2025-06-18');

        // A client on a later revision falls back to `initialize` on this 400.
        const later = await mcpCall(
            server.address,
            paired.token,
            { jsonrpc: '2.0', id: 1, method: 'server/discover' },
            { 'mcp-protocol-version': '2026-07-28' }
        );
        expect(later.status).toBe(400);

        const initialized = await mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            method: 'notifications/initialized'
        });
        expect(initialized.status).toBe(202);
        const cancelled = await mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            method: 'notifications/cancelled',
            params: { requestId: 1 }
        });
        expect(cancelled.status).toBe(202);
        expect(await cancelled.text()).toBe('');

        const listed = (await (
            await mcpCall(server.address, paired.token, {
                jsonrpc: '2.0',
                id: 2,
                method: 'tools/list'
            })
        ).json()) as {
            result: {
                tools: Array<{
                    name: string;
                    inputSchema: {
                        properties: {
                            operations?: {
                                items: { anyOf: Array<{ properties: { op: { const: string } } }> };
                            };
                        };
                    };
                }>;
            };
        };
        expect(listed.result.tools.map(({ name }) => name)).toEqual([
            'inspect_app',
            'propose_changes',
            'proposal_status'
        ]);
        // The assistant sees the shape of every operation it may propose.
        expect(
            listed.result.tools[1].inputSchema.properties
                .operations!.items.anyOf.map(({ properties }) => properties.op.const)
                .sort()
        ).toEqual([...MCP_EDITOR_OPERATIONS].sort());

        // Build a real live editor document with sample records (Ada, Grace) to verify metadata-only output.
        const { document: seed } = dataListFixture();
        const { store } = createTestStore();
        store.actions.addDocument({ ...json(seed), id: doc.id });
        store.actions.openDocument(doc.id);
        const expectedRevision = documentRevision(store.state, doc.id);

        const callPromise = mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'inspect_app', arguments: { scope: 'overview' } }
        });

        // Bob cannot poll Alice's paired session.
        const bobPoll = await server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
            cookie: bob.cookie,
            body: {}
        });
        expect(bobPoll.status).toBe(404);

        // Alice's tab polls the queued inspect_app request and responds with the live snapshot
        // plus attempted forbidden keys (credentials & sample record values) to prove server sanitization.
        const polled = await server.json<{ request: McpTabRequest | null }>(
            server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
                cookie: alice.cookie,
                body: { waitMs: 1000 }
            })
        );
        expect(polled.request?.tool).toBe('inspect_app');
        if (polled.request?.tool === 'inspect_app') {
            expect(polled.request.input.scope).toBe('overview');
        }

        const snapshot = inspectAppSnapshot(store.state, doc.id, { scope: 'overview' });
        const reply = await server.call(
            'POST',
            `/mcp/sessions/${paired.session.id}/responses/${polled.request!.id}`,
            {
                cookie: alice.cookie,
                body: {
                    ...snapshot,
                    context: {
                        ...snapshot.context,
                        authorization: 'Bearer secret',
                        nested: [
                            {
                                api_key: 'private-key',
                                dataRecords: { a: { values: { name: 'Private' } } }
                            }
                        ],
                        cookie: 'session=abc',
                        records: { ada: 'Ada' }
                    }
                }
            }
        );
        expect(reply.status).toBe(204);

        const response = (await (await callPromise).json()) as {
            result: { structuredContent: McpInspectResult };
        };
        const content = response.result.structuredContent;
        const serialized = JSON.stringify(content);

        expect(content.documentId).toBe(doc.id);
        expect(content.revision).toBe(expectedRevision);
        expect(content.scope).toBe('overview');
        expect(content.permittedOperations).toEqual(
            MCP_EDITOR_OPERATIONS satisfies readonly (ProposedOperation['op'] | 'setAction')[]
        );
        expect(content.context).toHaveProperty('data');
        // No credentials, no sample record values (Ada/Grace), no forbidden keys.
        expect(serialized).not.toContain('private-key');
        expect(serialized).not.toContain('Private');
        expect(serialized).not.toContain('Bearer secret');
        expect(serialized).not.toContain('session=abc');
        expect(serialized).not.toContain('Ada');
        expect(serialized).not.toContain('Grace');
        expect(serialized).not.toContain('"records"');

        const failed = mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'inspect_app' }
        });
        const { request } = await server.json<{ request: McpTabRequest }>(
            server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
                cookie: alice.cookie,
                body: { waitMs: 1000 }
            })
        );
        await server.call('POST', `/mcp/sessions/${paired.session.id}/responses/${request.id}`, {
            cookie: alice.cookie,
            body: { error: 'Could not load private customer data' }
        });
        const failure = await (await failed).text();
        expect(failure).toContain('INSPECT_FAILED');
        expect(failure).not.toContain('private customer data');
    });

    it('rejects snapshots for an unrelated document and isolates cross-document access', async () => {
        const server = await serve();
        const alice = await server.user('alice@example.com');
        const docA = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Doc A' }
            })
        );
        const docB = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Doc B' }
            })
        );

        const paired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: docA.id }
            })
        );

        const callPromise = mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'inspect_app', arguments: {} }
        });

        const polled = await server.json<{ request: McpTabRequest | null }>(
            server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
                cookie: alice.cookie,
                body: { waitMs: 1000 }
            })
        );

        // Answering with Doc B's id is rejected by the server.
        const badReply = await server.call(
            'POST',
            `/mcp/sessions/${paired.session.id}/responses/${polled.request!.id}`,
            {
                cookie: alice.cookie,
                body: {
                    documentId: docB.id,
                    revision: 'rev-1-0',
                    scope: 'overview',
                    context: {}
                }
            }
        );
        expect(badReply.status).toBe(400);

        const rpc = (await (await callPromise).json()) as {
            result: { isError: boolean; structuredContent: { code: string } };
        };
        expect(rpc.result.structuredContent.code).toBe('INVALID_SNAPSHOT');
    });

    it('enforces workspace AI policy (AI_OFF) at pairing, during pending calls, and on every call', async () => {
        const server = await serve();
        const alice = await server.user('alice@example.com');
        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Policy Doc' }
            })
        );

        const paired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id }
            })
        );

        // Start a pending inspect_app call, then turn workspace AI off.
        const pendingCall = mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'inspect_app', arguments: {} }
        });

        // Wait until the request is queued on the server.
        const polled = await server.json<{ request: McpTabRequest | null }>(
            server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
                cookie: alice.cookie,
                body: { waitMs: 1000 }
            })
        );
        expect(polled.request).not.toBeNull();

        const disableAi = await server.call('PUT', `/workspaces/${alice.personal.id}/ai`, {
            cookie: alice.cookie,
            body: { enabled: false }
        });
        expect(disableAi.status).toBe(204);

        // Pending request is invalidated immediately with AI_OFF.
        const pendingResult = (await (await pendingCall).json()) as {
            result: { isError: boolean; structuredContent: { code: string } };
        };
        expect(pendingResult.result.structuredContent.code).toBe('AI_OFF');

        // Subsequent MCP calls and new pairings are refused with 403 AI_OFF.
        const nextCall = await mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list'
        });
        expect(nextCall.status).toBe(403);
        expect(await nextCall.json()).toEqual({ code: 'AI_OFF' });

        const pairWhileOff = await server.call('POST', '/mcp/sessions', {
            cookie: alice.cookie,
            body: { documentId: doc.id }
        });
        expect(pairWhileOff.status).toBe(403);
        expect(await pairWhileOff.json()).toEqual({ code: 'AI_OFF' });
    });

    it('enforces document permissions (viewer vs editor, downgrade, member removal, document deletion)', async () => {
        const server = await serve();
        const owner = await server.user('owner@example.com');
        const guest = await server.user('guest@example.com');

        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${owner.personal.id}/documents`, {
                cookie: owner.cookie,
                body: { name: 'Shared App' }
            })
        );

        // Invite guest as editor and accept.
        const invite = await server.json<{ token: string }>(
            server.call('POST', `/workspaces/${owner.personal.id}/invitations`, {
                cookie: owner.cookie,
                body: { email: 'guest@example.com', role: 'editor' }
            })
        );
        const accepted = await server.call('POST', '/invitations/accept', {
            cookie: guest.cookie,
            body: { token: invite.token }
        });
        expect(accepted.status).toBe(200);

        const guestPaired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: guest.cookie,
                body: { documentId: doc.id }
            })
        );

        // Helper to answer one inspect_app call as guest's tab.
        const inspectAsGuest = async () => {
            const callPromise = mcpCall(server.address, guestPaired.token, {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'inspect_app', arguments: {} }
            });
            const polled = await server.json<{ request: McpTabRequest | null }>(
                server.call('POST', `/mcp/sessions/${guestPaired.session.id}/poll`, {
                    cookie: guest.cookie,
                    body: { waitMs: 1000 }
                })
            );
            await server.call(
                'POST',
                `/mcp/sessions/${guestPaired.session.id}/responses/${polled.request!.id}`,
                {
                    cookie: guest.cookie,
                    body: {
                        documentId: doc.id,
                        revision: 'rev-1-0',
                        scope: 'overview',
                        context: { pages: [] }
                    }
                }
            );
            const rpc = (await (await callPromise).json()) as {
                result: { structuredContent: McpInspectResult };
            };

            return rpc.result.structuredContent;
        };

        // As editor, guest gets G2 editor operations.
        expect((await inspectAsGuest()).permittedOperations).toEqual([...MCP_EDITOR_OPERATIONS]);

        // Downgrade guest to viewer: permittedOperations drops to [].
        const members = await server.json<Array<{ id: string; email: string }>>(
            server.call('GET', `/workspaces/${owner.personal.id}/members`, { cookie: owner.cookie })
        );
        const guestMember = members.find(({ email }) => email === 'guest@example.com')!;
        const downgraded = await server.call(
            'PATCH',
            `/workspaces/${owner.personal.id}/members/${guestMember.id}`,
            { cookie: owner.cookie, body: { role: 'viewer' } }
        );
        expect(downgraded.status).toBe(204);
        expect((await inspectAsGuest()).permittedOperations).toEqual([]);

        // Remove guest from workspace: paired session is terminated immediately.
        const removed = await server.call(
            'DELETE',
            `/workspaces/${owner.personal.id}/members/${guestMember.id}`,
            { cookie: owner.cookie }
        );
        expect(removed.status).toBe(204);

        const afterRemoval = await mcpCall(server.address, guestPaired.token, {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list'
        });
        expect(afterRemoval.status).toBe(401);

        // Deleting a paired document also terminates its session immediately.
        const ownerPaired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: owner.cookie,
                body: { documentId: doc.id }
            })
        );
        const deleted = await server.call('DELETE', `/documents/${doc.id}`, {
            cookie: owner.cookie
        });
        expect(deleted.status).toBe(204);

        const afterDelete = await mcpCall(server.address, ownerPaired.token, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/list'
        });
        expect(afterDelete.status).toBe(401);
    });

    it('fails fast with TAB_DISCONNECTED on heartbeat lapse and invalidates pending calls on revocation or expiry', async () => {
        let current = new Date('2027-01-01T12:00:00Z');
        const server = await serve({
            now: () => current,
            mcp: {
                heartbeatTimeoutMs: 500,
                requestTimeoutMs: 500,
                tokenTtlMs: 5_000
            }
        });
        const alice = await server.user('alice@example.com');
        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Heartbeat Doc' }
            })
        );

        const paired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id }
            })
        );

        // Advance clock past heartbeatTimeoutMs without a tab poll -> fails fast with TAB_DISCONNECTED.
        current = new Date(current.getTime() + 600);
        const disconnected = (await (
            await mcpCall(server.address, paired.token, {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'inspect_app', arguments: {} }
            })
        ).json()) as { result: { structuredContent: { code: string } } };
        expect(disconnected.result.structuredContent.code).toBe('TAB_DISCONNECTED');

        // A fresh tab heartbeat restores connectivity.
        const heartbeat = await server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
            cookie: alice.cookie,
            body: {}
        });
        expect(heartbeat.status).toBe(200);

        // Revoking the session while a tool call is pending invalidates it immediately.
        const pendingCall = mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'inspect_app', arguments: {} }
        });
        await server.json<{ request: McpTabRequest | null }>(
            server.call('POST', `/mcp/sessions/${paired.session.id}/poll`, {
                cookie: alice.cookie,
                body: { waitMs: 1000 }
            })
        );

        const revoked = await server.call('DELETE', `/mcp/sessions/${paired.session.id}`, {
            cookie: alice.cookie
        });
        expect(revoked.status).toBe(204);

        const revokedResult = (await (await pendingCall).json()) as {
            result: { isError: boolean; structuredContent: { code: string } };
        };
        expect(revokedResult.result.structuredContent.code).toBe('TAB_DISCONNECTED');

        const afterRevoke = await mcpCall(server.address, paired.token, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/list'
        });
        expect(afterRevoke.status).toBe(401);

        // Short-lived bearer token expires after tokenTtlMs.
        const second = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id }
            })
        );
        current = new Date(current.getTime() + 6_000);
        const expired = await mcpCall(server.address, second.token, {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/list'
        });
        expect(expired.status).toBe(401);
        expect(await expired.json()).toEqual({ code: 'TOKEN_EXPIRED' });

        // Malformed JSON returns a JSON-RPC Parse error (-32700), and DELETE /api/mcp works even under AI_OFF.
        const third = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id }
            })
        );
        const badJson = await fetch(`${server.address}/api/mcp`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${third.token}`,
                'content-type': 'application/json'
            },
            body: '{not-json'
        });
        expect(badJson.status).toBe(400);
        expect(await badJson.json()).toMatchObject({
            jsonrpc: '2.0',
            error: { code: -32700 }
        });

        await server.call('PUT', `/workspaces/${alice.personal.id}/ai`, {
            cookie: alice.cookie,
            body: { enabled: false }
        });
        const closedUnderAiOff = await fetch(`${server.address}/api/mcp`, {
            method: 'DELETE',
            headers: { authorization: `Bearer ${third.token}` }
        });
        expect(closedUnderAiOff.status).toBe(204);
    });

    it('validates inspect requests before queueing and drops cancelled calls', async () => {
        const server = await serve({ mcp: { requestTimeoutMs: 1000 } });
        const alice = await server.user('alice@example.com');
        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Validation' }
            })
        );
        const { session, token } = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id }
            })
        );
        const call = (id: unknown, args: unknown) =>
            mcpCall(server.address, token, {
                jsonrpc: '2.0',
                id,
                method: 'tools/call',
                params: { name: 'inspect_app', arguments: args }
            });
        for (const id of [null, 1.5, false]) {
            expect((await call(id, {})).status).toBe(400);
        }
        for (const args of [null, [], 'selection', { documentId: 'other' }]) {
            expect(await (await call('invalid', args)).json()).toMatchObject({
                result: { isError: true, structuredContent: { code: 'INVALID_ARGUMENTS' } }
            });
        }

        const pending = call('cancel-me', { scope: 'flow' });
        const { request } = await server.json<{ request: McpTabRequest }>(
            server.call('POST', `/mcp/sessions/${session.id}/poll`, {
                cookie: alice.cookie,
                body: { waitMs: 1000 }
            })
        );
        expect(request.tool).toBe('inspect_app');
        if (request.tool === 'inspect_app') {
            expect(request.input.scope).toBe('flow');
        }
        const cancelled = await mcpCall(server.address, token, {
            jsonrpc: '2.0',
            method: 'notifications/cancelled',
            params: { requestId: 'cancel-me' }
        });
        expect(cancelled.status).toBe(202);
        const late = await server.call(
            'POST',
            `/mcp/sessions/${session.id}/responses/${request.id}`,
            {
                cookie: alice.cookie,
                body: { documentId: doc.id, scope: 'flow', revision: 'r1', context: {} }
            }
        );
        expect(late.status).toBe(404);
        expect((await pending).status).toBe(204);
    });

    it('drops a call whose client left and keeps a call for the next poll when the tab left', async () => {
        const server = await serve();
        const alice = await server.user('alice@example.com');
        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${alice.personal.id}/documents`, {
                cookie: alice.cookie,
                body: { name: 'Disconnects' }
            })
        );
        const { session, token } = await server.json<{
            session: McpSessionSummary;
            token: string;
        }>(
            server.call('POST', '/mcp/sessions', {
                cookie: alice.cookie,
                body: { documentId: doc.id }
            })
        );
        const inspect = (signal?: AbortSignal) =>
            fetch(`${server.address}/api/mcp`, {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({
                    jsonrpc: '2.0',
                    id: 1,
                    method: 'tools/call',
                    params: { name: 'inspect_app', arguments: {} }
                }),
                signal
            });
        const poll = (waitMs: number, signal?: AbortSignal) =>
            fetch(`${server.address}/api/mcp/sessions/${session.id}/poll`, {
                method: 'POST',
                headers: {
                    cookie: alice.cookie,
                    origin: ORIGIN,
                    'content-type': 'application/json'
                },
                body: JSON.stringify({ waitMs }),
                signal
            });
        const nextRequest = async (waitMs: number) =>
            ((await (await poll(waitMs)).json()) as { request: McpTabRequest | null }).request;

        const client = new AbortController();
        const abandoned = inspect(client.signal).catch(() => undefined);
        await pause(200);
        client.abort();
        await abandoned;
        await pause(100);
        expect(await nextRequest(0)).toBeNull();

        const tab = new AbortController();
        const lostPoll = poll(5_000, tab.signal).catch(() => undefined);
        await pause(200);
        tab.abort();
        await lostPoll;
        await pause(100);

        const waiting = inspect();
        const request = await nextRequest(1_000);
        expect(request).not.toBeNull();

        // A snapshot of another scope than the one asked for is refused.
        const wrongScope = await server.call(
            'POST',
            `/mcp/sessions/${session.id}/responses/${request!.id}`,
            {
                cookie: alice.cookie,
                body: { documentId: doc.id, revision: 'rev-1-0', scope: 'data', context: {} }
            }
        );
        expect(wrongScope.status).toBe(400);
        expect(await (await waiting).json()).toMatchObject({
            result: { isError: true, structuredContent: { code: 'INVALID_SNAPSHOT' } }
        });
    });

    it('routes propose_changes and proposal_status for editors and refuses viewers', async () => {
        const server = await serve();
        const owner = await server.user('owner@example.com');
        const viewer = await server.user('viewer@example.com');

        const doc = await server.json<DocumentSummary>(
            server.call('POST', `/workspaces/${owner.personal.id}/documents`, {
                cookie: owner.cookie,
                body: { name: 'Reviewed Edits App' }
            })
        );

        const invite = await server.json<{ token: string }>(
            server.call('POST', `/workspaces/${owner.personal.id}/invitations`, {
                cookie: owner.cookie,
                body: { email: 'viewer@example.com', role: 'viewer' }
            })
        );
        await server.call('POST', '/invitations/accept', {
            cookie: viewer.cookie,
            body: { token: invite.token }
        });

        const viewerPaired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: viewer.cookie,
                body: { documentId: doc.id }
            })
        );
        const viewerPropose = await mcpCall(server.address, viewerPaired.token, {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
                name: 'propose_changes',
                arguments: {
                    revision: 'rev-1-0',
                    operations: [
                        {
                            op: 'addEntity',
                            key: 'customers',
                            name: 'Customers',
                            fields: [{ key: 'name', name: 'Name', type: 'text', required: true }]
                        }
                    ]
                }
            }
        });
        expect(viewerPropose.status).toBe(403);
        expect(await viewerPropose.json()).toEqual({ code: 'FORBIDDEN' });

        const ownerPaired = await server.json<{ session: McpSessionSummary; token: string }>(
            server.call('POST', '/mcp/sessions', {
                cookie: owner.cookie,
                body: { documentId: doc.id }
            })
        );

        // Editor propose_changes returns a proposalId when valid, and diagnostics when stale/invalid.
        const proposeCall = mcpCall(server.address, ownerPaired.token, {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
                name: 'propose_changes',
                arguments: {
                    revision: 'rev-1-0',
                    summary: 'Add Customers',
                    operations: [
                        {
                            op: 'addEntity',
                            key: 'customers',
                            name: 'Customers',
                            fields: [{ key: 'name', name: 'Name', type: 'text', required: true }]
                        }
                    ]
                }
            }
        });
        const polledPropose = await server.json<{ request: McpTabRequest | null }>(
            server.call('POST', `/mcp/sessions/${ownerPaired.session.id}/poll`, {
                cookie: owner.cookie,
                body: { waitMs: 1000 }
            })
        );
        expect(polledPropose.request?.tool).toBe('propose_changes');
        await server.call(
            'POST',
            `/mcp/sessions/${ownerPaired.session.id}/responses/${polledPropose.request!.id}`,
            {
                cookie: owner.cookie,
                body: {
                    status: 'pending',
                    proposalId: 'prop-1',
                    revision: 'rev-1-0'
                }
            }
        );
        expect(await (await proposeCall).json()).toMatchObject({
            result: {
                structuredContent: {
                    status: 'pending',
                    proposalId: 'prop-1',
                    revision: 'rev-1-0'
                }
            }
        });

        const authorize = (cookie: string, proposalId: string) =>
            server.call('POST', `/mcp/sessions/${ownerPaired.session.id}/authorize`, {
                cookie,
                body: { proposalId }
            });
        expect((await authorize(viewer.cookie, 'prop-1')).status).toBe(404);
        expect((await authorize(owner.cookie, 'other')).status).toBe(404);
        expect((await authorize(owner.cookie, 'prop-1')).status).toBe(204);

        // proposal_status returns applied with real IDs once accepted in the tab.
        const statusCall = mcpCall(server.address, ownerPaired.token, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: {
                name: 'proposal_status',
                arguments: { proposalId: 'prop-1' }
            }
        });
        const polledStatus = await server.json<{ request: McpTabRequest | null }>(
            server.call('POST', `/mcp/sessions/${ownerPaired.session.id}/poll`, {
                cookie: owner.cookie,
                body: { waitMs: 1000 }
            })
        );
        expect(polledStatus.request?.tool).toBe('proposal_status');
        await server.call(
            'POST',
            `/mcp/sessions/${ownerPaired.session.id}/responses/${polledStatus.request!.id}`,
            {
                cookie: owner.cookie,
                body: {
                    proposalId: 'prop-1',
                    status: 'applied',
                    ids: { customers: 'ent-real-1', name: 'fld-real-1' }
                }
            }
        );
        expect(await (await statusCall).json()).toMatchObject({
            result: {
                structuredContent: {
                    proposalId: 'prop-1',
                    status: 'applied',
                    ids: { customers: 'ent-real-1', name: 'fld-real-1' }
                }
            }
        });
        await server.call('PUT', `/workspaces/${owner.personal.id}/ai`, {
            cookie: owner.cookie,
            body: { enabled: false }
        });
        expect((await authorize(owner.cookie, 'prop-1')).status).toBe(403);
    });
});
