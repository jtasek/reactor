import { PGlite } from '@electric-sql/pglite';
import { expect, test, type Page } from '@playwright/test';
import express from 'express';
import { Kysely, sql } from 'kysely';
import { PGliteDialect } from 'kysely-pglite-dialect';
import type { AddressInfo } from 'node:net';
import { createAuth, migrateAuth } from '../../server/auth';
import { createMcp, sendsMcpResponse } from '../../server/mcp';
import { migrateApp } from '../../server/migrations';
import type { Database } from '../../server/schema';
import { orderAbove } from 'src/app/drawOrder';
import { createDocument } from 'src/app/factories';
import { Collaboration } from 'src/app/services/collaboration';
import { hydrateDocument } from 'src/app/services/documentStorage';
import type { Document } from 'src/app/types';
import { LEGAL_VERSION } from 'src/shared/legal';
import type { McpInspectResult, McpProposalStatusResult, McpProposeResult } from 'src/shared/mcp';
import { starterFixture } from '../ai/cases/revise-customer-list-binding/case';

const ORIGIN = 'http://127.0.0.1:4173';
const USER = { id: 'mcp-editor-user', name: 'Ada', email: 'ada@example.com' };
const WORKSPACE_ID = 'mcp-team-workspace';

function twoLineRowDocument(id: string): Document {
    const entity = { visible: true, locked: false, rotation: 0 };
    let order: string | null = null;

    return hydrateDocument({
        ...createDocument({ id, name: 'Customer directory' }),
        frames: Object.fromEntries(
            Object.entries(starterFixture.frames).map(([frameId, frame]) => [
                frameId,
                { ...entity, ...frame, id: frameId }
            ])
        ),
        shapes: Object.fromEntries(
            Object.entries(starterFixture.shapes).map(([shapeId, shape]) => {
                order = orderAbove(order);

                return [shapeId, { ...entity, name: shapeId, ...shape, id: shapeId, order }];
            })
        ),
        components: Object.fromEntries(
            Object.entries(starterFixture.components).map(([compId, component]) => [
                compId,
                { ...entity, ...component, id: compId }
            ])
        )
    } as unknown as Parameters<typeof hydrateDocument>[0]);
}

async function stateOf(document: Document) {
    const collaboration = new Collaboration();
    await collaboration.initialize({
        getDocument: () => document,
        applyRemoteChanges: () => {},
        addMutationListener: () => () => {}
    });
    collaboration.open(document.id);
    const state = Array.from(collaboration.state(document.id));
    collaboration.dispose();

    return state;
}

/** Starts a real in-process `createMcp` server backed by PGlite for the Playwright browser tab. */
async function startMcpHost(documentId: string) {
    const pglite = new PGlite();
    const db = new Kysely<Database>({ dialect: new PGliteDialect(pglite) });
    const auth = createAuth({
        db,
        baseURL: ORIGIN,
        secret: 'playwright-mcp-test-secret-long-enough',
        mailer: { send: async () => {} }
    });
    await migrateAuth(auth);
    await migrateApp(db);

    await sql`
        insert into auth."user" (id, name, email, "emailVerified", "legalVersion", "legalAcceptedAt")
        values (${USER.id}, ${USER.name}, ${USER.email}, true, ${LEGAL_VERSION}, now())
    `.execute(db);
    await db
        .insertInto('workspaces')
        .values({
            id: WORKSPACE_ID,
            kind: 'team',
            name: 'Team',
            owner_id: USER.id,
            default_role: 'admin',
            ai_enabled: true
        })
        .execute();
    await db
        .insertInto('workspace_members')
        .values({ workspace_id: WORKSPACE_ID, user_id: USER.id, role: 'admin' })
        .execute();
    await db
        .insertInto('documents')
        .values({
            id: documentId,
            workspace_id: WORKSPACE_ID,
            name: 'Customer directory',
            created_by: USER.id
        })
        .execute();

    const mcp = createMcp({ db, origin: ORIGIN });
    const app = express();
    app.use('/api', mcp.publicRoutes);
    app.use('/api', (req, res, next) => {
        req.userId = USER.id;
        req.userEmail = USER.email;
        req.emailVerified = true;
        if (sendsMcpResponse(req)) {
            return next();
        }

        return express.json({ limit: '16kb' })(req, res, next);
    });
    app.use('/api', mcp.tabRoutes);

    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;

    return {
        address: `http://127.0.0.1:${port}`,
        setRole: (role: 'admin' | 'viewer') =>
            db
                .updateTable('workspace_members')
                .set({ role })
                .where('user_id', '=', USER.id)
                .execute(),
        close: async () => {
            server.close();
            await db.destroy();
        }
    };
}

async function signInWithMcp(page: Page, document: Document, mcpAddress: string) {
    const update = await stateOf(document);

    await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: null }));
    await page.goto('/login');
    await page.evaluate(
        async ({ update, id, user }) => {
            localStorage.setItem('reactor:account', user.id);
            localStorage.setItem(
                `reactor:view:${user.id}`,
                JSON.stringify({ currentDocumentId: id })
            );
            localStorage.setItem(
                `reactor:server:${user.id}`,
                JSON.stringify({ unsent: [], deleting: [] })
            );
            const opening = indexedDB.open(`reactor-${user.id}`, 2);
            opening.onupgradeneeded = () => {
                const db = opening.result;
                db.createObjectStore('documents', { keyPath: 'id' });
                db.createObjectStore('updates', { autoIncrement: true }).createIndex(
                    'documentId',
                    'documentId'
                );
                db.createObjectStore('assets', { keyPath: 'hash' });
            };
            await new Promise<void>((resolve, reject) => {
                opening.onerror = () => reject(opening.error);
                opening.onsuccess = () => {
                    const db = opening.result;
                    const tx = db.transaction(['documents', 'updates'], 'readwrite');
                    tx.objectStore('documents').put({ id });
                    tx.objectStore('updates').add({
                        documentId: id,
                        update: new Uint8Array(update)
                    });
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onerror = () => reject(tx.error);
                };
            });
        },
        { update, id: document.id, user: USER }
    );

    await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: { user: USER } }));
    await page.route('**/api/legal', (route) =>
        route.fulfill({ json: { version: LEGAL_VERSION, agreed: LEGAL_VERSION } })
    );
    await page.route('**/api/workspaces', (route) =>
        route.fulfill({
            json: [{ id: WORKSPACE_ID, kind: 'team', name: 'Team', role: 'admin', ai: true }]
        })
    );
    await page.route(`**/api/workspaces/${WORKSPACE_ID}/documents`, (route) =>
        route.fulfill({ json: [{ id: document.id, name: document.name }] })
    );
    await page.route('**/api/workspaces/*/members', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/workspaces/*/invitations', (route) => route.fulfill({ json: [] }));
    await page.route('**/api/ai', (route) => route.fulfill({ json: { available: true } }));
    await page.routeWebSocket(/\/sync(\?|$)/, () => {});

    // Proxy the browser tab's `/api/mcp/sessions...` traffic to the real in-process `createMcp` server.
    await page.route('**/api/mcp/**', async (route) => {
        const url = new URL(route.request().url());
        const target = `${mcpAddress}${url.pathname}${url.search}`;
        const body = route.request().postData() ?? undefined;
        const response = await fetch(target, {
            method: route.request().method(),
            headers: {
                ...(body ? { 'content-type': 'application/json' } : {})
            },
            body
        });
        const text = await response.text();
        await route.fulfill({
            status: response.status,
            contentType: response.headers.get('content-type') ?? 'application/json',
            body: text
        });
    });

    // Playwright cannot proxy a request of a closed page, so the closing beacon goes straight there.
    await page.addInitScript((address) => {
        const send = navigator.sendBeacon.bind(navigator);
        navigator.sendBeacon = (url, data) => send(new URL(String(url), address), data);
    }, mcpAddress);

    await page.setViewportSize({ width: 1440, height: 1000 });
}

function mcpCall(address: string, token: string, body: object) {
    return fetch(`${address}/api/mcp`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json'
        },
        body: JSON.stringify(body)
    });
}

// Lets the closing beacon reach the in-process server on its own port.
test.use({ bypassCSP: true });

test('repeats G2 create-and-revise through an external MCP client, prevents duplicate apply, and ends access on tab close', async ({
    page
}) => {
    const documentId = '00000000-0000-4000-8000-000000000768';
    const document = twoLineRowDocument(documentId);
    const host = await startMcpHost(documentId);

    try {
        await signInWithMcp(page, document, host.address);
        await page.goto(`/editor/${documentId}`);

        // Open Edit with words panel and pair this tab to an external MCP assistant.
        await page
            .getByRole('navigation', { name: 'Application' })
            .getByRole('button', { name: 'Edit with words' })
            .click();
        await page.getByRole('button', { name: 'Connect assistant' }).click();
        await page.getByRole('textbox', { name: 'Assistant name' }).fill('Codex');
        await page.getByRole('button', { name: 'Pair this tab' }).click();

        await expect(page.getByText('Connected: Codex')).toBeVisible();
        const token = (await page.locator('[data-mcp-token]').textContent())!.trim();
        expect(token.length).toBeGreaterThan(10);

        // 1. External client inspects the live document and receives the G2 revision.
        const inspect1 = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'inspect_app', arguments: { scope: 'overview' } }
            })
        ).json()) as { result: { structuredContent: McpInspectResult } };
        const rev1 = inspect1.result.structuredContent.revision;
        expect(rev1).toBeTruthy();
        expect(inspect1.result.structuredContent.permittedOperations).toContain('addEntity');

        // 2. External client proposes Customers (Name, Company) + binding Name to Title.
        const createOps = [
            {
                op: 'addEntity',
                key: 'customers',
                name: 'Customers',
                fields: [
                    { key: 'name', name: 'Name', type: 'text', required: true },
                    { key: 'company', name: 'Company', type: 'text', required: false }
                ],
                labelField: 'name',
                records: [
                    { key: 'ada', values: { name: 'Ada', company: 'Analytical Engines' } },
                    { key: 'grace', values: { name: 'Grace', company: 'COBOL Works' } }
                ]
            },
            {
                op: 'updateShape',
                shape: 'row',
                changes: {
                    dataList: {
                        entityId: 'customers',
                        fields: { title: 'name' },
                        gap: 8
                    }
                }
            }
        ];

        // The second operation parses but fails document validation.
        const invalid = await mcpCall(host.address, token, {
            jsonrpc: '2.0',
            id: 10,
            method: 'tools/call',
            params: {
                name: 'propose_changes',
                arguments: {
                    revision: rev1,
                    operations: [createOps[0], { ...createOps[1], shape: 'missing' }]
                }
            }
        });
        expect(await invalid.json()).toMatchObject({
            result: { structuredContent: { status: 'invalid', diagnostics: [{ operation: 2 }] } }
        });

        const propose1 = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 2,
                method: 'tools/call',
                params: {
                    name: 'propose_changes',
                    arguments: {
                        revision: rev1,
                        summary: 'Create Customers and bind Name',
                        operations: createOps
                    }
                }
            })
        ).json()) as { result: { structuredContent: McpProposeResult } };

        expect(propose1.result.structuredContent).toMatchObject({
            status: 'pending',
            revision: rev1
        });
        if (propose1.result.structuredContent.status !== 'pending') {
            throw new Error('Expected pending proposal');
        }
        const proposalId1 = propose1.result.structuredContent.proposalId;

        // Proposal and its affected binding appear in Reactor for human review.
        await expect(page.getByText('Create Customers and bind Name')).toBeVisible();
        await expect(
            page.getByRole('figure', { name: 'Affected bindings' }).getByText(/Customers\.Name/)
        ).toBeVisible();

        // Person accepts in Reactor.
        await page.getByRole('button', { name: 'Accept' }).click();
        await expect(page.getByText('Applied 2 changes.')).toBeVisible();

        // External client queries proposal_status -> applied with real created IDs.
        const status1 = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'proposal_status', arguments: { proposalId: proposalId1 } }
            })
        ).json()) as { result: { structuredContent: McpProposalStatusResult } };

        expect(status1.result.structuredContent.status).toBe('applied');
        const createdIds = status1.result.structuredContent.ids!;
        expect(createdIds.customers).toBeTruthy();
        expect(createdIds.ada).toBeTruthy();
        expect(createdIds.grace).toBeTruthy();

        // 3. Repeated delivery with the old revision cannot apply a second time (returns stale diagnostics).
        const repeated = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 4,
                method: 'tools/call',
                params: {
                    name: 'propose_changes',
                    arguments: {
                        revision: rev1,
                        summary: 'Repeated delivery',
                        operations: createOps
                    }
                }
            })
        ).json()) as { result: { isError?: boolean; structuredContent: McpProposeResult } };

        expect(repeated.result.isError).toBe(true);
        expect(repeated.result.structuredContent.status).toBe('stale');

        // 4. Fresh inspection gets the new revision and field IDs; external client revises the list to also show Company.
        const inspect2 = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 5,
                method: 'tools/call',
                params: { name: 'inspect_app', arguments: { scope: 'overview' } }
            })
        ).json()) as { result: { structuredContent: McpInspectResult } };
        const rev2 = inspect2.result.structuredContent.revision;

        // The tab still thinks it can edit when the server role changes during review.
        const beforeDowngrade = await mcpCall(host.address, token, {
            jsonrpc: '2.0',
            id: 11,
            method: 'tools/call',
            params: {
                name: 'propose_changes',
                arguments: {
                    revision: rev2,
                    operations: [
                        { op: 'addVariable', key: 'v', name: 'Accent', type: 'number', value: 4 }
                    ]
                }
            }
        });
        expect(await beforeDowngrade.json()).toMatchObject({
            result: { structuredContent: { status: 'pending' } }
        });
        await host.setRole('viewer');
        await page.getByRole('button', { name: 'Accept' }).click();
        await expect(page.getByText(/Could not confirm access/)).toBeVisible();
        await host.setRole('admin');
        expect(rev2).not.toBe(rev1);

        const data = inspect2.result.structuredContent.context.data as Record<
            string,
            { fields: Record<string, { name: string }> }
        >;
        const customerFields = Object.entries(data[createdIds.customers].fields);
        const nameFieldId = customerFields.find(([, f]) => f.name === 'Name')![0];
        const companyFieldId = customerFields.find(([, f]) => f.name === 'Company')![0];

        // With the chat closed, the next proposal opens it again.
        await page.getByRole('textbox', { name: 'Change to make' }).press('Escape');
        await expect(page.getByText('Connected: Codex')).toBeHidden();

        const propose2 = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 6,
                method: 'tools/call',
                params: {
                    name: 'propose_changes',
                    arguments: {
                        revision: rev2,
                        summary: 'Bind Company to second line',
                        operations: [
                            {
                                op: 'updateShape',
                                shape: 'row',
                                changes: {
                                    dataList: {
                                        entityId: createdIds.customers,
                                        fields: {
                                            title: nameFieldId,
                                            subtitle: companyFieldId
                                        },
                                        gap: 8
                                    }
                                }
                            }
                        ]
                    }
                }
            })
        ).json()) as { result: { structuredContent: McpProposeResult } };

        if (propose2.result.structuredContent.status !== 'pending') {
            throw new Error('Expected second proposal to be pending');
        }
        const proposalId2 = propose2.result.structuredContent.proposalId;

        await expect(
            page.getByRole('figure', { name: 'Affected bindings' }).getByText(/Customers\.Company/)
        ).toBeVisible();
        await page.getByRole('button', { name: 'Accept' }).click();
        await expect(page.getByText('Applied 1 change.')).toBeVisible();

        const status2 = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 7,
                method: 'tools/call',
                params: { name: 'proposal_status', arguments: { proposalId: proposalId2 } }
            })
        ).json()) as { result: { structuredContent: McpProposalStatusResult } };
        expect(status2.result.structuredContent.status).toBe('applied');

        // The first proposal is still reported as applied after its chat was closed.
        const statusAfterClose = (await (
            await mcpCall(host.address, token, {
                jsonrpc: '2.0',
                id: 9,
                method: 'tools/call',
                params: { name: 'proposal_status', arguments: { proposalId: proposalId1 } }
            })
        ).json()) as { result: { structuredContent: McpProposalStatusResult } };
        expect(statusAfterClose.result.structuredContent).toEqual(status1.result.structuredContent);

        // 5. Closing the tab ends access immediately.
        await page.close({ runBeforeUnload: true });
        await expect
            .poll(async () => {
                const afterClose = await mcpCall(host.address, token, {
                    jsonrpc: '2.0',
                    id: 8,
                    method: 'tools/list'
                });

                return afterClose.status;
            })
            .toBe(401);
    } finally {
        await host.close();
    }
});
