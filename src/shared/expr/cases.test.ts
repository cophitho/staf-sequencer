// One table-driven case file per expression function (cases/<Name>.json), from NI's documented semantics
// and examples (cases marked "ni": true come from NI's pages in NI docs: expr/).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flagNames } from '../model/flags';
import { resolve } from '../model/property';
import { check, evaluate, ExprError, functionNames } from './index';
import { buildCtx, buildEnv, normalize, same, type Json, type Recorder } from './testing';

interface Case {
  expr: string;
  ni?: boolean;
  note?: string;
  ctx?: Json;
  env?: Record<string, Json>;
  result?: Json;
  approx?: boolean;
  error?: string;
  after?: Record<string, Json>;
  afterFlags?: Record<string, string>;
  calls?: Json[];
  check?: { message?: string; start?: number; end?: number; severity?: string }[];
}
interface CaseFile { function: string; group: string; source: string; ctx?: Json; env?: Record<string, Json>; cases: Case[] }

const dir = join(__dirname, 'cases');
const files: CaseFile[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as CaseFile);

describe('one table-driven case file per function', () => {
  it('covers all 84 functions, each in its NI group, with at least two cases', () => {
    const names = functionNames();
    const all = Object.entries(names).flatMap(([g, ns]) => ns.map((n) => `${g}:${n}`)).sort();
    expect(all).toHaveLength(84);
    expect(files.map((f) => `${f.group}:${f.function}`).sort()).toEqual(all);
    for (const f of files) expect(f.cases.length, f.function).toBeGreaterThanOrEqual(2);
  });
});

for (const file of files) {
  describe(file.function, () => {
    file.cases.forEach((c, k) => {
      it(`${k + 1}. ${c.expr}${c.ni ? ' (NI)' : ''}`, () => {
        const ctx = buildCtx(c.ctx ?? file.ctx);
        const rec: Recorder = { calls: [] };
        const env = buildEnv({ ...(file.env ?? {}), ...(c.env ?? {}) }, rec);
        if (c.check) {
          const diags = check(c.expr, ctx).map((d) => {
            const want = c.check!.find((w) => w.message === d.message);
            return want ? Object.fromEntries(Object.keys(want).map((key) => [key, (d as unknown as Record<string, unknown>)[key]])) : d;
          });
          expect(diags).toEqual(c.check);
        }
        if (c.error !== undefined) {
          let err: unknown;
          try { evaluate(c.expr, ctx, env); } catch (e) { err = e; }
          expect(err, 'expected an ExprError').toBeInstanceOf(ExprError);
          expect((err as ExprError).message.toLowerCase()).toContain(c.error.toLowerCase());
          // Every run-time error carries a span inside the expression.
          expect((err as ExprError).end).toBeGreaterThan((err as ExprError).start);
          expect((err as ExprError).end).toBeLessThanOrEqual(c.expr.length + 1);
          return;
        }
        const result = evaluate(c.expr, ctx, env);
        if ('result' in c) {
          const got = normalize(result);
          expect(same(got, c.result as Json, c.approx), `got ${JSON.stringify(got)}`).toBe(true);
        }
        for (const [lookup, want] of Object.entries(c.after ?? {})) {
          const p = resolve(ctx, lookup);
          expect(p, lookup).toBeDefined();
          expect(normalize(p!), lookup).toEqual(want);
        }
        for (const [lookup, want] of Object.entries(c.afterFlags ?? {})) {
          expect(flagNames(resolve(ctx, lookup)!.flags).join(','), lookup).toBe(want);
        }
        if (c.calls) expect(rec.calls).toEqual(c.calls);
      });
    });
  });
}
