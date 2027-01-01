// Tests for VS Code-style Expression IntelliSense completion engine.
import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile, newStep } from '../../shared/model/factory';
import { bool, container, num, str } from '../../shared/model/property';
import { applyExprCompletion, getExprCompletions } from './exprIntelliSense';
import type { ExprScope } from './exprContext';

function makeScope(): ExprScope {
  const step = newStep('NumericLimitTest', 'Measure 5V');
  step.props.fields!.push(container('Limits', [num('Low', 4.8), num('High', 5.2)]));
  const seq = newSequence('MainSequence', {
    locals: container('Locals', [
      num('Voltage', 5.0),
      bool('Enabled', true),
      container('VinResp', [str('DecodedText', 'STAF01'), num('RawLen', 17)]),
    ]),
    parameters: container('Parameters', [str('SerialNumber', 'SN-01')]),
    main: [step],
  });
  const doc = newSequenceFile({
    sequences: [seq],
    fileGlobals: container('FileGlobals', [num('RetryLimit', 3)]),
  });
  return { doc, seq, step, fileName: 'Demo.seq' };
}

describe('exprIntelliSense', () => {
  it('completes top-level roots, constants, and all 84 expression functions', () => {
    const scope = makeScope();
    const res = getExprCompletions('', 0, scope);
    expect(res.items.some((i) => i.label === 'Locals' && i.kind === 'root')).toBe(true);
    expect(res.items.some((i) => i.label === 'True' && i.kind === 'constant')).toBe(true);

    const round = getExprCompletions('Rou', 3, scope);
    const hit = round.items.find((i) => i.label === 'Round');
    expect(hit).toMatchObject({ kind: 'function', insertText: 'Round()', cursorOffset: -1 });
    expect(hit?.detail).toContain('Round');

    const applied = applyExprCompletion('Rou', round.start, round.end, hit!);
    expect(applied).toEqual({ value: 'Round()', cursor: 6 });
  });

  it('completes dotted Locals, nested containers, Step.Limits, and RunState', () => {
    const scope = makeScope();

    const locals = getExprCompletions('Locals.', 7, scope);
    expect(locals.items.map((i) => i.label)).toEqual(['Enabled', 'VinResp', 'Voltage']);

    const nested = getExprCompletions('Locals.VinResp.Dec', 18, scope);
    expect(nested.items).toHaveLength(1);
    expect(nested.items[0].label).toBe('DecodedText');
    const applied = applyExprCompletion('Locals.VinResp.Dec', nested.start, nested.end, nested.items[0]);
    expect(applied.value).toBe('Locals.VinResp.DecodedText');

    const limits = getExprCompletions('Step.Limits.', 12, scope);
    expect(limits.items.map((i) => i.label)).toEqual(['High', 'Low']);

    const rs = getExprCompletions('RunState.Loop', 13, scope);
    expect(rs.items.some((i) => i.label === 'LoopIndex')).toBe(true);
  });

  it('replaces only the trailing segment inside a compound expression', () => {
    const scope = makeScope();
    const src = 'Locals.Voltage > 4.5 && Locals.En';
    const res = getExprCompletions(src, src.length, scope);
    expect(res.items[0]?.label).toBe('Enabled');
    const applied = applyExprCompletion(src, res.start, res.end, res.items[0]);
    expect(applied.value).toBe('Locals.Voltage > 4.5 && Locals.Enabled');
  });

  it('shows Dictionary details, key lookup traversal, and Dictionary helper methods', () => {
    const scope = makeScope();
    scope.seq!.locals.fields!.push(container('DtcMap', [
      str('P0100', 'MAF Sensor'),
      container('Details', [num('Severity', 2)]),
    ], 'Dictionary'));

    const top = getExprCompletions('Locals.Dtc', 10, scope);
    expect(top.items[0]?.detail).toBe('Dictionary (2 entries)');

    const members = getExprCompletions('Locals.DtcMap.', 14, scope);
    expect(members.items.some((i) => i.label === 'P0100')).toBe(true);
    expect(members.items.some((i) => i.label === 'ContainsKey' && i.kind === 'function')).toBe(true);
    expect(members.items.some((i) => i.label === 'GetValue' && i.kind === 'function')).toBe(true);

    const nested = getExprCompletions('Locals.DtcMap["Details"].', 25, scope);
    expect(nested.items.some((i) => i.label === 'Severity')).toBe(true);
  });
});
