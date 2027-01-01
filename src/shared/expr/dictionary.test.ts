// Tests for Dictionary / Container key indexing, upsert assignment, methods, and check() rules.
import { describe, expect, it } from 'vitest';
import { container, num, str } from '../model/property';
import { check } from './check';
import { Evaluator } from './evaluator';

function makeCtx() {
  return container('Ctx', [
    container('Locals', [
      container('Dict', [str('P0100', 'MAF Sensor'), num('Retry', 3)], 'Dictionary'),
      container('Plain', [str('Alpha', 'A')]),
      str('Key', 'P0100'),
    ]),
  ]);
}

describe('Dictionary indexing and methods', () => {
  it('reads entries by literal key and variable key', () => {
    const ctx = makeCtx();
    const ev = new Evaluator(ctx);
    expect(ev.run('Locals.Dict["P0100"]')).toBe('MAF Sensor');
    expect(ev.run('Locals.Dict["p0100"]')).toBe('MAF Sensor');
    expect(ev.run('Locals.Dict[Locals.Key]')).toBe('MAF Sensor');
    expect(ev.run('Locals.Dict["Retry"]')).toBe(3);
    expect(() => ev.run('Locals.Dict["Missing"]')).toThrow(/not found/i);
  });

  it('upserts new and existing keys including dynamic type changes', () => {
    const ctx = makeCtx();
    const ev = new Evaluator(ctx);
    expect(ev.run('Locals.Dict["U0100"] = "Lost Comm"')).toBe('Lost Comm');
    expect(ev.run('Locals.Dict["U0100"]')).toBe('Lost Comm');
    const assignedArr = ev.run('Locals.Dict["0x22"] = {1, 2, 3}') as { kind: string; elements?: { value?: unknown }[] };
    expect(assignedArr.kind).toBe('Array');
    expect(assignedArr.elements?.map((e) => e.value)).toEqual([1, 2, 3]);
    expect(ev.run('Locals.Dict["0x22"][1]')).toBe(2);
    // Replace Number with String on a Dictionary
    expect(ev.run('Locals.Dict["Retry"] = "three"')).toBe('three');
    expect(ev.run('Locals.Dict["Retry"]')).toBe('three');
  });

  it('supports ContainsKey, GetValue, SetValue, Remove, Keys, and Count', () => {
    const ctx = makeCtx();
    const ev = new Evaluator(ctx);
    expect(ev.run('Locals.Dict.ContainsKey("P0100")')).toBe(true);
    expect(ev.run('Locals.Dict.ContainsKey("NONE")')).toBe(false);
    expect(ev.run('Locals.Dict.GetValue("P0100")')).toBe('MAF Sensor');
    expect(ev.run('Locals.Dict.GetValue("NONE", "fallback")')).toBe('fallback');
    expect(() => ev.run('Locals.Dict.GetValue("NONE")')).toThrow(/not found/i);
    expect(ev.run('Locals.Dict.SetValue("NewCode", 42)')).toBe(42);
    expect(ev.run('Locals.Dict["NewCode"]')).toBe(42);
    expect(ev.run('Locals.Dict.Count()')).toBe(3);
    expect(ev.run('Locals.Dict.Keys()')).toEqual(['P0100', 'Retry', 'NewCode']);
    expect(ev.run('Locals.Dict.Remove("Retry")')).toBe(true);
    expect(ev.run('Locals.Dict.Remove("Retry")')).toBe(false);
    expect(ev.run('Locals.Dict.Count()')).toBe(2);
  });

  it('check() accepts Dictionary bracket and dynamic member lookups without warning', () => {
    const ctx = makeCtx();
    expect(check('Locals.Dict["P0100"]', ctx)).toEqual([]);
    expect(check('Locals.Dict.DynamicKey', ctx)).toEqual([]);
    // Non-dictionary containers still warn on unknown dotted properties.
    const warn = check('Locals.Plain.Nope', ctx);
    expect(warn).toHaveLength(1);
    expect(warn[0].severity).toBe('warning');
  });
});
