// IPC contracts for the built-in Live MCP Server (Antigravity / Copilot / Cursor / Claude bridge)
// and per-change VS Code-style (+ / - / ~) pending review state.
import type { StepDoc, StepGroupName } from '../model/doc';

export const MCP_IPC = {
  status: 'mcp:status',
  start: 'mcp:start',
  stop: 'mcp:stop',
  listPending: 'mcp:pending:list',
  acceptChange: 'mcp:pending:accept',
  rejectChange: 'mcp:pending:reject',
  acceptAll: 'mcp:pending:acceptAll',
  rejectAll: 'mcp:pending:rejectAll',
  statusEvent: 'mcp:event:status',
  pendingEvent: 'mcp:event:pending',
} as const;

export type PendingChangeKind = 'added' | 'modified' | 'removed';

export interface PendingChange {
  id: string;
  docId: string;
  sequence: string;
  group?: StepGroupName;
  kind: PendingChangeKind;
  targetKind: 'step' | 'variable';
  stepId?: string;
  stepName: string;
  originalIndex?: number;
  beforeStep?: StepDoc;
  afterStep?: StepDoc;
  varScope?: 'Locals' | 'Parameters' | 'FileGlobals';
  varName?: string;
  summary: string;
  clientName: string;
  timestamp: string;
}

export interface McpToolCallLog {
  id: string;
  tool: string;
  summary: string;
  ok: boolean;
  timestamp: string;
}

export interface McpStartOptions {
  port?: number;
  allowRun?: boolean;
  token?: string;
}

export interface McpServerStatus {
  running: boolean;
  host: string;
  port: number;
  url: string;
  allowRun: boolean;
  hasToken: boolean;
  pendingCount: number;
  recentCalls: McpToolCallLog[];
  error?: string;
}

export interface McpApi {
  status(): Promise<McpServerStatus>;
  start(opts?: McpStartOptions): Promise<{ ok: boolean; status: McpServerStatus; error?: string }>;
  stop(): Promise<McpServerStatus>;
  listPending(docId?: string): Promise<PendingChange[]>;
  acceptChange(id: string): Promise<{ ok: boolean; pending: PendingChange[] }>;
  rejectChange(id: string): Promise<{ ok: boolean; error?: string; pending: PendingChange[] }>;
  acceptAll(docId: string): Promise<{ ok: boolean; count: number; pending: PendingChange[] }>;
  rejectAll(docId: string): Promise<{ ok: boolean; count: number; pending: PendingChange[] }>;
  onStatus(cb: (s: McpServerStatus) => void): () => void;
  onPending(cb: (items: PendingChange[]) => void): () => void;
}
