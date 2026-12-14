// SCPI adapter (Task 38, ours): ordered writes and queries on a named instrument session. SIM::DMM, SIM::PSU and
// SIM::SCOPE run in process (scpi/sim.ts, copied from LabFlow); every other resource (TCPIP SOCKET, VXI-11, HiSLIP,
// USBTMC, serial) opens on LabFlow's session pool in the LabFlow host, so a stuck driver cannot stall the engine.
//
// ModuleCall fields this adapter reads:
//   path | extra.resource   resource string, or a station alias in StationGlobals.Instruments.<alias> (string)
//   extra.session           session name; steps that share it share the connection for the execution (default: resource)
//   extra.commands          [{ op: 'write' | 'query' | 'read' | 'clear', command?, out?, as? }] in order.
//                           Text in {braces} is an expression: "VOLT {Locals.Volts}". `out` names the parameter that
//                           receives the reply; `as` is 'number' | 'numbers' | 'string' | 'auto' (default: by the target's type)
//   extra.timeoutMs, extra.termination, extra.baud
//   extra.close             true closes the session after the step (default: it stays open until the execution ends)
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall } from '../shared/model/doc';
import { moduleContext, resolveTarget, type HostedAdapter } from './framework';
import { HostPool, hostsDir, nodeCommand, type HostSpec } from './host-client';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { SimInstrument, simModelOf, TimeoutError } from './scpi/sim';

export interface ScpiCommand { op: 'write' | 'query' | 'read' | 'clear'; command?: string; out?: string; as?: 'number' | 'numbers' | 'string' | 'auto' }

export interface ScpiSession {
  resource: string;
  simulated: boolean;
  write(cmd: string, signal?: AbortSignal): Promise<void>;
  query(cmd: string, signal?: AbortSignal): Promise<string>;
  read(signal?: AbortSignal): Promise<string>;
  clear(signal?: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

const pool = new HostPool((): HostSpec => {
  const file = join(hostsDir(), 'labflow-host', 'bin', 'publish', 'host.mjs');
  if (!existsSync(file)) throw new AdapterError('Instrument sessions need the LabFlow host. Run: node scripts/build-hosts.mjs --only labflow');
  const node = nodeCommand();
  return { name: 'instrument host', command: node.command, args: [file], env: node.env, startupTimeoutMs: 30_000 };
});

class SimSession implements ScpiSession {
  simulated = true;
  private inst: SimInstrument;
  constructor(public resource: string, private timeoutMs: number) {
    this.inst = new SimInstrument(simModelOf(resource)!, 1);
  }
  write(cmd: string): Promise<void> { return this.inst.write(cmd); }
  async query(cmd: string): Promise<string> {
    await this.inst.write(cmd);
    return this.read();
  }
  async read(): Promise<string> {
    try {
      return await this.inst.read({ timeoutMs: this.timeoutMs, termination: '\n' });
    } catch (e) {
      if (e instanceof TimeoutError) throw new AdapterError(`${this.resource} sent no reply within ${this.timeoutMs} ms.`, -17502);
      throw e;
    }
  }
  clear(): Promise<void> { return this.inst.clear(); }
  close(): Promise<void> { return this.inst.close(); }
}

class HostSession implements ScpiSession {
  simulated = false;
  constructor(public resource: string, private id: string, private executionId: string) {}
  private req(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return pool.get('io', this.executionId).request(method, { id: this.id, ...params }, { signal, executionId: this.executionId });
  }
  async write(cmd: string, signal?: AbortSignal): Promise<void> { await this.req('scpi.write', { command: cmd }, signal); }
  async query(cmd: string, signal?: AbortSignal): Promise<string> { return String(await this.req('scpi.query', { command: cmd }, signal)); }
  async read(signal?: AbortSignal): Promise<string> { return String(await this.req('scpi.read', {}, signal)); }
  async clear(signal?: AbortSignal): Promise<void> { await this.req('scpi.clear', {}, signal); }
  async close(): Promise<void> {
    const h = pool.peek('io');
    if (h?.alive) await h.request('scpi.close', { id: this.id }).catch(() => {});
  }
}

/** Replaces {expr} with the expression's value. "{{" and "}}" are literal braces. */
export function interpolate(text: string, evaluate: (expr: string) => unknown): string {
  return text.replace(/\{\{|\}\}|\{([^{}]+)\}/g, (m, expr: string | undefined) => {
    if (m === '{{') return '{';
    if (m === '}}') return '}';
    const v = evaluate(expr!.trim());
    return typeof v === 'number' ? String(v) : typeof v === 'boolean' ? (v ? '1' : '0') : String(v ?? '');
  });
}

/** Converts a reply: a number, a list of numbers (comma separated, as SCPI sends arrays), or the text. */
export function convertReply(reply: string, as: ScpiCommand['as'], targetKind?: string): ExprValue {
  const mode = as && as !== 'auto' ? as : targetKind === 'Number' ? 'number' : targetKind === 'Array' ? 'numbers' : 'string';
  const text = reply.trim();
  if (mode === 'string') return text.replace(/^"(.*)"$/s, '$1');
  if (mode === 'number') {
    const n = Number(text);
    if (text === '' || !Number.isFinite(n)) throw new AdapterError(`The instrument replied "${text}", which is not a number.`);
    return n;
  }
  const list = text === '' ? [] : text.split(',').map((t) => Number(t.trim()));
  if (list.some((n) => !Number.isFinite(n))) throw new AdapterError('The instrument replied with a list that is not all numbers.');
  return list as unknown as ExprValue;
}

const SESSION_KEY = (name: string): string => `scpi:${name}`;

export class ScpiAdapter implements HostedAdapter {
  id = 'SCPI';
  displayName = 'SCPI';

  unsupportedReason(): string | null {
    return null;
  }

  private resourceOf(module: ModuleCall, sx: StepExec): string {
    const raw = String(module.extra?.resource ?? module.path ?? '').trim();
    if (!raw) throw new AdapterError('This SCPI step names no instrument resource.');
    if (raw.includes('::')) return raw;
    // A station alias: StationGlobals.Instruments.<alias>.
    try {
      const v = sx.evaluate(`StationGlobals.Instruments.${raw}`);
      if (typeof v === 'string' && v) return v;
    } catch { /* not an alias */ }
    return raw;
  }

  private async session(module: ModuleCall, sx: StepExec): Promise<ScpiSession> {
    const resource = this.resourceOf(module, sx);
    const name = String(module.extra?.session ?? resource);
    const sessions = sx.services.sessions;
    const existing = sessions.get(SESSION_KEY(name)) as ScpiSession | undefined;
    if (existing) return existing;
    const timeoutMs = typeof module.extra?.timeoutMs === 'number' ? module.extra.timeoutMs : 5000;
    let s: ScpiSession;
    if (simModelOf(resource)) {
      s = new SimSession(resource, timeoutMs);
    } else {
      const ctx = moduleContext(sx);
      const r = await pool.get('io', ctx.executionId).request('scpi.open', {
        resource, timeoutMs, termination: module.extra?.termination, baud: module.extra?.baud,
      }, { signal: sx.signal, executionId: ctx.executionId }) as { id: string };
      s = new HostSession(resource, r.id, ctx.executionId);
    }
    sessions.set(SESSION_KEY(name), s);
    sx.services.onExit?.('execution', () => s.close());
    return s;
  }

  async call(module: ModuleCall, _inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const commands = (module.extra?.commands ?? []) as ScpiCommand[];
    if (!Array.isArray(commands) || commands.length === 0) throw new AdapterError('This SCPI step has no commands.');
    const s = await this.session(module, sx);
    const outputs: Record<string, ExprValue> = {};
    const t0 = performance.now();
    for (const c of commands) {
      sx.signal?.throwIfAborted();
      const text = c.command !== undefined ? interpolate(c.command, (e) => sx.evaluate(e)) : '';
      let reply: string | null = null;
      if (c.op === 'write') await s.write(text, sx.signal);
      else if (c.op === 'query') reply = await s.query(text, sx.signal);
      else if (c.op === 'read') reply = await s.read(sx.signal);
      else if (c.op === 'clear') await s.clear(sx.signal);
      else throw new AdapterError(`Unknown SCPI operation "${String((c as { op: unknown }).op)}".`);
      if (reply !== null && c.out) {
        const param = module.params.find((p) => p.name === c.out);
        const target = param?.valueExpr ? resolveTarget(sx, param.valueExpr) : undefined;
        outputs[c.out] = convertReply(reply, c.as, target?.kind);
      }
    }
    const moduleTimeMs = performance.now() - t0;
    if (module.extra?.close === true) {
      await s.close();
      sx.services.sessions.delete(SESSION_KEY(String(module.extra?.session ?? this.resourceOf(module, sx))));
    }
    return { outputs, moduleTimeMs, ...(s.simulated ? { simulated: true } : {}) };
  }

  abort(executionId: string): void {
    pool.abort(executionId);
  }

  disposeAll(): void {
    pool.disposeAll();
  }
}

export const scpiAdapter = new ScpiAdapter();
