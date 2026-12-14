// Ported from TestFlow ni-addon/host/src/harness.js (feat/teststand-panel).
/**
 * The agent harness: the Claude Agent SDK, run in Test Sequencer's main process, with the agent's own system prompt
 * and the 39 `teststand` MCP tools, and every model call sent through TestFlow's AI gateway as agent "ni" (the user's
 * Firebase ID token as the bearer). That is the only thing it shares with TestFlow: the account and the monthly AI
 * allowance. Built-in tools (shell, files, web) are off; only the agent's own tools exist.
 *
 * Sessions are kept in the agent's own folder (CLAUDE_CONFIG_DIR), so a conversation continues across turns
 * (`resume`) and across restarts, and nothing is read from or written to the user's own Claude settings.
 *
 * Edits: the backend's change.begin / change.keep / change.undo (SeqDocStore agent groups) make one change per turn,
 * shown as one card with Keep and Undo all.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { AuditFn } from './audit';
import { SYSTEM_PROMPT } from './prompt';
import type { TrackFn } from './telemetry';
import { CONFIRM_TOOLS, SERVER_NAME, TOOL_NAMES } from './tool-names';
import { makeTestStandServer, type BackendLike, type ToolSdk } from './tools';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
const PREFIX = `mcp__${SERVER_NAME}__`;
export const ALLOWED_TOOLS: readonly string[] = TOOL_NAMES.map((n) => `${PREFIX}${n}`);
// Tools the SDK must ask about (canUseTool) instead of allowing outright: runs, resumes, saves, station, new files.
const ASK_TOOLS: readonly string[] = CONFIRM_TOOLS.map((n) => `${PREFIX}${n}`);
export const AUTO_TOOLS: readonly string[] = ALLOWED_TOOLS.filter((t) => !ASK_TOOLS.includes(t));

const bare = (name: string) => String(name).replace(new RegExp(`^${PREFIX}`), '');

export interface ConfirmCard { title: string; detail: string; yes: string; no: string }

/** What the confirm card says for a tool call that needs the engineer's yes, or null when none is needed. */
export function confirmFor(name: string, input: Record<string, any>): ConfirmCard | null {
  const tool = bare(name);
  if (tool === 'ts_run') {
    const what = input.entryPoint ? `${input.entryPoint} of the open file` : `${input.sequence || 'MainSequence'} of the open file`;
    return { title: `Run ${what}?`, detail: 'Test Sequencer will execute it now. Instruments on this station may move.', yes: 'Run', no: "Don't run" };
  }
  if (tool === 'ts_set_station_option') {
    return { title: `Change the station option ${input.option} to ${JSON.stringify(input.value)}?`, detail: 'It applies to every sequence file on this PC.', yes: 'Change it', no: 'Leave it' };
  }
  if (tool === 'ts_save') {
    return { title: 'Save the file?', detail: 'Test Sequencer writes the open file to disk, over the saved version.', yes: 'Save', no: "Don't save" };
  }
  if (tool === 'ts_new_file') {
    return { title: `Create the sequence file ${input.path}?`, detail: 'Test Sequencer saves a new, empty sequence file there and opens it.', yes: 'Create it', no: "Don't create" };
  }
  if (tool === 'ts_run_control' && input.action === 'resume') {
    return { title: 'Resume the paused run?', detail: 'Test Sequencer continues from where it stopped. Instruments may move.', yes: 'Resume', no: 'Stay paused' };
  }
  return null;
}

/** The refusal reasons the AI gateway puts in its error envelope, as the engineer should read them. */
const REFUSALS: [RegExp, string][] = [
  [/budget_month/, "You've used 100% of this month's TestFlow AI. It resets on the 1st, or upgrade your plan on testflowinc.com."],
  [/budget_day/, "Today's AI budget is used up. It resets at 00:00 UTC."],
  [/kill_switch/, 'TestFlow has paused the TestStand & LabVIEW agent for now. Try again later.'],
  [/"reason"\s*:\s*"auth"|authentication_error|did not accept this session/, 'Your TestFlow session ended. Sign in again.'],
  [/model_not_allowed/, 'This AI model is not available on your TestFlow account.'],
];

export function friendlyError(raw: unknown): string {
  const s = String(raw || '');
  for (const [re, msg] of REFUSALS) if (re.test(s)) return msg;
  if (/ECONNREFUSED|fetch failed|ENOTFOUND|network/i.test(s)) return "Can't reach TestFlow's AI service. Check the connection and try again.";
  return 'The agent stopped with an error. Try again.';
}

/** What the harness tells the pane (the same events as the add-on's ni:chat:event). */
export type HarnessEvent =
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
  | ({ type: 'confirm'; id: string } & ConfirmCard);

/** One SDK message -> zero or more events for the pane. Pure: tested on its own. */
export function mapMessage(m: unknown): HarnessEvent[] {
  if (!m || typeof m !== 'object') return [];
  const msg = m as Record<string, any>;
  if (msg.type === 'stream_event') {
    const ev = msg.event;
    if (ev && ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') return [{ type: 'text-delta', text: ev.delta.text }];
    if (ev && ev.type === 'message_start') return [{ type: 'message-start' }];
    return [];
  }
  if (msg.type === 'assistant' && msg.message && Array.isArray(msg.message.content)) {
    const out: HarnessEvent[] = [];
    const content = msg.message.content as Record<string, any>[];
    for (const b of content) {
      if (b.type === 'tool_use') out.push({ type: 'tool', name: String(b.name || '').replace(/^mcp__[^_]+__/, ''), input: b.input || {} });
    }
    const textBlocks = content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    if (textBlocks) out.push({ type: 'assistant-text', text: textBlocks });
    if (msg.error) out.push({ type: 'error', message: friendlyError(JSON.stringify(content) + ' ' + msg.error) });
    return out;
  }
  if (msg.type === 'system' && msg.subtype === 'api_retry') return [{ type: 'status', text: 'Retrying…' }];
  if (msg.type === 'result') {
    if (msg.subtype === 'success' && !msg.is_error) return [{ type: 'done', costUsd: msg.total_cost_usd || 0, sessionId: msg.session_id }];
    const raw = [msg.result, ...(Array.isArray(msg.errors) ? msg.errors : [])].filter(Boolean).join(' ');
    return [
      { type: 'error', message: friendlyError(raw) },
      { type: 'done', costUsd: msg.total_cost_usd || 0, sessionId: msg.session_id, failed: true },
    ];
  }
  return [];
}

/** The Claude process's environment: the AI gateway, never an Anthropic key, nothing of the user's own Claude setup. */
export function agentEnv({
  baseEnv = process.env,
  gatewayUrl,
  idToken,
  configDir,
  appVersion = '0.1.0',
  directKey,
}: {
  baseEnv?: Record<string, string | undefined>;
  gatewayUrl: string;
  idToken: string;
  configDir: string;
  appVersion?: string;
  /** Developer direct mode (unpackaged builds only, see host.ts): an Anthropic key held in memory, no gateway. */
  directKey?: string;
}): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v !== undefined && !/^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_CONFIG_DIR$)/.test(k)) clean[k] = v;
  }
  const route: Record<string, string> = directKey
    ? { ANTHROPIC_API_KEY: directKey }
    : { ANTHROPIC_BASE_URL: gatewayUrl, ANTHROPIC_AUTH_TOKEN: idToken, ANTHROPIC_CUSTOM_HEADERS: 'x-testflow-agent: ni' };
  return {
    ...clean,
    ...route,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_TELEMETRY: '1',
    DISABLE_ERROR_REPORTING: '1',
    DISABLE_AUTOUPDATER: '1',
    CLAUDE_AGENT_SDK_CLIENT_APP: `test-sequencer/${appVersion}`,
  };
}

/**
 * Packaged, the agent runtime runs from app.asar.unpacked (an executable cannot run from inside the asar).
 * From source: undefined, so the SDK finds its own platform package.
 */
export function claudeExePath({ packaged, resourcesPath, platform, arch }: { packaged: boolean; resourcesPath: string; platform: string; arch: string }): string | undefined {
  if (!packaged) return undefined;
  const exe = platform === 'win32' ? 'claude.exe' : 'claude';
  return path.join(resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai', `claude-agent-sdk-${platform}-${arch}`, exe);
}

/** The SDK surface the harness uses (the real module, or a fake in tests). */
export interface AgentSdk extends ToolSdk {
  query(params: { prompt: string; options: Options }): AsyncIterable<unknown>;
}

export interface HarnessDeps {
  loadSdk: () => Promise<AgentSdk>;
  backend: BackendLike;
  auth: { idToken(): Promise<string> };
  config: { gatewayUrl: string; directKey?: string };
  /** <userData>/agent: work/ and sessions/ live here. */
  dataDir: string;
  onEvent: (e: HarnessEvent) => void;
  appVersion?: string;
  log?: (line: string) => void;
  model?: string;
  claudeExe?: string;
  audit?: AuditFn;
  track?: TrackFn;
  systemPrompt?: string;
  mkdir?: (dir: string) => void;
}

export type ChangeResult = { ok: true; closed?: true; changeId?: string; edits?: string[]; [k: string]: unknown } | { ok: false; message: string };

export interface Harness {
  send(prompt: string): Promise<{ ok: boolean; message?: string }>;
  answer(id: string, yes: boolean): boolean;
  keep(): Promise<ChangeResult>;
  undo(): Promise<ChangeResult>;
  stop(): void;
  newChat(): void;
  busy(): boolean;
  /** Makes an open backend change (one the Specifications pane made) the change Keep and Undo all act on. */
  adopt(changeId: string): void;
}

export function createHarness({
  loadSdk,
  backend,
  auth,
  config,
  dataDir,
  onEvent,
  appVersion,
  log = () => {},
  model = DEFAULT_MODEL,
  claudeExe,
  audit = () => {},
  track = () => {},
  systemPrompt = SYSTEM_PROMPT,
  mkdir = (dir) => fs.mkdirSync(dir, { recursive: true }),
}: HarnessDeps): Harness {
  let sessionId: string | null = null;
  // The watch list (ts_watch), kept across turns of the conversation.
  const watches = new Set<string>();
  let running: AbortController | null = null; // the turn in progress
  // The change this turn's edits go into (backend change.begin), shown as one card with Keep and Undo all.
  let change: { id: string } | null = null;
  const changes = {
    async ensure(): Promise<string> {
      if (change) return change.id;
      const r = await backend.request('change.begin', {});
      change = { id: r.changeId };
      return change.id;
    },
  };

  // What the engineer did with the last change, told to the agent at the start of the next turn.
  let note: string | null = null;
  // Confirm cards waiting for the engineer: id -> resolve(boolean).
  const asks = new Map<string, (yes: boolean) => void>();
  let askSeq = 0;
  function ask(card: ConfirmCard, signal?: AbortSignal): Promise<boolean> {
    const id = `ask_${++askSeq}`;
    return new Promise((resolve) => {
      asks.set(id, resolve);
      onEvent({ type: 'confirm', id, ...card });
      audit({ kind: 'confirm-asked', title: card.title });
      if (signal) {
        const onAbort = () => {
          if (asks.delete(id)) resolve(false);
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }
  function answer(id: string, yes: boolean): boolean {
    const resolve = asks.get(id);
    if (!resolve) return false;
    asks.delete(id);
    resolve(!!yes);
    return true;
  }

  async function endChange(undo: boolean): Promise<ChangeResult> {
    if (!change) return { ok: true, closed: true };
    const id = change.id;
    change = null;
    try {
      const r = await backend.request(undo ? 'change.undo' : 'change.keep', { changeId: id });
      const list: string[] = Array.isArray(r.edits) ? r.edits : [];
      audit({ kind: undo ? 'change-undone' : 'change-kept', changeId: id, edits: list });
      track('ni_change_closed', { kept: !undo, edits: list.length });
      note = undo
        ? `The engineer clicked Undo all on your previous change: the file is back as it was before it (undone: ${list.join('; ')}). Do not redo any of it unless they ask again.`
        : `The engineer kept your previous change (${list.join('; ')}). It is in the open file, unsaved.`;
      return { ok: true, ...r };
    } catch (e) {
      if (undo) change = { id };
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }

  /** At a turn's end: the change it made, for the pane's card. */
  async function reportChange() {
    if (!change) return;
    try {
      const r = await backend.request('change.begin', {}); // answers the open change and its edits
      if (r.changeId === change.id && Array.isArray(r.edits) && r.edits.length) onEvent({ type: 'change', changeId: r.changeId, edits: r.edits });
    } catch (e) {
      log(`could not read the turn's change: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function send(input: string): Promise<{ ok: boolean; message?: string }> {
    const text = String(input || '').trim();
    if (!text) return { ok: false, message: 'Type a question first.' };
    if (running) return { ok: false, message: 'The agent is still answering.' };
    // A change the engineer neither kept nor undid is kept when they move on.
    if (change) {
      const kept = await endChange(false);
      onEvent({ type: 'change-closed', changeId: kept.ok ? (kept.changeId as string | undefined) : undefined, kept: true });
    }
    let idToken: string;
    try {
      idToken = await auth.idToken();
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    const sdk = await loadSdk();
    const abort = new AbortController();
    running = abort;
    const workDir = path.join(dataDir, 'work');
    const configDir = path.join(dataDir, 'sessions');
    let failed = false;
    let costUsd = 0;
    let tools = 0;
    const turnStart = Date.now();
    audit({ kind: 'turn-start', prompt: text.length > 500 ? text.slice(0, 500) + '…' : text });
    track('ni_turn_started', { chars: text.length, resumed: !!sessionId });
    try {
      mkdir(workDir);
      mkdir(configDir);
      const prompt = note ? `[TestFlow Agent note, not from the engineer: ${note}]\n\n${text}` : text;
      note = null;
      const server = makeTestStandServer({ sdk, z, backend, changes, watches, audit, track, onEdit: () => onEvent({ type: 'edited' }) });
      const options: Options = {
        model,
        tools: [],
        mcpServers: { [SERVER_NAME]: server },
        allowedTools: [...AUTO_TOOLS],
        canUseTool: async (name, toolInput, opts) => {
          if (!ALLOWED_TOOLS.includes(name)) return { behavior: 'deny', message: 'That tool is not part of TestFlow Agent.' };
          const card = confirmFor(name, (toolInput || {}) as Record<string, unknown>);
          if (!card) return { behavior: 'allow' };
          const yes = await ask(card, opts && opts.signal);
          onEvent({ type: 'confirmed', yes });
          audit({ kind: 'confirm-answered', tool: bare(name), title: card.title, yes });
          track('ni_confirm_answered', { tool: bare(name), yes });
          return yes ? { behavior: 'allow' } : { behavior: 'deny', message: 'The engineer said no. Do not run it; ask what they want instead.' };
        },
        settingSources: [],
        systemPrompt,
        persistSession: true,
        ...(sessionId ? { resume: sessionId } : {}),
        includePartialMessages: true,
        cwd: workDir,
        ...(claudeExe ? { pathToClaudeCodeExecutable: claudeExe } : {}),
        env: agentEnv({ gatewayUrl: config.gatewayUrl, idToken, configDir, appVersion, directKey: config.directKey }),
        abortController: abort,
        stderr: (d: string) => log(`[agent] ${String(d).trim()}`),
      };
      const q = sdk.query({ prompt, options });
      for await (const m of q) {
        const msg = m as Record<string, any> | null;
        if (msg && msg.type === 'system' && msg.subtype === 'init' && msg.session_id) sessionId = msg.session_id;
        for (const ev of mapMessage(m)) {
          if (ev.type === 'done' && ev.sessionId) sessionId = ev.sessionId;
          if (ev.type === 'done') costUsd = ev.costUsd || costUsd;
          if (ev.type === 'tool') tools++;
          if (ev.type === 'error') failed = true;
          onEvent(ev);
        }
      }
    } catch (e) {
      if (abort.signal.aborted) onEvent({ type: 'stopped' });
      else {
        failed = true;
        log(`agent turn failed: ${e instanceof Error && e.stack ? e.stack : String(e)}`);
        onEvent({ type: 'error', message: friendlyError(e instanceof Error ? e.message : e) });
      }
      onEvent({ type: 'done', failed: true });
    } finally {
      running = null;
      await reportChange();
      const seconds = Math.round((Date.now() - turnStart) / 100) / 10;
      audit({ kind: 'turn-end', ok: !failed, stopped: abort.signal.aborted, costUsd, tools, seconds });
      track('ni_turn_finished', { ok: !failed, stopped: abort.signal.aborted, cost_usd: costUsd, tools, seconds, model });
    }
    return { ok: !failed };
  }

  return {
    send,
    answer,
    keep: () => endChange(false),
    undo: () => endChange(true),
    stop: () => {
      if (running) running.abort();
    },
    newChat: () => {
      if (running) running.abort();
      sessionId = null;
      note = null;
      watches.clear();
    },
    busy: () => !!running,
    adopt: (id: string) => {
      change = { id };
    },
  };
}
