// TestStand API compatibility for code modules (Task 39), engine side. GATED: plan Task 39 needs a lawyer's read
// before this ships, so it is off unless SQ_ENABLE_API_SHIM=1. When on, a parameter whose value is ThisContext
// (or whose type is SequenceContext) reaches the module as a proxy object; the proxy's GetVal/SetVal/Exists/Evaluate
// calls come back over the host's stdio as `ctx` requests and run here against the step's live context.
// Hosts: hosts/api-shim/python/teststand_shim.py (Python) and hosts/api-shim/dotnet (.NET).
import { randomUUID } from 'node:crypto';
import type { StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleParam } from '../shared/model/doc';
import { container, setField, type PropertyObject } from '../shared/model/property';
import { assignValue, resolveTarget } from './framework';
import { fromWire, isPropertyObject, toExprValue, toWire, type Wire } from './wire';

export function shimEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ['1', 'true', 'yes'].includes(String(env.SQ_ENABLE_API_SHIM ?? '').toLowerCase());
}

/** TestStand PropertyOptions bit the shim honours on SetVal*: create the property when it is missing. */
export const PROP_OPTION_INSERT_IF_MISSING = 0x1;

const CONTEXT_EXPRS = new Set(['thiscontext', 'runstate.thiscontext', 'sequencecontext']);

/** A parameter that passes the sequence context itself. */
export function isContextParam(p: ModuleParam): boolean {
  const t = (p.type ?? '').replace(/\s+/g, '').toLowerCase();
  if (t === 'seqcontext' || t.endsWith('sequencecontext')) return true;   // also NationalInstruments.TestStand.Interop.API.SequenceContext
  return CONTEXT_EXPRS.has(p.valueExpr.trim().toLowerCase());
}

const live = new Map<string, StepExec>();

/** Issues a token that stands for the step's context while its module runs. Release it when the call returns. */
export const contextToken = Object.assign(
  (sx: StepExec): string => {
    const t = randomUUID();
    live.set(t, sx);
    return t;
  },
  { release: (t: string): void => { live.delete(t); } },
);

function lookupOf(params: Record<string, unknown>): string {
  return String(params.lookup ?? '').trim();
}

function scalarOf(p: PropertyObject): ExprValue {
  return p.kind === 'Container' || p.kind === 'Array' ? p : (p.value ?? null);
}

/** Answers one `ctx` request from a host. Throws with TestStand-like messages for unknown properties. */
export function handleShimRequest(params: Record<string, unknown>): Wire {
  if (!shimEnabled()) throw new Error('The TestStand API shim is off.');
  const sx = live.get(String(params.token ?? ''));
  if (!sx) throw new Error('This sequence context is no longer valid. Its step has finished.');
  const op = String(params.op ?? '');
  const lookup = lookupOf(params);
  const options = Number(fromWire(params.options) ?? 0) || 0;
  const read = (want: 'Number' | 'String' | 'Boolean' | 'any'): Wire => {
    const p = resolveTarget(sx, lookup);
    if (!p) throw new Error(`Unknown variable or property name '${lookup}'.`);
    if (want !== 'any') {
      const kinds: Record<string, string[]> = { Number: ['Number', 'Enum'], String: ['String', 'Path', 'Expression'], Boolean: ['Boolean'] };
      if (!kinds[want].includes(p.kind)) throw new Error(`Property '${lookup}' is a ${p.kind}, not a ${want}.`);
    }
    return toWire(scalarOf(p));
  };
  const write = (kind: 'Number' | 'String' | 'Boolean' | 'any'): Wire => {
    const value = fromWire(params.value, 'Value');
    let p = resolveTarget(sx, lookup);
    if (!p && options & PROP_OPTION_INSERT_IF_MISSING) {
      const made: PropertyObject = kind === 'Number' ? { name: 'x', kind: 'Number', value: 0, flags: 0 }
        : kind === 'Boolean' ? { name: 'x', kind: 'Boolean', value: false, flags: 0 }
        : kind === 'String' ? { name: 'x', kind: 'String', value: '', flags: 0 }
        : isPropertyObject(value) ? structuredClone(value) : { name: 'x', kind: 'String', value: '', flags: 0 };
      setField(sx.ctx, lookup.replace(/^ThisContext\./i, ''), made);
      p = resolveTarget(sx, lookup);
    }
    if (!p) throw new Error(`Unknown variable or property name '${lookup}'.`);
    assignValue(p, toExprValue(value as Parameters<typeof toExprValue>[0]));
    return null;
  };
  switch (op) {
    case 'GetValNumber': return read('Number');
    case 'GetValString': return read('String');
    case 'GetValBoolean': return read('Boolean');
    case 'GetVal': return read('any');
    case 'SetValNumber': return write('Number');
    case 'SetValString': return write('String');
    case 'SetValBoolean': return write('Boolean');
    case 'SetVal': return write('any');
    case 'Exists': {
      try { return !!resolveTarget(sx, lookup); } catch { return false; }
    }
    case 'Evaluate': return toWire(sx.evaluate(String(params.expr ?? '')));
    case 'OutputMessage': sx.services.output(String(params.expr ?? '')); return null;
    default: throw new Error(`The API shim does not support ${op}.`);
  }
}

/** For tests: a context root with the usual TestStand roots. */
export function emptyContextRoots(): PropertyObject {
  return container('ThisContext', [container('Locals'), container('Parameters'), container('FileGlobals'), container('StationGlobals')]);
}
