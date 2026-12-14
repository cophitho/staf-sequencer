// Function table types and argument helpers shared by every function group.
import type { PropertyObject } from '../../model/property';
import { isLValue, type Node } from '../ast';
import { ExprError, type ExprEnv, type ExprValue } from '../contracts';
import type { Evaluator } from '../evaluator';
import { fail, isArrayProp, isProp, readProp, typeLabel } from '../values';

export type Group = 'Array' | 'Numeric' | 'Other' | 'Property' | 'String' | 'Switching' | 'Time';

export interface FnDef {
  name: string;
  group: Group;
  /** NI's syntax line. */
  sig: string;
  /** Behaviour notes for docs/expression-functions.md. */
  notes: string;
  min: number;
  max: number;
  /** Zero-based positions of [Out] parameters and parameters changed in place: they must name a property. */
  out?: number[];
  /** Other names that call this function (ResStr is also GetResourceString). */
  aliases?: string[];
  impl(args: Arg[], fx: FnCtx): ExprValue;
}

export interface FnCtx {
  fn: string;
  ctx: PropertyObject;
  env: ExprEnv;
  ev: Evaluator;
  /** Evaluates another expression in the same context (Evaluate()). */
  evaluate(src: string): ExprValue;
  /** An env hook, or a run-time error naming the function when the host did not provide it. */
  hook<K extends keyof ExprEnv>(name: K): NonNullable<ExprEnv[K]>;
  state: { seed?: number; started: number };
}

/** A lazily evaluated argument. Functions read values, follow output parameters, or short-circuit. */
export class Arg {
  private cache?: { v: ExprValue };
  constructor(private ev: Evaluator, readonly node: Node) {}

  value(): ExprValue {
    if (!this.cache) this.cache = { v: this.ev.evalNode(this.node) };
    return this.cache.v;
  }

  /** The property this argument names, or the PropertyObject it evaluates to (arrays, containers). */
  prop(): PropertyObject | undefined {
    const n = this.node;
    if (n.type === 'ident' || n.type === 'member' || n.type === 'index' || (n.type === 'unary' && n.op === '*')) {
      const loc = this.ev.locate(n);
      if ('prop' in loc) return loc.prop;
      return isProp(loc.value) ? loc.value : undefined;
    }
    const v = this.value();
    return isProp(v) ? v : undefined;
  }

  /** Writes an output parameter. */
  set(v: ExprValue): void {
    if (!isLValue(this.node)) throw new ExprError('An output parameter must be a variable or property.', this.node.start, this.node.end);
    const loc = this.ev.writable(this.node);
    this.ev.write(loc, v);
  }
}

// ---- argument conversion ------------------------------------------------------------------------

const label = (fn: string, k: number) => `${fn}() parameter ${k + 1}`;

export function str(fx: FnCtx, args: Arg[], k: number, def?: string): string {
  const a = args[k];
  if (!a) return def ?? fail(`${label(fx.fn, k)} is required.`);
  const v = a.value();
  if (typeof v === 'string') return v;
  return fail(`${label(fx.fn, k)}: expected String, found ${typeLabel(v)}.`);
}

export function num(fx: FnCtx, args: Arg[], k: number, def?: number): number {
  const a = args[k];
  if (!a) return def ?? fail(`${label(fx.fn, k)} is required.`);
  const v = a.value();
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  return fail(`${label(fx.fn, k)}: expected Number, found ${typeLabel(v)}.`);
}

/** Numbers that may be 64-bit integers (kept exact). */
export function numeric(fx: FnCtx, args: Arg[], k: number): number | bigint {
  const v = args[k].value();
  if (typeof v === 'number' || typeof v === 'bigint') return v;
  return fail(`${label(fx.fn, k)}: expected Number, found ${typeLabel(v)}.`);
}

export function int(fx: FnCtx, args: Arg[], k: number, def?: number): number {
  return Math.trunc(num(fx, args, k, def));
}

export function bool(fx: FnCtx, args: Arg[], k: number, def?: boolean): boolean {
  const a = args[k];
  if (!a) return def ?? fail(`${label(fx.fn, k)} is required.`);
  const v = a.value();
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'bigint') return v !== 0n;
  return fail(`${label(fx.fn, k)}: expected Boolean, found ${typeLabel(v)}.`);
}

/** An array property (needed by functions that change the array or read its bounds). */
export function arrayProp(fx: FnCtx, args: Arg[], k: number): PropertyObject {
  const p = args[k].prop();
  if (p && p.kind === 'Array') return p;
  if (p && p.kind === 'Reference' && isProp(p.value) && isArrayProp(p.value)) return p.value as unknown as PropertyObject;
  const v = p ?? args[k].value();
  if (Array.isArray(v)) return fail(`${label(fx.fn, k)}: pass an array variable or property, not an array constant.`);
  return fail(`${label(fx.fn, k)}: expected Array, found ${typeLabel(v)}.`);
}

/** Array values as a list, from an array property or an array literal. */
export function arrayValues(fx: FnCtx, args: Arg[], k: number): { items: ExprValue[]; prop?: PropertyObject } {
  const v = args[k].value();
  if (Array.isArray(v)) return { items: v };
  if (isArrayProp(v)) return { items: (v.elements ?? []).map(readProp), prop: v };
  return fail(`${label(fx.fn, k)}: expected Array, found ${typeLabel(v)}.`);
}

export const ANY = Number.POSITIVE_INFINITY;
