// The expression checker the tools use: the expression lane's check(). Loaded lazily so the analyzer still
// runs (without expression parsing) in a build where the expression module fails to load.
import type { ExprDiagnostic } from '../../shared/expr/contracts';
import type { PropertyObject } from '../../shared/model/property';

export interface ExprChecker { check(source: string, ctx?: PropertyObject): ExprDiagnostic[] }

let cached: ExprChecker | null | undefined;

export async function defaultExpr(): Promise<ExprChecker | undefined> {
  if (cached !== undefined) return cached ?? undefined;
  try {
    const lane = (await import('../../shared/expr/index')) as unknown as Record<string, unknown>;
    cached = typeof lane.check === 'function' ? { check: lane.check as ExprChecker['check'] } : null;
  } catch {
    cached = null;
  }
  return cached ?? undefined;
}
