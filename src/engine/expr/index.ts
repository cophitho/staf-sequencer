// The expression API the engine uses: the full TestStand expression language (src/shared/expr, Task 7).
// mini.ts stays only as a fallback a test can plug in with setExprApi.
import type { ExprApi } from '../../shared/expr/contracts';
import { expr } from '../../shared/expr/index';

let api: ExprApi = expr;

export function exprApi(): ExprApi {
  return api;
}

/** Lets a host or a test plug in another implementation. */
export function setExprApi(next: ExprApi): void {
  api = next;
}
