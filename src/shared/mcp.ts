/** Bounded tab heartbeat timeout: a frozen or closed tab fails fast instead of hanging tool calls. */
export const MCP_HEARTBEAT_TIMEOUT_MS = 30_000;

/** Short-lived paired bearer token lifetime. */
export const MCP_TOKEN_TTL_MS = 60 * 60 * 1000;

/** Bounded wait for a paired editor tab to answer one tool call. */
export const MCP_REQUEST_TIMEOUT_MS = 15_000;

/** Maximum UTF-8 byte length of one inspected context snapshot. */
export const MCP_MAX_CONTEXT_BYTES = 32 * 1024;

/** Maximum number of operations in one `propose_changes` call. */
export const MCP_MAX_OPERATIONS = 100;

export const MCP_INSPECT_SCOPES = ['overview', 'selection', 'data', 'flow'] as const;

export type McpInspectScope = (typeof MCP_INSPECT_SCOPES)[number];

export const isMcpInspectScope = (value: unknown): value is McpInspectScope =>
    typeof value === 'string' && (MCP_INSPECT_SCOPES as readonly string[]).includes(value);

/** Operations an editor may propose through G2; viewers receive an empty list. */
export const MCP_EDITOR_OPERATIONS = [
    'addEntity',
    'addRecords',
    'addFrame',
    'updateFrame',
    'addVariable',
    'updateVariable',
    'deleteVariable',
    'addShape',
    'updateShape',
    'setAction',
    'deleteShapes',
    'addGroup',
    'deleteGroup'
] as const;

export type McpEditorOperation = (typeof MCP_EDITOR_OPERATIONS)[number];

export interface McpInspectInput {
    scope?: McpInspectScope;
}

export interface McpInspectResult {
    documentId: string;
    revision: string;
    scope: McpInspectScope;
    permittedOperations: readonly string[];
    context: Record<string, unknown>;
}

export type McpProposalState = 'pending' | 'dismissed' | 'stale' | 'applied';

export interface McpProposalDiagnostic {
    problem: string;
    operation?: number;
}

export interface McpProposeInput {
    revision: string;
    operations: unknown[];
    summary?: string;
}

export type McpProposeResult =
    | {
          status: 'pending';
          proposalId: string;
          revision: string;
      }
    | {
          status: 'invalid' | 'stale';
          diagnostics: McpProposalDiagnostic[];
      };

export interface McpProposalStatusResult {
    proposalId: string;
    status: McpProposalState;
    ids?: Record<string, string>;
    problem?: string;
}

export type McpTabRequest =
    | {
          id: string;
          tool: 'inspect_app';
          input: {
              scope: McpInspectScope;
          };
      }
    | {
          id: string;
          tool: 'propose_changes';
          input: {
              revision: string;
              operations: unknown[];
              summary?: string;
          };
      }
    | {
          id: string;
          tool: 'proposal_status';
          input: {
              proposalId: string;
          };
      };

export interface McpSessionSummary {
    id: string;
    documentId: string;
    clientName: string;
    createdAt: string;
    expiresAt: string;
    lastSeenAt: string;
    connected: boolean;
}
