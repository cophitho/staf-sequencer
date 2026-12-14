// Helpers every step family uses: read Step.* properties, evaluate expressions with a type, and store
// values into the variable or property an expression names (TestStand "location" expressions).
import {
  array, assign, bool, clone, container, field, num, parseLookup, resolve, str,
  type PropertyObject, type Scalar,
} from '../../shared/model/property';
import type { ExprValue } from '../../shared/expr/contracts';
import type { StepExec } from '../contracts';

/** A run-time error raised by a step. The executor turns it into Step.Result.Error and status Error. */
export class StepRuntimeError extends Error {
  constructor(message: string, public code = -17500) { super(message); }
}

// ---- Step.* reads -------------------------------------------------------------------------------

/** A Step.* property by lookup relative to Step, e.g. "Limits.Low". */
export function stepProp(sx: StepExec, lookup: string): PropertyObject | undefined {
  try { return resolve(sx.stepProps, lookup); } catch { return undefined; }
}
export function stepNum(sx: StepExec, lookup: string, dflt = 0): number {
  const p = stepProp(sx, lookup);
  if (!p || p.value === undefined || p.value === null) return dflt;
  return typeof p.value === 'bigint' ? Number(p.value) : Number(p.value);
}
export function stepStr(sx: StepExec, lookup: string, dflt = ''): string {
  const p = stepProp(sx, lookup);
  return p?.value === undefined || p.value === null ? dflt : String(p.value);
}
export function stepBool(sx: StepExec, lookup: string, dflt = false): boolean {
  const p = stepProp(sx, lookup);
  return p?.value === undefined || p.value === null ? dflt : Boolean(p.value);
}

/** Sets a Step.* scalar, creating it when the step instance lacks it (older files). */
export function setStepValue(sx: StepExec, lookup: string, value: Scalar): void {
  let p = stepProp(sx, lookup);
  if (!p) {
    const kind = typeof value === 'boolean' ? bool('x') : typeof value === 'number' || typeof value === 'bigint' ? num('x') : str('x');
    createAt(sx.stepProps, lookup, kind);
    p = stepProp(sx, lookup)!;
  }
  assign(p, value);
}

function createAt(root: PropertyObject, lookup: string, proto: PropertyObject): void {
  const segs = parseLookup(lookup);
  let cur = root;
  segs.forEach((seg, i) => {
    if (!('name' in seg)) throw new StepRuntimeError(`Cannot create array element "${lookup}"`);
    let next = field(cur, seg.name);
    if (!next) {
      next = i === segs.length - 1 ? { ...proto, name: seg.name } : container(seg.name);
      (cur.fields ??= []).push(next);
    }
    cur = next;
  });
}

// ---- expressions --------------------------------------------------------------------------------

export function evalAny(sx: StepExec, expr: string): ExprValue {
  return sx.evaluate(expr);
}
export function evalNum(sx: StepExec, expr: string, dflt = 0): number {
  if (!expr || !expr.trim()) return dflt;
  return toNumber(sx.evaluate(expr), expr);
}
export function evalStr(sx: StepExec, expr: string, dflt = ''): string {
  if (!expr || !expr.trim()) return dflt;
  return toStr(sx.evaluate(expr));
}
export function evalBool(sx: StepExec, expr: string, dflt = true): boolean {
  if (!expr || !expr.trim()) return dflt;
  return toBool(sx.evaluate(expr));
}

export function toNumber(v: ExprValue, what = 'value'): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  if (v && typeof v === 'object' && !Array.isArray(v) && 'kind' in v && v.kind === 'Number') return Number(v.value);
  throw new StepRuntimeError(`Expected a number from "${what}", got ${describe(v)}`);
}
export function toStr(v: ExprValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && !Array.isArray(v) && 'kind' in v) return v.value === undefined || v.value === null ? '' : String(v.value);
  return String(v);
}
export function toBool(v: ExprValue): boolean {
  if (typeof v === 'string') return v.trim().toLowerCase() === 'true' || (v.trim() !== '' && v.trim() !== '0' && v.trim().toLowerCase() !== 'false');
  if (v && typeof v === 'object' && !Array.isArray(v) && 'kind' in v) return Boolean(v.value);
  return Boolean(v);
}
/** Plain JS array from an expression value (an Array property or a JS array). */
export function toArray(v: ExprValue): ExprValue[] {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && 'kind' in v && v.kind === 'Array') {
    return (v.elements ?? []).map((e) => (e.kind === 'Container' || e.kind === 'Array' ? e : (e.value ?? null)));
  }
  if (v === null || v === undefined) return [];
  return [v];
}
function describe(v: ExprValue): string {
  if (v && typeof v === 'object' && !Array.isArray(v) && 'kind' in v) return `a ${v.kind}`;
  return JSON.stringify(typeof v === 'bigint' ? String(v) : v);
}

// ---- locations ----------------------------------------------------------------------------------

/** Resolves the property a location expression ("Locals.x", "Step.Result.Numeric") names, or undefined. */
export function locate(sx: StepExec, location: string): PropertyObject | undefined {
  const loc = location.trim();
  if (!loc) return undefined;
  const segs = parseLookup(loc);
  const first = segs[0];
  if (first && 'name' in first && first.name.toLowerCase() === 'step' && !field(sx.ctx, 'Step')) {
    return resolve(sx.stepProps, segs.slice(1));
  }
  try { return resolve(sx.ctx, segs); } catch { return undefined; }
}

/**
 * Stores a value into the variable or property a location expression names. Empty location: no-op
 * (optional outputs). Missing target: run-time error, as TestStand reports an unknown variable.
 */
export function store(sx: StepExec, location: string, value: unknown): void {
  if (!location || !location.trim()) return;
  const target = locate(sx, location);
  if (!target) throw new StepRuntimeError(`Unknown variable or property "${location}"`, -17306);
  assignAny(target, value);
}

/** Assigns a JS value, an expression value or a PropertyObject to a property of any kind. */
export function assignAny(target: PropertyObject, value: unknown): void {
  if (value && typeof value === 'object' && !Array.isArray(value) && 'kind' in (value as object) && 'flags' in (value as object)) {
    const src = value as PropertyObject;
    if (target.kind === 'Container' || target.kind === 'Array' || src.kind === 'Container' || src.kind === 'Array') {
      const copy = clone(src);
      target.fields = copy.fields; target.elements = copy.elements;
      target.lowerBounds = copy.lowerBounds; target.upperBounds = copy.upperBounds;
      if (copy.elementType) target.elementType = copy.elementType;
      if (target.kind !== copy.kind && (target.kind === 'Container' || target.kind === 'Array')) target.kind = copy.kind;
      return;
    }
    assign(target, (src.value ?? null) as Scalar);
    return;
  }
  if (target.kind === 'Array') {
    const items = Array.isArray(value) ? value : [value];
    const elType = target.elementType ?? { kind: guessKind(items[0]) };
    const els = items.map((v, i) => {
      const e = makeProp(`[${i}]`, elType.kind, v);
      if (elType.numRep && elType.numRep !== 'Double' && e.kind === 'Number') { e.numRep = elType.numRep; e.value = BigInt(Math.trunc(Number(v))); }
      return e;
    });
    const filled = array(target.name, elType, els);
    target.elements = filled.elements; target.lowerBounds = filled.lowerBounds; target.upperBounds = filled.upperBounds;
    target.elementType = elType;
    return;
  }
  if (target.kind === 'Container') {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const f = field(target, k);
        if (f) assignAny(f, v);
        else (target.fields ??= []).push(makeProp(k, guessKind(v), v));
      }
      return;
    }
    throw new StepRuntimeError(`Cannot store a scalar in container "${target.name}"`);
  }
  if (target.kind === 'Reference') { target.value = value === undefined ? null : (value as Scalar); return; }
  assign(target, (value === undefined ? null : value) as Scalar);
}

type Kind = PropertyObject['kind'];
export function guessKind(v: unknown): Kind {
  if (typeof v === 'number' || typeof v === 'bigint') return 'Number';
  if (typeof v === 'boolean') return 'Boolean';
  if (Array.isArray(v)) return 'Array';
  if (v && typeof v === 'object') return 'Container';
  return 'String';
}

/** Builds a property of a kind from a JS value. */
export function makeProp(name: string, kind: Kind, v: unknown): PropertyObject {
  switch (kind) {
    case 'Number': return num(name, v === null || v === undefined || v === '' ? 0 : Number(v));
    case 'Boolean': return bool(name, typeof v === 'string' ? v.toLowerCase() === 'true' : Boolean(v));
    case 'Array': {
      const items = Array.isArray(v) ? v : [];
      const k = guessKind(items[0]);
      return array(name, { kind: k }, items.map((x, i) => makeProp(`[${i}]`, k, x)));
    }
    case 'Container': {
      const c = container(name);
      if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) c.fields!.push(makeProp(k, guessKind(x), x));
      return c;
    }
    default: return str(name, v === null || v === undefined ? '' : String(v));
  }
}

/** A scalar value of a property as JS (bigint becomes number when safe). */
export function plainScalar(p: PropertyObject | undefined): Scalar {
  if (!p) return null;
  const v = p.value ?? null;
  return typeof v === 'bigint' && v <= BigInt(Number.MAX_SAFE_INTEGER) && v >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(v) : v;
}

// ---- timing -------------------------------------------------------------------------------------

/** Sleeps, ending early (rejecting) when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolveP, reject) => {
    if (signal?.aborted) { reject(abortReason(signal)); return; }
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolveP(); }, Math.max(0, ms));
    const onAbort = () => { clearTimeout(t); reject(abortReason(signal!)); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
export function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('The execution was aborted.');
}

/** Timeout in ms from the common TimeoutEnabled / TimeoutExpr (seconds) pair, or undefined for none. */
export function timeoutMs(sx: StepExec, enabledProp = 'TimeoutEnabled', exprProp = 'TimeoutExpr'): number | undefined {
  if (!stepBool(sx, enabledProp)) return undefined;
  const expr = stepStr(sx, exprProp);
  return Math.max(0, evalNum(sx, expr, 0) * 1000);
}

/** True for errors that mean a sync wait timed out (any registry: TimeoutError name or a timeout flag). */
export function isTimeout(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const o = e as { name?: string; timeout?: boolean; code?: string; message?: string };
  return o.name === 'TimeoutError' || o.timeout === true || o.code === 'ETIMEDOUT' || /timed? ?out/i.test(o.message ?? '');
}

/** Scoped cleanup: the executor's onExit when present, otherwise a warning (the object stays until the run ends). */
export function onScopeExit(sx: StepExec, scope: 'sequence' | 'thread' | 'execution', fn: () => void | Promise<void>): void {
  if (sx.services.onExit) sx.services.onExit(scope, fn);
  else sx.services.output(`${sx.step.name}: this engine does not report ${scope} end; the object is released when the run ends.`, 'warning');
}

/** Per-execution scratch state kept in services.sessions under a key. */
export function scratch<T>(sx: StepExec, key: string, make: () => T): T {
  const m = sx.services.sessions;
  if (!m.has(key)) m.set(key, make());
  return m.get(key) as T;
}

let refCounter = 0;
/** Stores an object in the execution's session map and returns the handle string a Reference property holds. */
export function newRef(sx: StepExec, kind: string, obj: unknown): string {
  const key = `${kind}:${++refCounter}`;
  sx.services.sessions.set(key, obj);
  return key;
}
/** The object behind a reference value (a handle string, or the property holding it). */
export function deref<T>(sx: StepExec, v: ExprValue): T | undefined {
  const key = toStr(v as ExprValue);
  return key ? (sx.services.sessions.get(key) as T | undefined) : undefined;
}
