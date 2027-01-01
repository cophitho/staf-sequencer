// Built-in Live MCP Server (Streamable HTTP on 127.0.0.1) allowing Antigravity, GitHub Copilot,
// Cursor, or Claude to inspect and edit open STAF Sequencer files in real time.
// Every edit is recorded in McpReviewStore so engineers can Accept (✓) or Reject (✕) per change.
// Pure Node (zero Electron imports) for end-to-end automated testing.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { McpServerStatus, McpStartOptions, McpToolCallLog } from '../shared/ipc/mcp';
import type { StepDoc, StepGroupName, StepSettings } from '../shared/model/doc';
import { bool, clone, field, num, str, type PropertyObject } from '../shared/model/property';
import type { PropTarget, SeqEditOp } from '../shared/ops/seq-edit-op';
import { getStepType, stepTypes } from '../shared/steps/registry';
import '../shared/steps/builtins/index';
import type { SeqDocStore } from '../shared/store/doc-store';
import type { McpReviewStore } from './mcp-review';

export interface StafMcpServerDeps {
  store: SeqDocStore;
  review: McpReviewStore;
  getActiveView?: () => { docId: string | null; sequence?: string | null };
  runSequence?: (docId: string, sequence: string) => Promise<unknown>;
  onStatusChange?: (status: McpServerStatus) => void;
}

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 50490;
const MAX_LOG = 50;

function groupArray(seq: { setup: StepDoc[]; main: StepDoc[]; cleanup: StepDoc[] }, group: StepGroupName): StepDoc[] {
  return group === 'Setup' ? seq.setup : group === 'Cleanup' ? seq.cleanup : seq.main;
}

function propTarget(scope: 'Locals' | 'Parameters' | 'FileGlobals', sequence: string): PropTarget {
  if (scope === 'FileGlobals') return { tree: 'fileGlobals' };
  if (scope === 'Parameters') return { tree: 'parameters', seq: sequence };
  return { tree: 'locals', seq: sequence };
}

function readVarContainer(
  doc: ReturnType<SeqDocStore['get']>,
  seq: ReturnType<SeqDocStore['get']>['sequences'][number],
  scope: 'Locals' | 'Parameters' | 'FileGlobals',
): PropertyObject {
  if (scope === 'FileGlobals') return doc.fileGlobals;
  if (scope === 'Parameters') return seq.parameters;
  return seq.locals;
}

function summarizeProps(p: PropertyObject | undefined): Record<string, unknown> {
  if (!p?.fields) return {};
  const out: Record<string, unknown> = {};
  for (const f of p.fields) {
    if (f.kind === 'Container') out[f.name] = summarizeProps(f);
    else if (f.kind === 'Array') out[f.name] = `[Array(${f.elements?.length ?? 0})]`;
    else out[f.name] = typeof f.value === 'bigint' ? f.value.toString() : f.value;
  }
  return out;
}

function readBodyJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (!chunks.length) { resolve(undefined); return; }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function writeJson(res: ServerResponse, code: number, payload: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function okText(obj: unknown) {
  return {
    content: [{
      type: 'text' as const,
      text: JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2),
    }],
  };
}

function errText(msg: string) {
  return {
    content: [{ type: 'text' as const, text: msg }],
    isError: true,
  };
}

export class StafMcpServer {
  private server: Server | null = null;
  private port = DEFAULT_PORT;
  private allowRun = false;
  private token = '';
  private recentCalls: McpToolCallLog[] = [];
  private nextLogId = 1;
  private lastError?: string;

  constructor(private readonly deps: StafMcpServerDeps) {
    deps.review.onChange(() => this.emitStatus());
  }

  getStatus(): McpServerStatus {
    return {
      running: this.server !== null,
      host: DEFAULT_HOST,
      port: this.port,
      url: `http://${DEFAULT_HOST}:${this.port}/mcp`,
      allowRun: this.allowRun,
      hasToken: Boolean(this.token),
      pendingCount: this.deps.review.count(),
      recentCalls: [...this.recentCalls],
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  private emitStatus(): void {
    this.deps.onStatusChange?.(this.getStatus());
  }

  private logCall(tool: string, summary: string, ok: boolean): void {
    this.recentCalls.unshift({
      id: `log-${this.nextLogId++}`,
      tool,
      summary,
      ok,
      timestamp: new Date().toISOString(),
    });
    if (this.recentCalls.length > MAX_LOG) this.recentCalls.length = MAX_LOG;
    this.emitStatus();
  }

  private resolveTarget(docId?: string, sequence?: string): { docId: string; sequence: string } {
    const view = this.deps.getActiveView?.();
    const ids = this.deps.store.ids();
    const resolvedDocId = docId || view?.docId || ids[0];
    if (!resolvedDocId) throw new Error('No sequence file is currently open in STAF Sequencer.');
    const doc = this.deps.store.get(resolvedDocId);
    const resolvedSeq = sequence || (view?.docId === resolvedDocId ? view?.sequence : undefined) || doc.sequences[0]?.name;
    if (!resolvedSeq || !doc.sequences.some((s) => s.name === resolvedSeq)) {
      throw new Error(`Sequence "${resolvedSeq ?? ''}" not found in ${resolvedDocId}.`);
    }
    return { docId: resolvedDocId, sequence: resolvedSeq };
  }

  private findStep(
    doc: ReturnType<SeqDocStore['get']>,
    sequence: string,
    group: StepGroupName | undefined,
    stepRef: string,
  ): { group: StepGroupName; index: number; step: StepDoc } {
    const seq = doc.sequences.find((s) => s.name === sequence);
    if (!seq) throw new Error(`Sequence "${sequence}" not found.`);
    const groups: StepGroupName[] = group ? [group] : ['Main', 'Setup', 'Cleanup'];
    for (const g of groups) {
      const arr = groupArray(seq, g);
      const byId = arr.findIndex((s) => s.id === stepRef);
      if (byId >= 0) return { group: g, index: byId, step: arr[byId] };
      const byName = arr.findIndex((s) => s.name.toLowerCase() === stepRef.toLowerCase());
      if (byName >= 0) return { group: g, index: byName, step: arr[byName] };
    }
    throw new Error(`Step "${stepRef}" not found in "${sequence}".`);
  }

  private buildMcpInstance(): McpServer {
    const mcp = new McpServer({
      name: 'staf-sequencer',
      version: '0.6.0',
    });

    const wrap = <T extends Record<string, unknown>>(
      toolName: string,
      fn: (args: T) => Promise<{ result: unknown; summary: string }>,
    ) => async (args: T) => {
      try {
        const { result, summary } = await fn(args);
        this.logCall(toolName, summary, true);
        return okText(result);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        this.logCall(toolName, msg, false);
        return errText(msg);
      }
    };

    // 1. staf_list_open_files
    mcp.tool(
      'staf_list_open_files',
      'List sequence files currently open in STAF Sequencer, including docId, path, sequences, and dirty status.',
      {},
      wrap('staf_list_open_files', async () => {
        const active = this.deps.getActiveView?.();
        const files = this.deps.store.ids().map((id) => {
          const d = this.deps.store.get(id);
          return {
            docId: id,
            path: this.deps.store.pathOf(id),
            dirty: this.deps.store.isDirty(id),
            locked: this.deps.store.isLocked(id),
            active: active?.docId === id,
            sequences: d.sequences.map((s) => ({
              name: s.name,
              kind: s.kind,
              stepCounts: { Setup: s.setup.length, Main: s.main.length, Cleanup: s.cleanup.length },
            })),
          };
        });
        return { result: { files }, summary: `${files.length} open file(s)` };
      }),
    );

    // 2. staf_read_sequence
    mcp.tool(
      'staf_read_sequence',
      'Read all steps (Setup, Main, Cleanup) and variables of a sequence.',
      {
        docId: z.string().optional().describe('Document ID (default: active open file).'),
        sequence: z.string().optional().describe('Sequence name (default: active sequence).'),
      },
      wrap('staf_read_sequence', async (args: { docId?: string; sequence?: string }) => {
        const t = this.resolveTarget(args.docId, args.sequence);
        const doc = this.deps.store.get(t.docId);
        const seq = doc.sequences.find((s) => s.name === t.sequence)!;
        const mapStep = (s: StepDoc, i: number) => ({
          index: i,
          id: s.id,
          name: s.name,
          type: s.type,
          adapter: s.adapter,
          runMode: s.settings.runMode,
          comment: s.comment,
        });
        return {
          summary: `Read ${t.sequence}`,
          result: {
            docId: t.docId,
            sequence: t.sequence,
            setup: seq.setup.map(mapStep),
            main: seq.main.map(mapStep),
            cleanup: seq.cleanup.map(mapStep),
            locals: summarizeProps(seq.locals),
            parameters: summarizeProps(seq.parameters),
            fileGlobals: summarizeProps(doc.fileGlobals),
          },
        };
      }),
    );

    // 3. staf_get_step
    mcp.tool(
      'staf_get_step',
      'Get full details, properties, settings, and module configuration of a step by name or ID.',
      {
        docId: z.string().optional(),
        sequence: z.string().optional(),
        group: z.enum(['Setup', 'Main', 'Cleanup']).optional(),
        step: z.string().describe('Step name or ID.'),
      },
      wrap('staf_get_step', async (args: { docId?: string; sequence?: string; group?: StepGroupName; step: string }) => {
        const t = this.resolveTarget(args.docId, args.sequence);
        const doc = this.deps.store.get(t.docId);
        const hit = this.findStep(doc, t.sequence, args.group, args.step);
        return {
          summary: `Read step "${hit.step.name}"`,
          result: {
            docId: t.docId,
            sequence: t.sequence,
            group: hit.group,
            index: hit.index,
            step: {
              id: hit.step.id,
              name: hit.step.name,
              type: hit.step.type,
              adapter: hit.step.adapter,
              comment: hit.step.comment,
              settings: hit.step.settings,
              module: hit.step.module,
              props: summarizeProps(hit.step.props),
            },
          },
        };
      }),
    );

    // 4. staf_list_step_types
    mcp.tool(
      'staf_list_step_types',
      'List available step types in STAF Sequencer, optionally filtered by category.',
      {
        category: z.string().optional(),
      },
      wrap('staf_list_step_types', async (args: { category?: string }) => {
        const q = args.category?.trim().toLowerCase();
        const all = stepTypes()
          .filter((d) => !q || d.category.toLowerCase().includes(q))
          .map((d) => ({ type: d.type, displayName: d.displayName, category: d.category, description: d.description ?? '' }));
        return { result: { count: all.length, types: all }, summary: `${all.length} step type(s)` };
      }),
    );

    // 5. staf_add_step
    mcp.tool(
      'staf_add_step',
      'Add a new step to an open sequence. Marked as pending (+) for engineer Accept/Reject review in the UI.',
      {
        docId: z.string().optional(),
        sequence: z.string().optional(),
        group: z.enum(['Setup', 'Main', 'Cleanup']).optional(),
        type: z.string().describe('Step type ID (e.g. NumericLimitTest, PassFailTest, Label, STAF_UdsRequest, STAF_FC_hal_psu_set).'),
        name: z.string().describe('Step display name.'),
        index: z.number().int().min(0).optional(),
        after: z.string().optional().describe('Insert immediately after this step name or ID.'),
        adapter: z.string().optional(),
        props: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      },
      wrap('staf_add_step', async (args: {
        docId?: string;
        sequence?: string;
        group?: StepGroupName;
        type: string;
        name: string;
        index?: number;
        after?: string;
        adapter?: string;
        props?: Record<string, string | number | boolean>;
        settings?: Record<string, unknown>;
      }) => {
        const t = this.resolveTarget(args.docId, args.sequence);
        const doc = this.deps.store.get(t.docId);
        const seq = doc.sequences.find((s) => s.name === t.sequence)!;
        const group: StepGroupName = args.group ?? 'Main';
        const arr = groupArray(seq, group);
        const def = getStepType(args.type);
        if (!def) throw new Error(`Unknown step type "${args.type}". Call staf_list_step_types first.`);

        const step = def.create(args.name);
        if (args.adapter) step.adapter = args.adapter;
        if (args.props) {
          for (const [k, v] of Object.entries(args.props)) {
            const parts = k.split('.');
            let cur: PropertyObject | undefined = step.props;
            for (let i = 0; i < parts.length - 1; i++) {
              cur = cur ? field(cur, parts[i]) : undefined;
            }
            const leaf = cur ? field(cur, parts[parts.length - 1]) : undefined;
            if (leaf) leaf.value = v;
          }
        }
        if (args.settings) {
          Object.assign(step.settings, args.settings as Partial<StepSettings>);
        }

        let insertAt = arr.length;
        if (args.after) {
          const hit = this.findStep(doc, t.sequence, group, args.after);
          insertAt = hit.index + 1;
        } else if (args.index !== undefined) {
          insertAt = Math.max(0, Math.min(args.index, arr.length));
        }

        this.deps.store.apply(t.docId, [{
          op: 'insertSteps',
          seq: t.sequence,
          group,
          index: insertAt,
          steps: [step],
        }], { label: `MCP add step: ${step.name}`, source: 'agent' });

        const change = this.deps.review.recordStepAdded(
          t.docId,
          t.sequence,
          group,
          step,
          `Added ${args.type} "${step.name}" in ${group}[${insertAt}]`,
        );
        return {
          summary: `Added "${step.name}" (${args.type})`,
          result: { stepId: step.id, name: step.name, group, index: insertAt, pendingChangeId: change.id },
        };
      }),
    );

    // 6. staf_update_step
    mcp.tool(
      'staf_update_step',
      'Modify a step name, properties, or settings. Marked as pending (~) with delta summary for engineer Accept/Reject review.',
      {
        docId: z.string().optional(),
        sequence: z.string().optional(),
        group: z.enum(['Setup', 'Main', 'Cleanup']).optional(),
        step: z.string().describe('Step name or ID.'),
        name: z.string().optional(),
        props: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      },
      wrap('staf_update_step', async (args: {
        docId?: string;
        sequence?: string;
        group?: StepGroupName;
        step: string;
        name?: string;
        props?: Record<string, string | number | boolean>;
        settings?: Record<string, unknown>;
      }) => {
        const t = this.resolveTarget(args.docId, args.sequence);
        const doc = this.deps.store.get(t.docId);
        const hit = this.findStep(doc, t.sequence, args.group, args.step);
        const beforeStep = structuredClone(hit.step);
        const ops: SeqEditOp[] = [];
        const deltas: string[] = [];

        if (args.name && args.name !== hit.step.name) {
          ops.push({ op: 'renameStep', stepId: hit.step.id, name: args.name });
          deltas.push(`Name: "${hit.step.name}" → "${args.name}"`);
        }
        if (args.props) {
          for (const [path, val] of Object.entries(args.props)) {
            const parts = path.split('.');
            let cur: PropertyObject | undefined = hit.step.props;
            for (let i = 0; i < parts.length - 1; i++) cur = cur ? field(cur, parts[i]) : undefined;
            const leaf = cur ? field(cur, parts[parts.length - 1]) : undefined;
            const oldVal = leaf?.value;
            if (leaf) {
              ops.push({ op: 'setValue', target: { tree: 'step', stepId: hit.step.id }, path, value: val });
              deltas.push(`${path}: ${String(oldVal)} → ${String(val)}`);
            } else {
              const parentPath = parts.slice(0, -1).join('.');
              const leafName = parts[parts.length - 1];
              const propObj = typeof val === 'number' ? num(leafName, val) : typeof val === 'boolean' ? bool(leafName, val) : str(leafName, val);
              ops.push({ op: 'insertProperty', target: { tree: 'step', stepId: hit.step.id }, parentPath, prop: propObj });
              deltas.push(`${path}: (new) → ${String(val)}`);
            }
          }
        }
        if (args.settings) {
          ops.push({ op: 'setStepSettings', stepId: hit.step.id, settings: args.settings as Partial<StepSettings> });
          deltas.push(`settings(${Object.keys(args.settings).join(', ')})`);
        }
        if (!ops.length) throw new Error('No changes specified.');

        this.deps.store.apply(t.docId, ops, { label: `MCP update step: ${hit.step.name}`, source: 'agent' });
        const afterHit = this.findStep(this.deps.store.get(t.docId), t.sequence, hit.group, hit.step.id);
        const summary = deltas.join(', ');
        const change = this.deps.review.recordStepModified(t.docId, t.sequence, hit.group, beforeStep, afterHit.step, summary);
        return {
          summary: `Updated "${afterHit.step.name}": ${summary}`,
          result: { stepId: afterHit.step.id, name: afterHit.step.name, summary, pendingChangeId: change.id },
        };
      }),
    );

    // 7. staf_delete_step
    mcp.tool(
      'staf_delete_step',
      'Delete a step from an open sequence. Shown as a pending (-) ghost row for engineer Confirm/Restore review.',
      {
        docId: z.string().optional(),
        sequence: z.string().optional(),
        group: z.enum(['Setup', 'Main', 'Cleanup']).optional(),
        step: z.string().describe('Step name or ID.'),
      },
      wrap('staf_delete_step', async (args: { docId?: string; sequence?: string; group?: StepGroupName; step: string }) => {
        const t = this.resolveTarget(args.docId, args.sequence);
        const doc = this.deps.store.get(t.docId);
        const hit = this.findStep(doc, t.sequence, args.group, args.step);
        const beforeStep = structuredClone(hit.step);

        this.deps.store.apply(t.docId, [{ op: 'deleteSteps', stepIds: [hit.step.id] }], {
          label: `MCP delete step: ${hit.step.name}`,
          source: 'agent',
        });

        const change = this.deps.review.recordStepRemoved(
          t.docId,
          t.sequence,
          hit.group,
          beforeStep,
          hit.index,
          `Removed "${beforeStep.name}" from ${hit.group}[${hit.index}]`,
        );
        return {
          summary: `Removed "${beforeStep.name}"`,
          result: { stepId: beforeStep.id, name: beforeStep.name, pendingChangeId: change?.id ?? null },
        };
      }),
    );

    // 8. staf_set_variable
    mcp.tool(
      'staf_set_variable',
      'Create or update a variable in Locals, Parameters, or FileGlobals. Marked pending for engineer Accept/Reject review.',
      {
        docId: z.string().optional(),
        sequence: z.string().optional(),
        scope: z.enum(['Locals', 'Parameters', 'FileGlobals']).default('Locals'),
        name: z.string(),
        kind: z.enum(['Number', 'String', 'Boolean']),
        value: z.union([z.number(), z.string(), z.boolean()]),
      },
      wrap('staf_set_variable', async (args: {
        docId?: string;
        sequence?: string;
        scope: 'Locals' | 'Parameters' | 'FileGlobals';
        name: string;
        kind: 'Number' | 'String' | 'Boolean';
        value: number | string | boolean;
      }) => {
        const t = this.resolveTarget(args.docId, args.sequence);
        const doc = this.deps.store.get(t.docId);
        const seq = doc.sequences.find((s) => s.name === t.sequence)!;
        const container = readVarContainer(doc, seq, args.scope);
        const existing = field(container, args.name);
        const beforeProp = existing ? clone(existing) : null;
        const target = propTarget(args.scope, t.sequence);

        const nextProp: PropertyObject = args.kind === 'Number'
          ? num(args.name, Number(args.value))
          : args.kind === 'Boolean'
            ? bool(args.name, Boolean(args.value))
            : str(args.name, String(args.value));

        const op: SeqEditOp = existing
          ? { op: 'replaceProperty', target, path: args.name, prop: nextProp }
          : { op: 'insertProperty', target, parentPath: '', prop: nextProp };

        this.deps.store.apply(t.docId, [op], {
          label: `MCP set ${args.scope}.${args.name}`,
          source: 'agent',
        });

        const summary = beforeProp
          ? `${args.scope}.${args.name}: ${String(beforeProp.value)} → ${String(nextProp.value)}`
          : `${args.scope}.${args.name} = ${String(nextProp.value)}`;

        const change = this.deps.review.recordVariableChange(
          t.docId,
          t.sequence,
          args.scope,
          args.name,
          beforeProp,
          nextProp,
          summary,
        );
        return {
          summary,
          result: { scope: args.scope, name: args.name, value: nextProp.value, pendingChangeId: change?.id ?? null },
        };
      }),
    );

    // 9. staf_list_pending_changes
    mcp.tool(
      'staf_list_pending_changes',
      'List all pending (+/-/~) edits awaiting engineer Accept/Reject review.',
      { docId: z.string().optional() },
      wrap('staf_list_pending_changes', async (args: { docId?: string }) => {
        const pending = this.deps.review.list(args.docId);
        return { result: { count: pending.length, pending }, summary: `${pending.length} pending change(s)` };
      }),
    );

    // 10. staf_run_sequence
    mcp.tool(
      'staf_run_sequence',
      'Run a sequence in STAF Sequencer (only when "Allow Sequence Execution" is enabled in the MCP Server dialog).',
      {
        docId: z.string().optional(),
        sequence: z.string().optional(),
      },
      wrap('staf_run_sequence', async (args: { docId?: string; sequence?: string }) => {
        if (!this.allowRun) {
          throw new Error('Sequence execution is disabled in STAF MCP Server settings. Enable "Allow Sequence Execution" to run tests via MCP.');
        }
        if (!this.deps.runSequence) {
          throw new Error('No execution engine runner is attached to the MCP Server.');
        }
        const t = this.resolveTarget(args.docId, args.sequence);
        const result = await this.deps.runSequence(t.docId, t.sequence);
        return { result, summary: `Ran ${t.sequence}` };
      }),
    );

    return mcp;
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const urlPath = (req.url ?? '/').split('?')[0];

    if (urlPath === '/health' && req.method === 'GET') {
      writeJson(res, 200, {
        ok: true,
        name: 'staf-sequencer-mcp',
        host: DEFAULT_HOST,
        port: this.port,
        pendingCount: this.deps.review.count(),
      });
      return;
    }

    if (urlPath !== '/mcp') {
      writeJson(res, 404, { error: 'Not found. Use POST /mcp or GET /health.' });
      return;
    }

    if (this.token) {
      const auth = req.headers.authorization ?? '';
      if (auth !== `Bearer ${this.token}`) {
        writeJson(res, 401, { error: 'Unauthorized: invalid or missing Bearer token.' });
        return;
      }
    }

    let parsedBody: unknown;
    if (req.method === 'POST') {
      try {
        parsedBody = await readBodyJson(req);
      } catch {
        writeJson(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error: invalid JSON.' }, id: null });
        return;
      }
    }

    const mcp = this.buildMcpInstance();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (e) {
      if (!res.headersSent) {
        writeJson(res, 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: e instanceof Error ? e.message : String(e) },
          id: null,
        });
      }
    }
  }

  async start(opts: McpStartOptions = {}): Promise<McpServerStatus> {
    if (this.server) await this.stop();
    const requestedPort = opts.port !== undefined ? opts.port : DEFAULT_PORT;
    this.allowRun = Boolean(opts.allowRun);
    this.token = (opts.token ?? '').trim();
    this.lastError = undefined;

    await new Promise<void>((resolve, reject) => {
      const srv = createServer((req, res) => { void this.handleRequest(req, res); });
      srv.once('error', (err) => {
        this.lastError = err.message;
        reject(err);
      });
      srv.listen(requestedPort, DEFAULT_HOST, () => {
        const addr = srv.address();
        this.port = typeof addr === 'object' && addr ? addr.port : requestedPort;
        this.server = srv;
        resolve();
      });
    });

    this.emitStatus();
    return this.getStatus();
  }

  async stop(): Promise<McpServerStatus> {
    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    this.emitStatus();
    return this.getStatus();
  }
}
