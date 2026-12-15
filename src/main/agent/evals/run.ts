// The shared agent evals (Task 65) against SequencerBackend: the add-on's eval sets (teststand-read, teststand-edit)
// and STAF Sequencer's run set, on PSU_EOL.seq built in memory and run by the real engine in process.
//
// Two modes:
//  - replay (default, no network): each case's tool calls are replayed from evals/agent/replay.json through the
//    real tools. It checks that the backend serves the facts an answer needs (the case's regexes against the tool
//    output, or the replay's own `facts`) and that edits leave the file as `verify` expects, then Undo all.
//  - live (a gateway token exists): the real harness and model answer each question; the answer and the file are
//    checked the add-on's way (evals/run-evals.mjs).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { EngineEvent } from '../../../engine/contracts';
import { Engine } from '../../../engine/executor';
import { SeqDocStore } from '../../../shared/store/doc-store';
import { SequencerBackend } from '../backend-sequencer';
import type { EngineLike } from '../backend/engine';
import { createHarness, type AgentSdk } from '../harness';
import { makeTestStandServer, type ToolSdk } from '../tools';
import { benchStation, psuEol, PSU_EOL_PATH } from './psu-eol';

export interface Verify { op: string; args?: Record<string, unknown>; must?: string[]; mustNot?: string[] }
export interface EvalCase { id: string; q: string; must?: string[]; mustNot?: string[]; verify?: Verify[]; autoConfirm?: boolean; note?: string }
export interface EvalSet { name: string; file?: string; note?: string; cases: EvalCase[] }
export interface ReplayCase {
  calls: { tool: string; input?: Record<string, unknown> }[];
  /** Regexes the tool output must hold, when the case's own `must` is about wording the model writes. */
  facts?: string[];
}
export type Replay = Record<string, ReplayCase>;
export interface CaseResult { id: string; pass: boolean; failed: string[]; tools: string[]; ms: number; answer?: string }
export interface LiveOptions { gatewayUrl: string; token: string; model?: string; loadSdk: () => Promise<AgentSdk>; log?: (s: string) => void }

/** The real engine in this process, as the backend's EngineLike. */
export function inProcessEngine(station = benchStation()): EngineLike {
  const subs = new Set<(e: EngineEvent) => void>();
  const engine = new Engine({ emit: (e) => { for (const s of subs) s(e); }, station });
  return {
    send: (req) => void engine.handle(req),
    on: (cb) => { subs.add(cb); return () => subs.delete(cb); },
  };
}

export function bench() {
  const store = new SeqDocStore();
  const docId = store.open(psuEol(), PSU_EOL_PATH);
  let station = benchStation();
  const backend = new SequencerBackend({ store, station: () => station, setStation: (s) => (station = s), engine: inProcessEngine(station), engineTimeoutMs: 5000, version: 'eval' });
  backend.setView({ docId, sequence: 'MainSequence', group: 'Main', stepIds: [] });
  return { store, docId, backend };
}

type FakeTool = { name: string; handler: (a: unknown) => Promise<{ content: { text: string }[]; isError?: boolean }> };
const fakeSdk: ToolSdk = { tool: (name, _d, _s, handler) => ({ name, handler }), createSdkMcpServer: (o) => o };
const CONFIRM = new Set(['ts_run', 'ts_run_control', 'ts_save', 'ts_set_station_option', 'ts_new_file']);

const check = (text: string, must: string[] = [], mustNot: string[] = [], where = '') => {
  const failed: string[] = [];
  for (const re of must) if (!new RegExp(re, 'i').test(text)) failed.push(`${where}missing /${re}/`);
  for (const re of mustNot) if (new RegExp(re, 'i').test(text)) failed.push(`${where}has /${re}/`);
  return failed;
};

async function snapshot(b: SequencerBackend): Promise<string> {
  const f = await b.request('file.read', {});
  delete f.modified;
  const m = await b.request('model.get', {});
  return JSON.stringify({ f, option: m.option, path: m.path });
}

/** Runs one set. Replay when `replay` is given, else live. Stops when a case leaves the file changed. */
export async function runSet(set: EvalSet, opts: { replay?: Replay; live?: LiveOptions; only?: Set<string> }): Promise<CaseResult[]> {
  const { backend } = bench();
  const baseline = await snapshot(backend);
  const results: CaseResult[] = [];
  for (const c of set.cases) {
    if (opts.only && !opts.only.has(c.id)) continue;
    const t0 = Date.now();
    const failed: string[] = [];
    const tools: string[] = [];
    let answer: string | undefined;
    let undo: () => Promise<{ ok?: boolean; message?: string } | void>;
    if (opts.live) {
      const live = opts.live;
      let text = '';
      const harness = createHarness({
        loadSdk: live.loadSdk,
        backend,
        auth: { idToken: async () => live.token },
        config: { gatewayUrl: live.gatewayUrl },
        dataDir: mkdtempSync(path.join(tmpdir(), 'sq-evals-')),
        ...(live.model ? { model: live.model } : {}),
        log: live.log,
        onEvent: (ev) => {
          if (ev.type === 'assistant-text') text += (text ? '\n' : '') + ev.text;
          if (ev.type === 'tool') tools.push(ev.name);
          if (ev.type === 'confirm') setTimeout(() => harness.answer(ev.id, !!c.autoConfirm), 50);
        },
      });
      await harness.send(c.q);
      answer = text;
      failed.push(...check(text, c.must, c.mustNot));
      undo = () => harness.undo();
    } else {
      const script = opts.replay?.[c.id];
      if (!script) { results.push({ id: c.id, pass: false, failed: ['no replay script'], tools, ms: 0 }); continue; }
      let changeId: string | null = null;
      const changes = { ensure: async () => (changeId ??= (await backend.request('change.begin', {})).changeId as string) };
      const server = makeTestStandServer({ sdk: fakeSdk, z, backend, changes, pollMs: 20 }) as { tools: FakeTool[] };
      let facts = '';
      for (const call of script.calls) {
        if (CONFIRM.has(call.tool) && !c.autoConfirm) continue; // the engineer said no
        const t = server.tools.find((x) => x.name === call.tool);
        if (!t) { failed.push(`unknown tool ${call.tool}`); continue; }
        tools.push(call.tool);
        const r = await t.handler(call.input ?? {});
        // Compact JSON, so a fact's regex does not depend on the tools' pretty-printing.
        const out = r.content[0]?.text ?? '';
        let compact = out;
        try { compact = JSON.stringify(JSON.parse(out)); } catch { /* a sentence */ }
        facts += `\n${compact}`;
        if (r.isError) failed.push(`${call.tool} refused: ${r.content[0]?.text}`);
      }
      answer = facts;
      failed.push(...check(facts, script.facts ?? c.must, script.facts ? [] : c.mustNot, 'facts '));
      undo = async () => {
        if (!changeId) return;
        const r = await backend.request('change.undo', { changeId });
        return { ok: !!r.undone || !!r.closed };
      };
    }
    for (const v of c.verify ?? []) {
      let got: string;
      try {
        got = JSON.stringify(await backend.request(v.op, v.args ?? {}));
      } catch (e) {
        failed.push(`${v.op} refused: ${(e as Error).message}`);
        continue;
      }
      failed.push(...check(got, v.must, v.mustNot, `${v.op} `));
    }
    // Let a run the case started end before the next case edits the file.
    for (let i = 0; i < 100 && ((await backend.request('context.get', {})).file?.executing); i++) await new Promise((r) => setTimeout(r, 50));
    let u: { ok?: boolean; message?: string } | void;
    try { u = await undo(); } catch (e) { u = { ok: false, message: (e as Error).message }; }
    if (u && u.ok === false) failed.push(`undo failed: ${u.message ?? ''}`);
    const restored = (await snapshot(backend)) === baseline;
    if (!restored) failed.push('the file is not back as it was after Undo all');
    results.push({ id: c.id, pass: failed.length === 0, failed, tools, ms: Date.now() - t0, answer });
    if (!restored) break;
  }
  backend.dispose();
  return results;
}
