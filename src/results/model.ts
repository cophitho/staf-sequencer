// Helpers over ResultRecord / UutResult. Reports, DB logging, offline files and panels read results only
// through these records (plan A8 provenance): nothing here invents a value, limit or verdict.
import type { Measurement, ResultRecord, UutResult } from '../engine/contracts';

export interface WalkItem {
  rec: ResultRecord;
  /** Nesting depth: 0 for the client sequence's own steps. */
  depth: number;
  /** Index path from the UUT's result list, e.g. [3, 1] = child 1 of top-level record 3. Stable anchor. */
  index: number[];
  parent: WalkItem | null;
}

/** Depth-first walk in execution order, children (sequence call results) right after their call step. */
export function* walk(results: ResultRecord[], depth = 0, prefix: number[] = [], parent: WalkItem | null = null): Generator<WalkItem> {
  for (let i = 0; i < results.length; i++) {
    const item: WalkItem = { rec: results[i], depth, index: [...prefix, i], parent };
    yield item;
    const kids = results[i].children;
    if (kids && kids.length) yield* walk(kids, depth + 1, item.index, item);
  }
}

export const anchorOf = (index: number[]) => `r-${index.join('-')}`;

export const isFailing = (s: string) => s === 'Failed' || s === 'Error';

export interface FailureChainItem {
  stepName: string;
  stepId: string;
  stepType: string;
  status: string;
  /** Sequence that contains the step. */
  sequence: string;
  sequenceFile: string;
  anchor: string;
  /** Full sequence path of the step, as recorded. */
  sequencePath: string[];
}

/**
 * Failure chain (NI "Failure Chain in Reports"): first item is the step failure that caused the UUT to fail,
 * the remaining items are the Sequence Call steps through which execution reached it, innermost first.
 */
export function failureChain(uut: UutResult): FailureChainItem[] {
  if (uut.status === 'Passed') return [];
  const chain: WalkItem[] = [];
  let list = uut.results;
  let prefix: number[] = [];
  let parent: WalkItem | null = null;
  for (;;) {
    const i = list.findIndex((r) => isFailing(r.status) && (r.causedSeqFail ?? true));
    if (i < 0) break;
    const item: WalkItem = { rec: list[i], depth: prefix.length, index: [...prefix, i], parent };
    chain.push(item);
    const kids = list[i].children;
    if (!kids || !kids.some((k) => isFailing(k.status))) break;
    list = kids;
    prefix = item.index;
    parent = item;
  }
  return chain.reverse().map(({ rec, index }) => ({
    stepName: rec.stepName,
    stepId: rec.stepId,
    stepType: rec.stepType,
    status: rec.status,
    sequence: rec.sequencePath[rec.sequencePath.length - 1] ?? '',
    sequenceFile: rec.sequenceFile,
    anchor: anchorOf(index),
    sequencePath: rec.sequencePath,
  }));
}

export function countResults(results: ResultRecord[]): number {
  let n = 0;
  for (const _ of walk(results)) n++;
  return n;
}

export function anySimulated(results: ResultRecord[]): boolean {
  for (const { rec } of walk(results)) if (rec.simulated) return true;
  return false;
}

/** Measurements of a record: Numeric Limit / Multiple Numeric Limit / String Value tests. */
export function measurementsOf(rec: ResultRecord): Measurement[] {
  return rec.measurements ?? [];
}

export const isSequenceCall = (rec: ResultRecord) => rec.stepType === 'SequenceCall' || Array.isArray(rec.children);

/** Name of the sequence a Sequence Call record called (the first child's innermost sequence). */
export function calledSequence(rec: ResultRecord): { name: string; file: string } | null {
  const c = rec.children?.[0];
  if (c) return { name: c.sequencePath[c.sequencePath.length - 1] ?? '', file: c.sequenceFile };
  const call = rec.additional?.find((a) => a.name === 'SequenceCall' || a.name === 'TS.SequenceCall');
  if (call && call.value && typeof call.value === 'object') {
    const v = call.value as { Sequence?: string; SequenceFile?: string };
    return { name: String(v.Sequence ?? ''), file: String(v.SequenceFile ?? '') };
  }
  return null;
}

// ---- recognisers for additional-result values (arrays, waveforms, links, images) ------------------

export interface AnalogWaveform { t0: number; dt: number; Y: number[]; attributes?: Record<string, unknown> }
export interface DigitalWaveform { t0: number; dt: number; transitions: number[]; data: number[] | number[][]; attributes?: Record<string, unknown> }
export interface Hyperlink { href: string; text?: string }
export interface ImageRef { src: string; alt?: string }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function asNumericArray(v: unknown): number[] | number[][] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  if (v.every(isNum)) return v as number[];
  if (v.every((r) => Array.isArray(r) && r.every(isNum))) return v as number[][];
  return null;
}

export function asAnalogWaveform(v: unknown): AnalogWaveform | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.Y) || !o.Y.every(isNum) || !isNum(o.dt)) return null;
  return { t0: isNum(o.t0) ? o.t0 : 0, dt: o.dt, Y: o.Y as number[], attributes: o.attributes as Record<string, unknown> | undefined };
}

export function asDigitalWaveform(v: unknown): DigitalWaveform | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.transitions) || !o.transitions.every(isNum) || !Array.isArray(o.data)) return null;
  return {
    t0: isNum(o.t0) ? o.t0 : 0, dt: isNum(o.dt) ? o.dt : 0, transitions: o.transitions as number[],
    data: o.data as number[] | number[][], attributes: o.attributes as Record<string, unknown> | undefined,
  };
}

export function asHyperlink(v: unknown): Hyperlink | null {
  if (typeof v === 'string' && /^(https?|file):\/\//i.test(v)) return { href: v };
  if (v && typeof v === 'object' && typeof (v as Hyperlink).href === 'string') {
    const o = v as Hyperlink;
    return /^(https?|file):\/\//i.test(o.href) || o.href.startsWith('#') ? { href: o.href, text: o.text } : null;
  }
  return null;
}

export function asImage(v: unknown): ImageRef | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { image?: unknown; imagePath?: unknown; alt?: unknown };
  const src = typeof o.image === 'string' ? o.image : typeof o.imagePath === 'string' ? o.imagePath : null;
  if (!src) return null;
  if (!/^data:image\/(png|jpeg|gif|svg\+xml);base64,/.test(src) && !/\.(png|jpe?g|gif|svg)$/i.test(src)) return null;
  return { src, alt: typeof o.alt === 'string' ? o.alt : undefined };
}

/** Loop counts for STEP_RESULT NUM_LOOPS / NUM_PASSED / NUM_FAILED. */
export function loopCounts(rec: ResultRecord): { loops: number; passed: number; failed: number; ending: number } | null {
  const it = rec.loopIterations;
  if (!it || it.length === 0) return null;
  return {
    loops: it.length,
    passed: it.filter((r) => r.status === 'Passed').length,
    failed: it.filter((r) => r.status === 'Failed').length,
    ending: it.length,
  };
}
