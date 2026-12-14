// TestFlow Agent IPC (Tasks 63-64). The channel names are the add-on's (ni:*), so the pane and the host keep one
// protocol; the TestStand gateway channels become the renderer's view (agent:view) and the Specifications pane's.
import type { StepGroupName } from '../model/doc';

/** Where Sign up goes: the TestFlow app's own sign-up page, in the user's browser. */
export const SIGN_UP_URL = 'https://app.testflowinc.com/sign-up?utm_source=test-sequencer&utm_medium=app&utm_campaign=agent-signup';

export const AGENT_IPC = {
  hello: 'ni:hello',
  signIn: 'ni:auth:signIn',
  signOut: 'ni:auth:signOut',
  signUp: 'agent:auth:signUp',
  meter: 'ni:meter',
  send: 'ni:chat:send',
  stop: 'ni:chat:stop',
  newChat: 'ni:chat:new',
  confirm: 'ni:confirm',
  keep: 'ni:change:keep',
  undo: 'ni:change:undo',
  chatEvent: 'ni:chat:event',
  view: 'agent:view',
  specRead: 'agent:spec:read',
  specPropose: 'agent:spec:propose',
  specApply: 'agent:spec:apply',
} as const;

export interface AgentHello {
  version: string;
  /** The TestFlow project the agent signs in to; null when the build has no agent config. */
  config: { project: string; source: 'config.json' | 'dev' } | null;
  auth: { signedIn: true; email: string; uid: string } | { signedIn: false };
}

export type AgentResult<T = Record<string, unknown>> = ({ ok: true } & T) | { ok: false; message: string };

export interface AgentMeter { label: string; state: string; percent: number }

/** What the harness streams to the pane (harness.ts HarnessEvent). */
export type AgentChatEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'message-start' }
  | { type: 'tool'; name: string; input: Record<string, unknown> }
  | { type: 'assistant-text'; text: string }
  | { type: 'status'; text: string }
  | { type: 'error'; message: string }
  | { type: 'done'; costUsd?: number; sessionId?: string; failed?: boolean }
  | { type: 'stopped' }
  | { type: 'edited' }
  | { type: 'change'; changeId: string; edits: string[] }
  | { type: 'change-closed'; changeId?: string; kept: boolean }
  | { type: 'confirmed'; yes: boolean }
  | { type: 'confirm'; id: string; title: string; detail: string; yes: string; no: string };

/** The editor's view: which file, sequence, group and steps the engineer has on screen. */
export interface AgentView { docId: string | null; sequence?: string | null; group?: StepGroupName; stepIds?: string[] }

// ---- Specifications (Task 64) ----

/** One requirement row read from a spec document. */
export interface SpecRow {
  /** Requirement id: the row's own id column, else SPEC-<n>. */
  id: string;
  parameter: string;
  min?: number;
  typ?: number;
  max?: number;
  units?: string;
  conditions?: string;
  /** Where in the document: "page 3", "Sheet1!A7", "table 2 row 4", "line 12". */
  source: string;
}

export interface SpecDoc { path: string; name: string; kind: 'pdf' | 'xlsx' | 'csv' | 'docx'; rows: SpecRow[]; warnings: string[] }

/** One test the agent proposes for a spec row. */
export interface ProposedTest {
  name: string;
  type: 'NumericLimitTest';
  comp: string;
  low: number;
  high: number;
  units: string;
  dataSource: string;
  /** The spec row ids this test verifies (its Requirements). Never empty. */
  requirements: string[];
  /** The cited row's limits as the spec states them, shown beside the proposed limits. */
  spec: { min?: number; max?: number; units?: string; source: string };
  /** Present when a proposed limit is wider than the cited spec allows. */
  wider?: string;
}

export interface SpecProposal { tests: ProposedTest[]; skipped: { id: string; reason: string }[] }

export interface AgentApi {
  hello(): Promise<AgentHello>;
  signIn(email: string, password: string): Promise<AgentResult<{ auth: { email: string; uid: string } }>>;
  signOut(): Promise<unknown>;
  /** Opens the TestFlow sign-up page (SIGN_UP_URL) in the default browser. */
  signUp(): Promise<void>;
  meter(): Promise<AgentMeter>;
  send(text: string): Promise<{ ok: boolean; message?: string }>;
  stop(): Promise<void>;
  newChat(): Promise<void>;
  confirm(id: string, yes: boolean): Promise<boolean>;
  keepChange(): Promise<AgentResult>;
  undoChange(): Promise<AgentResult>;
  onChat(cb: (e: AgentChatEvent) => void): () => void;
  setView(v: AgentView): void;
  readSpec(path: string): Promise<AgentResult<{ spec: SpecDoc }>>;
  propose(rows: SpecRow[]): Promise<SpecProposal>;
  /** Adds the proposed tests to the open file as one agent change (Keep / Undo all on the agent pane's card). */
  applyProposal(tests: ProposedTest[]): Promise<AgentResult<{ changeId: string; edits: string[] }>>;
}
