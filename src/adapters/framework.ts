// The module call model shared by every adapter (Task 32):
// - parameter mapping at run time: in/inout values are evaluated with StepExec.evaluate; out/inout/return values
//   are written to the lookup string in the parameter's value expression;
// - prototype re-mapping when a module's parameter list changes (NI "Module Adapter Parameter Mapping Guidelines");
// - load and unload options;
// - the plan A4 run-time error for modules this platform cannot run.
import { AdapterError, type Adapter, type AdapterCallResult, type ExecutionId, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { AdapterId, ModuleCall, ModuleParam } from '../shared/model/doc';
import { assign, field, parseLookup, resolve, type PropertyObject, type Scalar } from '../shared/model/property';
import { isPropertyObject } from './wire';

/** Plan A4: the exact run-time error for a module this platform cannot run. */
export const notSupportedMessage = (adapter: string): string => `Module not supported on this platform: ${adapter}`;

export class ModuleNotSupportedError extends AdapterError {
  constructor(adapter: string, detail?: string) {
    super(detail ? `${notSupportedMessage(adapter)}. ${detail}` : notSupportedMessage(adapter), -17001);
  }
}

/** Adapters with optional extras the framework drives (load/unload options). */
export interface HostedAdapter extends Adapter {
  /** Loads a module ahead of the call (load option "Preload when execution begins" / "when opening file"). */
  preload?(module: ModuleCall, ctx: ModuleContext): Promise<void>;
  /** Drops one module (unload option "after step", "after sequence", "on error"). */
  unloadModule?(module: ModuleCall, ctx: ModuleContext): Promise<void>;
}

/** What adapters need to know beyond the module: where the calling file is, for the search directories. */
export interface ModuleContext {
  executionId: ExecutionId;
  threadId: number;
  sequenceFilePath?: string | null;
  workspacePath?: string | null;
}

export function moduleContext(sx: StepExec): ModuleContext {
  const s = sx as StepExec & { sequenceFilePath?: string; workspacePath?: string };
  let file = s.sequenceFilePath ?? null;
  if (!file) {
    for (const l of ['RunState.SequenceFile.Path', 'RunState.SequenceFilePath']) {
      const p = safeResolve(sx.ctx, l);
      if (p && typeof p.value === 'string' && p.value) { file = p.value; break; }
    }
  }
  return { executionId: sx.services.executionId, threadId: sx.services.threadId, sequenceFilePath: file, workspacePath: s.workspacePath ?? null };
}

function safeResolve(root: PropertyObject, lookup: string): PropertyObject | undefined {
  try { return resolve(root, lookup); } catch { return undefined; }
}

// ---- run-time parameter mapping ----------------------------------------------------------------

const isInput = (p: ModuleParam): boolean => p.direction === 'in' || p.direction === 'inout';
const isOutput = (p: ModuleParam): boolean => p.direction === 'out' || p.direction === 'inout' || p.direction === 'return';

/** Evaluates every in/inout parameter. Parameters set to "use default" or with no expression are left out. */
export function evaluateInputs(module: ModuleCall, sx: Pick<StepExec, 'evaluate'>): Record<string, ExprValue> {
  const out: Record<string, ExprValue> = {};
  for (const p of module.params) {
    if (!isInput(p) || p.useDefault || !p.valueExpr.trim()) continue;
    try {
      out[p.name] = sx.evaluate(p.valueExpr);
    } catch (e) {
      throw new AdapterError(`Parameter "${p.name}": ${(e as Error).message}`, -17300);
    }
  }
  return out;
}

/** Finds the property an output lookup names. `Step.*` falls back to the step's own run-time properties. */
export function resolveTarget(sx: Pick<StepExec, 'ctx' | 'stepProps'>, lookup: string): PropertyObject | undefined {
  const segs = parseLookup(lookup);
  const hit = resolve(sx.ctx, segs);
  if (hit) return hit;
  const first = segs[0];
  if (first && 'name' in first && first.name.toLowerCase() === 'step') return resolve(sx.stepProps, segs.slice(1));
  if (first && 'name' in first && first.name.toLowerCase() === 'thiscontext') return resolveTarget(sx, lookup.replace(/^\s*ThisContext\s*\.?/i, ''));
  return undefined;
}

/** Writes out/inout/return values into the lookups the parameters name. */
export function writeOutputs(module: ModuleCall, outputs: Record<string, ExprValue>, sx: Pick<StepExec, 'ctx' | 'stepProps'>): void {
  for (const p of module.params) {
    if (!isOutput(p) || !(p.name in outputs)) continue;
    const lookup = p.valueExpr.trim();
    if (!lookup) continue;   // an output nobody stores (NI: a return value is logged only if stored)
    let target: PropertyObject | undefined;
    try { target = resolveTarget(sx, lookup); } catch (e) { throw new AdapterError(`Parameter "${p.name}": ${(e as Error).message}`, -17300); }
    if (!target) throw new AdapterError(`Parameter "${p.name}": unknown variable or property "${lookup}".`, -17300);
    try {
      assignValue(target, outputs[p.name]);
    } catch (e) {
      throw new AdapterError(`Parameter "${p.name}" (${lookup}): ${(e as Error).message}`, -17300);
    }
  }
}

/** Assigns a value of any shape to a property: scalars convert, containers merge by field name, arrays rebuild. */
export function assignValue(target: PropertyObject, v: ExprValue): void {
  if (target.kind === 'Container') {
    if (!isPropertyObject(v) || v.kind !== 'Container') {
      if (Array.isArray(v)) { assignPositional(target, v); return; }
      throw new Error(`cannot store ${describe(v)} in a container`);
    }
    if (v.typeName === '$tuple') { assignPositional(target, (v.fields ?? []).map(valueOfProp)); return; }
    const fields = (target.fields ??= []);
    for (const src of v.fields ?? []) {
      const dst = field(target, src.name);
      if (dst) {
        if (target.typeName === 'Dictionary' && dst.kind !== src.kind) {
          const idx = fields.indexOf(dst);
          if (idx >= 0) fields[idx] = structuredClone(src);
        } else {
          assignValue(dst, valueOfProp(src));
        }
      } else {
        fields.push(structuredClone(src));   // an unstructured container takes new fields
      }
    }
    return;
  }
  if (target.kind === 'Array') {
    if (typeof v === 'string' && (!target.elementType || target.elementType.kind === 'Number')) {
      const bytes: ExprValue[] = Array.from(v, (ch) => ch.charCodeAt(0) & 0xff);
      rebuildArray(target, bytes);
      return;
    }
    const items: ExprValue[] = Array.isArray(v) ? v : isPropertyObject(v) && v.kind === 'Array' ? (v.elements ?? []).map(valueOfProp) : null as never;
    if (!items) throw new Error(`cannot store ${describe(v)} in an array`);
    rebuildArray(target, items);
    return;
  }
  if (target.kind === 'Reference') {
    if (v === null || typeof v === 'string') { target.value = v; return; }
    if (isPropertyObject(v) && v.kind === 'Reference') { target.value = v.value ?? null; return; }
    throw new Error(`cannot store ${describe(v)} in an object reference`);
  }
  if (isPropertyObject(v)) {
    if (v.kind === 'Container' || v.kind === 'Array') throw new Error(`cannot store ${describe(v)} in a ${target.kind} property`);
    assign(target, (v.value ?? null) as Scalar);
    return;
  }
  if (Array.isArray(v)) throw new Error(`cannot store a list in a ${target.kind} property`);
  if (target.kind === 'Number' && typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) { assign(target, Number(v)); return; }
  assign(target, v);
}

function valueOfProp(p: PropertyObject): ExprValue {
  return p.kind === 'Container' || p.kind === 'Array' || p.kind === 'Reference' ? p : (p.value ?? null);
}

function assignPositional(target: PropertyObject, items: ExprValue[]): void {
  const fields = target.fields ?? [];
  if (items.length > fields.length && fields.length > 0) throw new Error(`${items.length} values for a container with ${fields.length} fields`);
  items.forEach((it, i) => {
    if (fields[i]) assignValue(fields[i], it);
    else (target.fields ??= []).push(propFor(`Item${i}`, it));
  });
}

function describe(v: ExprValue): string {
  if (v === null) return 'nothing';
  if (Array.isArray(v)) return 'a list';
  if (isPropertyObject(v)) return `a ${v.kind.toLowerCase()}`;
  return `a ${typeof v}`;
}

function propFor(name: string, v: ExprValue): PropertyObject {
  if (isPropertyObject(v)) return { ...structuredClone(v), name };
  if (typeof v === 'number') return { name, kind: 'Number', value: v, flags: 0 };
  if (typeof v === 'bigint') return { name, kind: 'Number', numRep: 'Int64', value: v, flags: 0 };
  if (typeof v === 'boolean') return { name, kind: 'Boolean', value: v, flags: 0 };
  if (typeof v === 'string') return { name, kind: 'String', value: v, flags: 0 };
  if (v === null) return { name, kind: 'Reference', value: null, flags: 0 };
  const els = v.map((x, i) => propFor(`[${i}]`, x));
  return { name, kind: 'Array', flags: 0, elements: els, lowerBounds: [0], upperBounds: [els.length - 1], elementType: { kind: els[0]?.kind ?? 'Number' } };
}

/** Rebuilds an array's elements from values, keeping its element type. Nested lists fill a 2-D (or more) array. */
function rebuildArray(target: PropertyObject, items: ExprValue[]): void {
  const dims = target.lowerBounds?.length ?? 1;
  let flat: ExprValue[] = items;
  let shape = [items.length];
  if (dims > 1) {
    shape = [];
    let cur: unknown = items;
    for (let d = 0; d < dims; d++) {
      const arr: unknown[] = Array.isArray(cur) ? cur : [];
      shape.push(arr.length);
      cur = arr[0] ?? [];
    }
    const flatten = (v: unknown, depth: number): ExprValue[] =>
      depth === 0 || !Array.isArray(v) ? [v as ExprValue] : v.flatMap((x) => flatten(x, depth - 1));
    flat = items.flatMap((x) => flatten(x, dims - 1));
  }
  const template = target.elements?.[0];
  const et = target.elementType ?? (template ? { kind: template.kind, typeName: template.typeName, numRep: template.numRep } : { kind: 'Number' as const });
  target.elements = flat.map((val, i) => {
    const el: PropertyObject = template ? structuredClone(template) : { name: '', kind: et.kind, flags: 0, ...(et.numRep ? { numRep: et.numRep } : {}), ...(et.typeName ? { typeName: et.typeName } : {}) };
    el.name = `[${i}]`;
    if (el.kind === 'Container' && !template) el.fields = [];
    if (el.kind === 'Array' && !template) el.elements = [];
    if (!template && el.kind === 'Number' && el.numRep && el.numRep !== 'Double') el.value = 0n;
    assignValue(el, val);
    return el;
  });
  const lo = target.lowerBounds && target.lowerBounds.length === shape.length ? target.lowerBounds : shape.map(() => 0);
  target.lowerBounds = lo;
  target.upperBounds = shape.map((n, d) => lo[d] + n - 1);
}

// ---- the whole call ------------------------------------------------------------------------------

export type AdapterLookup = (id: AdapterId) => Adapter | undefined;

/**
 * Runs a step's module call: checks the platform, evaluates inputs, calls the adapter, writes outputs, and applies
 * the unload option. The engine's StepExec.callModule delegates here. Returns null when the step calls nothing.
 */
export async function runModuleCall(sx: StepExec, lookup: AdapterLookup, platform: NodeJS.Platform = process.platform): Promise<AdapterCallResult | null> {
  const module = sx.step.module;
  const id = module?.adapter ?? sx.step.adapter;
  if (!module || !id || id === 'None') return null;
  const adapter = lookup(id);
  if (!adapter) throw new ModuleNotSupportedError(id);
  const reason = adapter.unsupportedReason(platform);
  if (reason) throw new AdapterError(reason, -17001);
  const inputs = evaluateInputs(module, sx);
  let ok = false;
  try {
    const result = await adapter.call(module, inputs, sx);
    writeOutputs(module, result.outputs, sx);
    if (result.simulated) sx.markSimulated();
    ok = true;
    return result;
  } finally {
    await applyUnloadAfterStep(adapter, module, moduleContext(sx), ok).catch(() => {});
  }
}

// ---- load and unload options ---------------------------------------------------------------------

interface Loaded { adapter: HostedAdapter; module: ModuleCall; ctx: ModuleContext }
const afterSequence = new Map<string, Loaded[]>();

async function applyUnloadAfterStep(adapter: HostedAdapter, module: ModuleCall, ctx: ModuleContext, ok: boolean): Promise<void> {
  if (!adapter.unloadModule) return;
  const opt = module.unloadOption;
  if (opt === 'afterStep' || (opt === 'onError' && !ok)) await adapter.unloadModule(module, ctx);
  else if (opt === 'afterSequence') {
    const key = `${ctx.executionId}:${ctx.threadId}`;
    const list = afterSequence.get(key) ?? [];
    list.push({ adapter, module, ctx });
    afterSequence.set(key, list);
  }
}

/** The engine calls this when a sequence call returns: modules with "Unload after sequence executes" go now. */
export async function unloadAfterSequence(executionId: ExecutionId, threadId: number): Promise<void> {
  const key = `${executionId}:${threadId}`;
  const list = afterSequence.get(key) ?? [];
  afterSequence.delete(key);
  for (const l of list) await l.adapter.unloadModule?.(l.module, l.ctx).catch(() => {});
}

/** Preloads modules whose load option asks for it (call when the file opens or the execution starts). */
export async function preloadModules(
  modules: ModuleCall[], ctx: ModuleContext, lookup: AdapterLookup, when: 'opening' | 'execution',
): Promise<{ module: ModuleCall; error: string }[]> {
  const failures: { module: ModuleCall; error: string }[] = [];
  for (const m of modules) {
    const want = when === 'opening' ? m.loadOption === 'preloadWhenOpening' : m.loadOption === 'preload';
    if (!want) continue;
    const a = lookup(m.adapter) as HostedAdapter | undefined;
    if (!a?.preload || a.unsupportedReason(process.platform)) continue;
    try { await a.preload(m, ctx); } catch (e) { failures.push({ module: m, error: (e as Error).message }); }
  }
  return failures;
}

/** End of an execution: every adapter releases what it loaded for it and drops hosts the execution owned. */
export async function endExecution(executionId: ExecutionId, adapters: Adapter[]): Promise<void> {
  for (const key of [...afterSequence.keys()]) if (key.startsWith(`${executionId}:`)) afterSequence.delete(key);
  await Promise.all(adapters.map((a) => a.unload?.(executionId).catch(() => {})));
}

/** Abort: kill every host serving the execution. Synchronous so it cannot wait on a hung module. */
export function abortExecution(executionId: ExecutionId, adapters: Adapter[]): void {
  for (const a of adapters) {
    try { a.abort?.(executionId); } catch { /* keep aborting the rest */ }
  }
}

// ---- prototype re-mapping (NI Module Adapter Parameter Mapping Guidelines) ------------------------

type Family = 'number' | 'string' | 'boolean' | 'container' | 'array' | 'reference' | 'other';

/** The broad TestStand type family a declared parameter type belongs to, for "compatible type". */
export function typeFamily(type: string | undefined): Family {
  const t = (type ?? '').trim().toLowerCase();
  if (!t) return 'other';
  if (/\[\]$|^array|^list|\*\s*\[|array of|^numpy/.test(t)) return 'array';
  if (/^(number|double|float|single|real|int|uint|short|long|char|byte|sbyte|i\d+|u\d+|f\d+|int\d+_t|uint\d+_t|decimal|enum)/.test(t)) return 'number';
  if (/^(string|str|path|char\s*\*|const char|wchar|lpstr|bstr|cstring)/.test(t)) return 'string';
  if (/^(bool|boolean|tf)/.test(t)) return 'boolean';
  if (/^(container|struct|cluster|tuple|dict|record)/.test(t)) return 'container';
  if (/^(reference|object|ref|pyobject|idispatch|iunknown|handle|void\s*\*)/.test(t)) return 'reference';
  return 'other';
}

const compatible = (a: ModuleParam, b: ModuleParam): boolean => {
  const fa = typeFamily(a.type);
  const fb = typeFamily(b.type);
  return fa === fb || fa === 'other' || fb === 'other';
};
const sameIo = (a: ModuleParam, b: ModuleParam): boolean => isInput(a) === isInput(b) && isOutput(a) === isOutput(b);

/**
 * Copies argument values from an old prototype to a new one when a module's parameter list changes,
 * following each adapter's documented rules in priority order. Parameters left unmatched keep their own
 * (empty) values. `stepTypeMap` is the map a step type may specify (LabVIEW rule 5): new name -> old name.
 */
export function remapArguments(adapter: AdapterId, oldParams: ModuleParam[], newParams: ModuleParam[], stepTypeMap?: Record<string, string>): ModuleParam[] {
  const result = newParams.map((p) => ({ ...p }));
  const used = new Set<number>();
  const take = (ni: number, oi: number): void => {
    result[ni].valueExpr = oldParams[oi].valueExpr;
    if (oldParams[oi].useDefault !== undefined) result[ni].useDefault = oldParams[oi].useDefault;
    used.add(oi);
    done.add(ni);
  };
  const done = new Set<number>();
  const rule = (match: (n: ModuleParam, o: ModuleParam, ni: number, oi: number) => boolean): void => {
    result.forEach((n, ni) => {
      if (done.has(ni)) return;
      const oi = oldParams.findIndex((o, k) => !used.has(k) && match(n, o, ni, k));
      if (oi >= 0) take(ni, oi);
    });
  };
  const pos = (p: ModuleParam, i: number): number => (typeof p.extra?.connectorIndex === 'number' ? p.extra.connectorIndex : i);
  const nameEq = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  switch (adapter) {
    case 'LabVIEW':
      rule((n, o) => nameEq(n.name, o.name) && compatible(n, o));
      rule((n, o, ni, oi) => pos(n, ni) === pos(o, oi) && compatible(n, o));
      rule((n, o) => compatible(n, o) && sameIo(n, o) && n.name.toLowerCase().startsWith(o.name.toLowerCase()));
      rule((n, o) => compatible(n, o) && sameIo(n, o) && o.name.toLowerCase().startsWith(n.name.toLowerCase()));
      if (stepTypeMap) rule((n, o) => !!stepTypeMap[n.name] && nameEq(stepTypeMap[n.name], o.name));
      break;
    case 'CVI':
      rule((n, o) => nameEq(n.name, o.name) && compatible(n, o));
      rule((n, o, ni, oi) => ni === oi && compatible(n, o));
      break;
    case 'Python':
      rule((n, o) => nameEq(n.name, o.name));
      rule((_n, _o, ni, oi) => ni === oi);
      break;
    default:
      // C/C++ DLL, .NET, ActiveX/COM, Sequence, HTBasic: NI specifies no mapping rules.
      break;
  }
  return result;
}
