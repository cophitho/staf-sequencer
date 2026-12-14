// The TestStand expression language (plan Task 7). Every other lane imports expressions from here only.
// Parsed and interpreted by our own code: never eval, Function or vm (Global Constraints).
import type { PropertyObject } from '../model/property';
import { check as checkImpl } from './check';
import type { ExprApi, ExprDiagnostic, ExprEnv, ExprValue } from './contracts';
import { Evaluator, stamp } from './evaluator';
import { functionNames as names } from './functions';
import { truthy } from './values';

export { ExprError } from './contracts';
export type { ExprApi, ExprDiagnostic, ExprEnv, ExprValue, SwitchOptions, TargetNameOptions } from './contracts';

/** Parses and type-checks; never throws. */
export function check(source: string, ctx?: PropertyObject): ExprDiagnostic[] {
  return checkImpl(source, ctx);
}

/** Evaluates against a context container whose fields are the roots (Locals, Parameters, ...). Throws ExprError. */
export function evaluate(source: string, ctx: PropertyObject, env?: ExprEnv): ExprValue {
  return new Evaluator(ctx, env).run(source);
}

/** Evaluates a condition. An empty expression is True (an empty precondition always runs the step). */
export function evaluateBool(source: string, ctx: PropertyObject, env?: ExprEnv): boolean {
  if (source.trim() === '') return true;
  const v = new Evaluator(ctx, env).run(source);
  try {
    return truthy(v);
  } catch (e) {
    throw stamp(e, { start: 0, end: source.length });
  }
}

/** All supported functions, grouped as in NI's docs. */
export function functionNames(): Record<string, string[]> {
  return names();
}

export const expr: ExprApi = { check, evaluate, evaluateBool, functionNames };
