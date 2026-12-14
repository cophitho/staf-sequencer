// Pure builders for Step Settings edits. Every pane turns a user action into SeqEditOps here, so the
// logic is testable without a DOM and the agent can reuse it.
import type { ModuleCall, ModuleParam, StepDoc, StepSettings } from '../../shared/model/doc';
import type { PropKind, PropertyObject, Scalar } from '../../shared/model/property';
import { container, parseLookup, resolve } from '../../shared/model/property';
import type { PropTarget, SeqEditOp } from '../../shared/ops/seq-edit-op';

export const stepTarget = (stepId: string): PropTarget => ({ tree: 'step', stepId });

/** Reads a scalar from the step's instance properties (`Limits.Low`), or the fallback. */
export function readProp<T extends Scalar>(step: StepDoc, path: string, fallback: T): T {
  try {
    const p = resolve(step.props, path);
    return (p?.value ?? fallback) as T;
  } catch {
    return fallback;
  }
}

function leafFor(name: string, kind: PropKind, value: Scalar): PropertyObject {
  if (kind === 'Number' && typeof value === 'bigint') return { name, kind, numRep: 'Int64', value, flags: 0 };
  return { name, kind, value, flags: 0 };
}

/**
 * Ops that set `path` under `root` to `value`, creating any missing containers and the leaf.
 * `root` is the tree the target addresses (step.props, a sequence's Locals, FileGlobals...).
 */
export function setPropOps(root: PropertyObject, target: PropTarget, path: string, value: Scalar, kind: PropKind): SeqEditOp[] {
  if (resolve(root, path)) return [{ op: 'setValue', target, path, value }];
  const segs = parseLookup(path);
  const ops: SeqEditOp[] = [];
  let cur: PropertyObject | undefined = root;
  let parentPath = '';
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    if (!('name' in seg)) throw new Error(`Cannot create an array element at "${path}".`);
    const next: PropertyObject | undefined = cur ? cur.fields?.find((f) => f.name.toLowerCase() === seg.name.toLowerCase()) : undefined;
    const last = k === segs.length - 1;
    if (!next) {
      const prop = last ? leafFor(seg.name, kind, value) : container(seg.name);
      ops.push({ op: 'insertProperty', target, parentPath, prop });
      cur = undefined;
    } else cur = next;
    parentPath = parentPath ? `${parentPath}.${seg.name}` : seg.name;
  }
  return ops;
}

export function stepPropOps(step: StepDoc, path: string, value: Scalar, kind: PropKind): SeqEditOp[] {
  return setPropOps(step.props, stepTarget(step.id), path, value, kind);
}

export function settingsOp(stepId: string, settings: Partial<StepSettings>): SeqEditOp {
  return { op: 'setStepSettings', stepId, settings };
}

export function emptyModule(adapter: string): ModuleCall {
  return { adapter, params: [] };
}

/** Ops that patch the step's module call. */
export function moduleOp(step: StepDoc, patch: Partial<ModuleCall>): SeqEditOp {
  const base = step.module ?? emptyModule(step.adapter);
  return { op: 'setModule', stepId: step.id, adapter: patch.adapter ?? base.adapter ?? step.adapter, module: { ...base, ...patch } };
}

/** Changing adapters discards the module, except between CVI and the C/C++ DLL adapter (NI General Panel). */
export function changeAdapterOp(step: StepDoc, adapter: string): SeqEditOp {
  const keep = (a: string, b: string) => (a === 'CVI' && b === 'DLL') || (a === 'DLL' && b === 'CVI');
  if (adapter === 'None') return { op: 'setModule', stepId: step.id, adapter };
  const module: ModuleCall = step.module && keep(step.adapter, adapter) ? { ...step.module, adapter } : emptyModule(adapter);
  return { op: 'setModule', stepId: step.id, adapter, module };
}

// ---- module parameters ---------------------------------------------------------------------------

export function newParam(existing: ModuleParam[]): ModuleParam {
  let n = existing.length;
  const names = new Set(existing.map((p) => p.name.toLowerCase()));
  while (names.has(`parameter${n}`)) n++;
  return { name: `Parameter${n}`, valueExpr: '', direction: 'in', type: 'Number' };
}

export function paramsOp(step: StepDoc, params: ModuleParam[]): SeqEditOp {
  return moduleOp(step, { params });
}

export function updateParam(params: ModuleParam[], i: number, patch: Partial<ModuleParam>): ModuleParam[] {
  return params.map((p, k) => (k === i ? { ...p, ...patch } : p));
}

export function insertParam(params: ModuleParam[], at: number): ModuleParam[] {
  const out = [...params];
  out.splice(Math.max(0, Math.min(at, out.length)), 0, newParam(params));
  return out;
}

export function removeParam(params: ModuleParam[], i: number): ModuleParam[] {
  return params.filter((_, k) => k !== i);
}

export function moveParam(params: ModuleParam[], i: number, delta: -1 | 1): ModuleParam[] {
  const j = i + delta;
  if (j < 0 || j >= params.length) return params;
  const out = [...params];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

// ---- limits --------------------------------------------------------------------------------------

/** Numeric comparison types (NI Numeric Limit Test). */
export const NUMERIC_COMPARISONS: { value: string; label: string; low: boolean; high: boolean }[] = [
  { value: 'EQ', label: 'EQ (==)', low: true, high: false },
  { value: 'NE', label: 'NE (!=)', low: true, high: false },
  { value: 'GT', label: 'GT (>)', low: true, high: false },
  { value: 'LT', label: 'LT (<)', low: true, high: false },
  { value: 'GE', label: 'GE (>=)', low: true, high: false },
  { value: 'LE', label: 'LE (<=)', low: true, high: false },
  { value: 'GTLT', label: 'GTLT (> <)', low: true, high: true },
  { value: 'GELE', label: 'GELE (>= <=)', low: true, high: true },
  { value: 'GELT', label: 'GELT (>= <)', low: true, high: true },
  { value: 'GTLE', label: 'GTLE (> <=)', low: true, high: true },
  { value: 'LTGT', label: 'LTGT (< >)', low: true, high: true },
  { value: 'LEGE', label: 'LEGE (<= >=)', low: true, high: true },
  { value: 'LEGT', label: 'LEGT (<= >)', low: true, high: true },
  { value: 'LTGE', label: 'LTGE (< >=)', low: true, high: true },
  { value: 'EQT', label: 'EQT (== +/-)', low: true, high: true },
  { value: 'LOG', label: 'LOG (no comparison)', low: false, high: false },
];

const SYMBOLS: Record<string, string> = { EQ: '==', NE: '!=', GT: '>', LT: '<', GE: '>=', LE: '<=' };

/** "0 < x < 10" style text for the Steps grid description and the Limits tab preview. */
export function describeLimits(comp: string, low: Scalar, high: Scalar): string {
  const c = comp.toUpperCase();
  if (c === 'LOG') return 'Log only';
  if (c === 'EQT') return `x == ${low} +/- ${high}`;
  if (SYMBOLS[c]) return `x ${SYMBOLS[c]} ${low}`;
  if (c.length === 4 && SYMBOLS[c.slice(0, 2)] && SYMBOLS[c.slice(2)]) {
    const a = SYMBOLS[c.slice(0, 2)];
    const b = SYMBOLS[c.slice(2)];
    // GT/GE first: inside the range, written low < x < high. LT/LE first: outside the range.
    if (c.startsWith('G')) return `${low} ${a === '>' ? '<' : '<='} x ${b} ${high}`;
    return `x ${a} ${low} or x ${b} ${high}`;
  }
  return c;
}

// ---- multiple numeric limits ---------------------------------------------------------------------

export interface MeasureRow { name: string; low: number; high: number; comp: string; units: string }

/** Reads Step.Result.Measurement[] (each element a NI_LimitMeasurement container). */
export function readMeasurements(step: StepDoc): MeasureRow[] {
  const arr = resolve(step.props, 'Result.Measurement');
  return (arr?.elements ?? []).map((e, i) => ({
    name: e.name && !/^\[/.test(e.name) ? e.name : `Measurement ${i}`,
    low: Number(resolve(e, 'Limits.Low')?.value ?? 0),
    high: Number(resolve(e, 'Limits.High')?.value ?? 0),
    comp: String(resolve(e, 'Comp')?.value ?? 'GELE'),
    units: String(resolve(e, 'Units')?.value ?? ''),
  }));
}

export function measurementElement(row: MeasureRow): PropertyObject {
  return container(row.name, [
    { name: 'Data', kind: 'Number', value: 0, flags: 0 },
    container('Limits', [{ name: 'Low', kind: 'Number', value: row.low, flags: 0 }, { name: 'High', kind: 'Number', value: row.high, flags: 0 }]),
    { name: 'Comp', kind: 'String', value: row.comp, flags: 0 },
    { name: 'Units', kind: 'String', value: row.units, flags: 0 },
  ], 'NI_LimitMeasurement');
}

/** Replaces Step.Result.Measurement with the rows (one op; undo restores the whole table). */
export function measurementsOps(step: StepDoc, rows: MeasureRow[]): SeqEditOp[] {
  const arr: PropertyObject = {
    name: 'Measurement', kind: 'Array', flags: 0,
    elementType: { kind: 'Container', typeName: 'NI_LimitMeasurement' },
    lowerBounds: [0], upperBounds: [rows.length - 1],
    elements: rows.map(measurementElement),
  };
  const t = stepTarget(step.id);
  const result = resolve(step.props, 'Result');
  if (!result) return [{ op: 'insertProperty', target: t, parentPath: '', prop: container('Result', [arr]) }];
  if (resolve(step.props, 'Result.Measurement')) return [{ op: 'replaceProperty', target: t, path: 'Result.Measurement', prop: arr }];
  return [{ op: 'insertProperty', target: t, parentPath: 'Result', prop: arr }];
}

// ---- settings summary (SETTINGS column and General panel description) ----------------------------

export function settingsSummary(step: StepDoc): string[] {
  const s = step.settings;
  const out: string[] = [];
  if (s.precondition) out.push('Precondition');
  if (s.runMode !== 'Normal') out.push(s.runMode === 'ForcePass' ? 'Force Pass' : s.runMode === 'ForceFail' ? 'Force Fail' : 'Skip');
  if (s.looping.type !== 'None') out.push('Loop');
  if (s.preExpression) out.push('Pre Expression');
  if (s.postExpression) out.push('Post Expression');
  if (s.statusExpression) out.push('Status Expression');
  if (s.onPass.kind !== 'next' || s.onFail.kind !== 'next') out.push('Post Action');
  if (!s.recordResult) out.push('Result Recording Disabled');
  if (s.ignoreRunTimeErrors) out.push('Ignore Run-Time Errors');
  if (s.lock && s.lock.lockType !== 'none') out.push('Lock');
  if (s.batchSync && s.batchSync !== 'none') out.push('Batch Synchronization');
  if (s.switching) out.push('Switching');
  if (s.requirements.length) out.push('Requirements');
  if (s.additionalResults.length) out.push('Additional Results');
  const m = step.module;
  if (m?.loadOption && m.loadOption !== 'preload') out.push('Load Option');
  if (m?.unloadOption && m.unloadOption !== 'withSequenceFile') out.push('Unload Option');
  if (m?.seqCall?.executionMode === 'newThread') out.push('New Thread');
  if (m?.seqCall?.executionMode === 'newExecution') out.push('New Execution');
  if (m?.seqCall?.executionMode === 'remote') out.push('Remote');
  return out;
}
