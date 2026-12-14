// Test Sequencer LabFlow host (Tasks 37 and 38). Runs LabFlow's engine and VI importer in a separate Node process
// so a program that hangs or crashes costs a host restart, never the sequence engine. Bundled by build.mjs with
// rolldown; `labflow/...` resolves to the LabFlow app's src folder (adapterSettings().labflowRoot or SQ_LABFLOW_ROOT).
//
// Requests (length-prefixed JSON over stdio, see hosts/common/protocol.mjs):
//   importVi       { path }                         .vi bytes through LabFlow's VI reader and translator
//   importDecoded  { vis: DecodedVi[] }             decoded VIs (main VI first, then its subVIs)
//   runProgram     { path | program, inputs, timeoutMs? }   inputs and outputs keyed by panel label
//   describe       { path | program }               panel items and connector, for the Module tab
//   bridgeCall     { resource, token, vi, inputs }  LabVIEW Runtime through the LabVIEW bridge gateway (route 2)
//   scpi.open | scpi.write | scpi.query | scpi.read | scpi.clear | scpi.close   instrument sessions (Task 38 SCPI
//                  adapter) on LabFlow's session pool: TCPIP SOCKET, VXI-11, HiSLIP, USBTMC, serial
//
// LabVIEW is a trademark of National Instruments.
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { serve, toWire, fromWire } from '../common/protocol.mjs';
import { createEngineServer } from 'labflow/engine/server';
import { hostDeps } from 'labflow/engine/host-deps';
import type { EngineEvent } from 'labflow/engine/contracts';
import { connectorIds, loadFunctionMap, programName, translateDecoded, translateVi, type DecodedVi } from 'labflow/interop/index';
import { parseProgram } from 'labflow/shared/model/schema';
import { subprogramPaths } from 'labflow/shared/help/examples';
import type { PanelItem, ProgramDoc } from 'labflow/shared/model/types';
import type { DataType } from 'labflow/shared/types/datatype';
import { LvBridgeClient } from 'labflow/io/lvbridge';
import { SessionPool } from 'labflow/io/session-pool';

type Docs = Record<string, ProgramDoc>;
interface Loaded { root: string; docs: Docs; warnings: string[] }

const IMPORT_ROOT = '/imported';
const imported = new Map<string, Loaded>();   // by import id
let importSeq = 0;
let runSeq = 0;

const finished = new Map<string, (e: Extract<EngineEvent, { t: 'finished' }>) => void>();
const server = createEngineServer((e: EngineEvent) => {
  if (e.t === 'finished') finished.get(e.runId)?.(e);
}, hostDeps());

// ---- loading -----------------------------------------------------------------------------------------------

async function loadLfp(path: string): Promise<Loaded> {
  const docs: Docs = {};
  const warnings: string[] = [];
  const visit = async (abs: string): Promise<void> => {
    if (docs[abs]) return;
    const parsed = parseProgram(await readFile(abs, 'utf8'));
    if (!parsed.ok) throw new Error(`${abs}: ${parsed.error}`);
    docs[abs] = parsed.doc;
    for (const sub of subprogramPaths(parsed.doc)) {
      const subAbs = isAbsolute(sub) ? sub : resolve(dirname(abs), sub);
      try { await visit(subAbs); } catch (e) { warnings.push((e as Error).message); }
    }
  };
  const root = resolve(path);
  await visit(root);
  return { root, docs, warnings };
}

function translateAll(vis: DecodedVi[]): Loaded {
  const map = loadFunctionMap();
  const base = `${IMPORT_ROOT}/${++importSeq}`;
  const files = new Map(vis.map((vi) => [programName(vi.name).toLowerCase(), `${programName(vi.name)}.lfp`]));
  const conns = new Map(vis.map((vi) => [`${programName(vi.name)}.lfp`, connectorIds(vi)]));
  const docs: Docs = {};
  const warnings: string[] = [];
  for (const vi of vis) {
    const r = translateDecoded(vi, {
      map,
      resolveSubVi: (name) => files.get(programName(name).toLowerCase()) ?? null,
      connectorOf: (p) => conns.get(p),
    });
    docs[`${base}/${programName(vi.name)}.lfp`] = r.program;
    warnings.push(...r.report.warnings, ...r.report.unmapped.map((u) => `${vi.name}: ${u.name} has no LabFlow equivalent (${u.count} use${u.count === 1 ? '' : 's'}).`));
  }
  return { root: `${base}/${programName(vis[0].name)}.lfp`, docs, warnings };
}

async function program(params: { path?: string; program?: string }): Promise<Loaded> {
  if (params.program) {
    const l = imported.get(params.program);
    if (!l) throw new Error(`The imported program ${params.program} is no longer loaded.`);
    return l;
  }
  if (!params.path) throw new Error('No program or VI path.');
  if (/\.(vi|vit|vim|ctl)$/i.test(params.path)) {
    const bytes = new Uint8Array(await readFile(params.path));
    const r = translateVi(bytes, { map: loadFunctionMap(), resolveSubVi: () => null });
    const root = `${IMPORT_ROOT}/${++importSeq}/${programName(params.path.split(/[\\/]/).pop() ?? 'VI')}.lfp`;
    return { root, docs: { [root]: r.program }, warnings: r.report.warnings };
  }
  return loadLfp(params.path);
}

// ---- values: TestStand containers <-> LabFlow clusters -------------------------------------------------------

function coerce(t: DataType, v: unknown): unknown {
  switch (t.k) {
    case 'f64': return typeof v === 'bigint' ? Number(v) : Number(v ?? 0);
    case 'i32': case 'u32': case 'u8': case 'i16': case 'u16': return Math.trunc(Number(v ?? 0));
    case 'i64': return typeof v === 'bigint' ? v : BigInt(Math.trunc(Number(v ?? 0)));
    case 'bool': return Boolean(v);
    case 'string': case 'path': return v == null ? '' : String(v);
    case 'array': return Array.isArray(v) ? v.map((x) => coerce(t.of, x)) : [];
    case 'enum': return typeof v === 'string' ? Math.max(0, t.items.indexOf(v)) : Math.trunc(Number(v ?? 0));
    case 'record': {
      // NI rule: cluster elements match container fields by name; unmatched elements take the field at the same position.
      const src = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
      const keys = Object.keys(src);
      const out: Record<string, unknown> = {};
      t.fields.forEach((f, i) => {
        const byName = keys.find((k) => k === f.name) ?? keys.find((k) => k.toLowerCase() === f.name.toLowerCase());
        const x = byName !== undefined ? src[byName] : Array.isArray(v) ? v[i] : src[keys[i]];
        out[f.name] = coerce(f.type, x);
      });
      return out;
    }
    case 'error': {
      const src = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
      return { status: Boolean(src.status ?? src.Status), code: Math.trunc(Number(src.code ?? src.Code ?? 0)), source: String(src.source ?? src.Source ?? src.Msg ?? '') };
    }
    default: return v;
  }
}

function byLabel(items: PanelItem[], label: string): PanelItem | undefined {
  return items.find((i) => i.label === label) ?? items.find((i) => i.id === label) ?? items.find((i) => i.label.toLowerCase() === label.toLowerCase());
}

function describeDoc(l: Loaded) {
  const doc = l.docs[l.root];
  const item = (id: string) => doc.panel.items.find((i) => i.id === id);
  const port = (i: PanelItem | undefined) => (i ? { id: i.id, label: i.label, type: i.type, value: i.value } : null);
  return {
    root: l.root,
    name: doc.name,
    inputs: (doc.connector.inputs.length ? doc.connector.inputs.map(item) : doc.panel.items.filter((i) => i.role === 'control')).map(port).filter(Boolean),
    outputs: (doc.connector.outputs.length ? doc.connector.outputs.map(item) : doc.panel.items.filter((i) => i.role === 'indicator')).map(port).filter(Boolean),
    warnings: l.warnings,
  };
}

async function runProgram(params: { path?: string; program?: string; inputs?: Record<string, unknown>; timeoutMs?: number }) {
  const l = await program(params);
  const doc = l.docs[l.root];
  const controls: Record<string, unknown> = {};
  for (const [label, raw] of Object.entries(params.inputs ?? {})) {
    const item = byLabel(doc.panel.items, label);
    if (!item || item.role !== 'control') throw new Error(`${doc.name} has no control named "${label}".`);
    controls[item.id] = coerce(item.type, fromWire(raw));
  }
  const runId = `sq${++runSeq}`;
  const t0 = performance.now();
  const done = new Promise<Extract<EngineEvent, { t: 'finished' }>>((res) => finished.set(runId, res));
  server.handle({ t: 'run', runId, root: l.root, docs: l.docs, controls: { [l.root]: controls }, aliases: {} });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ev = await (params.timeoutMs ? Promise.race([done, new Promise<never>((_, rej) => {
    timer = setTimeout(() => { server.handle({ t: 'abort', runId }); rej(new Error(`${doc.name} did not finish within ${params.timeoutMs} ms.`)); }, params.timeoutMs);
  })]) : done).finally(() => { clearTimeout(timer); finished.delete(runId); });
  const ms = performance.now() - t0;
  const r = ev.result as { status: string; error?: { message: string; nodeId?: string }; durationMs?: number };
  if (r.status === 'error') throw Object.assign(new Error(`${doc.name}: ${r.error?.message ?? 'the program stopped with an error.'}`), { code: -17000 });
  const values = ev.indicators[l.root] ?? {};
  const outputs: Record<string, unknown> = {};
  for (const item of doc.panel.items) {
    if (item.role !== 'indicator') continue;
    outputs[item.label] = toWire(item.id in values ? values[item.id] : item.value);
  }
  return { status: r.status, outputs, ms, warnings: l.warnings };
}

// ---- route 2: LabVIEW Runtime through the bridge gateway ------------------------------------------------------

const bridges = new Map<string, LvBridgeClient>();
async function bridgeCall(params: { resource: string; token: string; vi: string; inputs?: Record<string, unknown> }) {
  let c = bridges.get(params.resource);
  if (!c || c.closed) {
    c = await LvBridgeClient.connect(params.resource, params.token ?? '');
    bridges.set(params.resource, c);
  }
  const inputs = Object.fromEntries(Object.entries(params.inputs ?? {}).map(([k, v]) => [k, fromWire(v)]));
  const r = await c.call(params.vi, inputs);
  return { outputs: Object.fromEntries(Object.entries(r.outputs).map(([k, v]) => [k, toWire(v)])), error: toWire(r.error) };
}

// ---- instrument sessions for the SCPI adapter ---------------------------------------------------------------

const sessions = new SessionPool({});
let ioAbort = new AbortController();
async function scpi(method: string, p: { id?: string; resource?: string; command?: string; timeoutMs?: number; termination?: string; baud?: number }) {
  const signal = ioAbort.signal;
  switch (method) {
    case 'scpi.open': {
      const id = await sessions.open(String(p.resource), { ...(p.timeoutMs ? { timeoutMs: p.timeoutMs } : {}), ...(p.termination ? { termination: p.termination } : {}), ...(p.baud ? { baud: p.baud } : {}) });
      return { id, ...sessions.info(id) };
    }
    case 'scpi.write': await sessions.write(String(p.id), String(p.command), signal); return null;
    case 'scpi.query': return sessions.query(String(p.id), String(p.command), signal);
    case 'scpi.read': return sessions.read(String(p.id), signal);
    case 'scpi.clear': await sessions.clear(String(p.id), signal); return null;
    case 'scpi.close': await sessions.close(String(p.id)); return null;
    default: throw new Error(`Unknown request ${method}.`);
  }
}

serve(async (method: string, params: Record<string, unknown>) => {
  if (method.startsWith('scpi.')) {
    if (ioAbort.signal.aborted) ioAbort = new AbortController();
    return scpi(method, params);
  }
  switch (method) {
    case 'importVi': {
      const l = await program({ path: String(params.path) });
      const id = `lfprog:${++importSeq}`;
      imported.set(id, l);
      return { program: id, ...describeDoc(l), docs: l.docs };
    }
    case 'importDecoded': {
      const l = translateAll(params.vis as DecodedVi[]);
      const id = `lfprog:${++importSeq}`;
      imported.set(id, l);
      return { program: id, ...describeDoc(l), docs: l.docs };
    }
    case 'release':
      imported.delete(String(params.program));
      return null;
    case 'describe':
      return describeDoc(await program(params as { path?: string; program?: string }));
    case 'runProgram':
      return runProgram(params as Parameters<typeof runProgram>[0]);
    case 'bridgeCall':
      return bridgeCall(params as Parameters<typeof bridgeCall>[0]);
    default:
      throw new Error(`Unknown request ${method}.`);
  }
});
