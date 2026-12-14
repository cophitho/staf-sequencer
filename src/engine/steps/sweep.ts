// Sweep Loop test vectors (Task 18): the value sequences of each strategy, and how nesting levels combine
// them. Parameters at the same level advance together; each deeper level runs completely for every value
// of the level above (level 0 is outermost). Values are computed lazily so Stop = INF sweeps work.
// Semantics and the example tables: NI docs: steps/*-sweep-parameter-strategy.txt.

export type Distribution = 'Linear' | 'GeometricProgression' | 'Decade' | 'Octave';

/** A lazily indexed value sequence. `count` may be Infinity; Constant and Capture Value have no count. */
export interface ValueSeq { count: number | undefined; at(i: number): unknown }

const round = (v: number) => (Number.isFinite(v) ? Number.parseFloat(v.toPrecision(13)) : v);
const EPS = 1e-12;

/** Start, Stop, Step: Linear adds Step, Geometric Progression multiplies by it. */
export function startStopStep(start: number, stop: number, step: number, dist: Distribution = 'Linear'): ValueSeq {
  if (dist === 'GeometricProgression') {
    if (step <= 0 || step === 1 || start === 0) throw new Error('A geometric sweep needs a nonzero Start and a positive Step other than 1.');
    const up = Math.abs(stop) >= Math.abs(start);
    if ((step > 1) !== up && Number.isFinite(stop)) return { count: 1, at: () => start };
    const count = Number.isFinite(stop) ? Math.floor(Math.log(stop / start) / Math.log(step) + EPS) + 1 : Infinity;
    return { count, at: (i) => round(start * step ** i) };
  }
  if (step === 0) throw new Error('The sweep Step cannot be 0.');
  if ((stop - start) * step < 0 && Number.isFinite(stop)) return { count: 1, at: () => start };
  const count = Number.isFinite(stop) ? Math.floor((stop - start) / step + EPS) + 1 : Infinity;
  return { count, at: (i) => round(start + i * step) };
}

/** Start, Stop, Count. Decade and Octave place Count points per decade or octave. */
export function startStopCount(start: number, stop: number, count: number, dist: Distribution = 'Linear'): ValueSeq {
  if (!Number.isInteger(count) || count < (dist === 'Decade' || dist === 'Octave' ? 1 : 2)) {
    throw new Error(`The number of sweep points must be an integer of at least 2 (got ${count}).`);
  }
  if (dist === 'Linear') return { count, at: (i) => round(start + ((stop - start) * i) / (count - 1)) };
  if (start <= 0 || stop <= 0) throw new Error('Logarithmic sweeps need positive Start and Stop values.');
  if (dist === 'GeometricProgression') {
    const r = (stop / start) ** (1 / (count - 1));
    return { count, at: (i) => (i === count - 1 ? stop : round(start * r ** i)) };
  }
  const base = dist === 'Decade' ? 10 : 2;
  const ratio = base ** ((stop >= start ? 1 : -1) / count);
  const n = Math.floor(Math.abs(Math.log(stop / start) / Math.log(ratio)) + EPS) + 1;
  return { count: n, at: (i) => round(start * ratio ** i) };
}

export const arraySeq = (values: unknown[]): ValueSeq => ({ count: values.length, at: (i) => values[i] });
export const constantSeq = (v: unknown): ValueSeq => ({ count: undefined, at: () => v });

export interface SweepParam<P = unknown> { level: number; seq: ValueSeq; param: P }
export interface Vector<P = unknown> {
  /** Linear iteration offset. */
  offset: number;
  /** Offset within each level, outermost first. */
  levelOffsets: number[];
  values: { param: P; value: unknown }[];
}

/** Iterates the test vectors of a set of parameters. */
export class VectorPlan<P = unknown> {
  readonly levels: number[];
  readonly levelCounts: number[];
  private byLevel: Map<number, SweepParam<P>[]>;

  constructor(readonly params: SweepParam<P>[]) {
    this.byLevel = new Map();
    for (const p of params) {
      const list = this.byLevel.get(p.level) ?? [];
      list.push(p);
      this.byLevel.set(p.level, list);
    }
    this.levels = [...this.byLevel.keys()].sort((a, b) => a - b);
    this.levelCounts = this.levels.map((l) => {
      const counts = this.byLevel.get(l)!.map((p) => p.seq.count).filter((c): c is number => c !== undefined);
      if (!counts.length) return 1; // only constants: one value per pass
      const c = counts[0];
      if (counts.some((x) => x !== c)) {
        throw new Error(`The parameters at nesting level ${l} have different numbers of values (${counts.join(', ')}); parameters at the same level advance together and must match.`);
      }
      return c;
    });
  }

  /** Total number of test vectors (Infinity for an unbounded sweep). */
  get count(): number { return this.levelCounts.reduce((a, b) => a * b, 1); }

  /** The vector at a linear offset (inner levels change fastest). */
  at(offset: number): Vector<P> {
    const levelOffsets = new Array<number>(this.levels.length).fill(0);
    let rest = offset;
    for (let k = this.levels.length - 1; k >= 0; k--) {
      const c = this.levelCounts[k];
      if (Number.isFinite(c)) { levelOffsets[k] = rest % c; rest = Math.floor(rest / c); }
      else { levelOffsets[k] = rest; rest = 0; }
    }
    const values: Vector<P>['values'] = [];
    this.levels.forEach((l, k) => { for (const p of this.byLevel.get(l)!) values.push({ param: p.param, value: p.seq.at(levelOffsets[k]) }); });
    return { offset, levelOffsets, values };
  }
}

/** Iteration text, one bracketed offset per nesting level: "[1][0]". */
export const iterationText = (v: Vector): string => v.levelOffsets.map((o) => `[${o}]`).join('');
