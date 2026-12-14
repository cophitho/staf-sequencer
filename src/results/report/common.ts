// What every report format shares: which records appear (filter), how arrays are trimmed, and how the
// additional results of a record are classified. Pure; the renderer's Report view uses it too.
import type { ResultRecord, UutResult } from '../../engine/contracts';
import { compileFilter, type ResultFilter } from '../filter';
import { asAnalogWaveform, asDigitalWaveform, asHyperlink, asImage, asNumericArray } from '../model';
import { filterExpression, type ReportOptions } from './options';

export interface ReportCtx {
  o: ReportOptions;
  keep: ResultFilter;
}

export function reportCtx(o: ReportOptions): ReportCtx {
  let keep: ResultFilter;
  try { keep = compileFilter(filterExpression(o)); } catch { keep = () => true; }
  return { o, keep };
}

/** A record appears when it passes the filter, or when one of its children does (to keep the call path). */
export function included(ctx: ReportCtx, rec: ResultRecord): boolean {
  if (ctx.keep(rec)) return true;
  return !!rec.children?.some((c) => included(ctx, c));
}

/** Applies the Report Options array filter (Include All / Up To Max / Exclude If Larger / Decimate). */
export function trimArray<T>(arr: T[], o: ReportOptions): T[] | null {
  const max = Math.max(1, o.arrays.maxElements);
  if (arr.length <= max) return arr;
  switch (o.arrays.filter) {
    case 'upToMax': return arr.slice(0, max);
    case 'excludeIfLarger': return null;
    case 'decimate': {
      const out: T[] = [];
      const step = arr.length / max;
      for (let i = 0; i < max; i++) out.push(arr[Math.floor(i * step)]);
      return out;
    }
    default: return arr;
  }
}

export type Extra =
  | { kind: 'scalar'; name: string; value: unknown }
  | { kind: 'array'; name: string; values: number[] | number[][]; total: number }
  | { kind: 'analog'; name: string; t0: number; dt: number; Y: number[]; total: number }
  | { kind: 'digital'; name: string; t0: number; dt: number; transitions: number[]; data: number[] | number[][] }
  | { kind: 'link'; name: string; href: string; text: string }
  | { kind: 'image'; name: string; src: string; alt: string };

/** Classifies a record's additional results for display. Array data is trimmed per the options. */
export function extrasOf(rec: ResultRecord, o: ReportOptions): Extra[] {
  const out: Extra[] = [];
  for (const a of rec.additional ?? []) {
    const link = asHyperlink(a.value);
    if (link) { out.push({ kind: 'link', name: a.name, href: link.href, text: link.text ?? link.href }); continue; }
    const img = asImage(a.value);
    if (img) { out.push({ kind: 'image', name: a.name, src: img.src, alt: img.alt ?? a.name }); continue; }
    const wf = asAnalogWaveform(a.value);
    if (wf) {
      if (o.arrays.mode === 'none') continue;
      const Y = trimArray(wf.Y, o);
      if (Y) out.push({ kind: 'analog', name: a.name, t0: wf.t0, dt: wf.dt, Y, total: wf.Y.length });
      continue;
    }
    const dw = asDigitalWaveform(a.value);
    if (dw) { if (o.arrays.mode !== 'none') out.push({ kind: 'digital', name: a.name, ...dw }); continue; }
    const arr = asNumericArray(a.value);
    if (arr) {
      if (o.arrays.mode === 'none') continue;
      const v = trimArray(arr as unknown[], o) as number[] | number[][] | null;
      if (v) out.push({ kind: 'array', name: a.name, values: v, total: arr.length });
      continue;
    }
    out.push({ kind: 'scalar', name: a.name, value: a.value });
  }
  return out;
}

/** Report title per UUT, the same text TestStand's reports use. */
export const uutTitle = (u: UutResult) => (u.serialNumber ? 'UUT Report' : 'Report');

/** Sequence name for a list of records (they share a sequence). */
export const seqName = (recs: ResultRecord[], fallback: string) => recs[0]?.sequencePath[recs[0].sequencePath.length - 1] ?? fallback;
