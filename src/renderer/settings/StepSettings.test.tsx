// Step Settings logic (Task 43): op builders, the precondition model, tab selection, limits text,
// expression fallback checks, and the property tree's value formatting. Pure, no DOM.
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { newStep } from '../../shared/model/factory';
import { bool, container, num } from '../../shared/model/property';
import { applyOpDraft } from '../../shared/ops/apply';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { formatNumber, parseValue } from '../variables/tree';
import { adapterBlocked, adapterInfo } from './adapters';
import { fallbackCheck, FUNCTION_GROUPS, functionNames } from './expr';
import { describeNode, insertNode, parsePrecondition, removeNode, stepConditionExpr, toExpression, toggleGroup, ungroup, type PreNode } from './precondition';
import { changeAdapterOp, describeLimits, insertParam, measurementsOps, moveParam, readMeasurements, readProp, removeParam, settingsSummary, stepPropOps } from './stepOps';
import { tabsFor } from './tabs';
import { prototypeParams } from './SequenceCallEditor';
import { Empty, PaneTitle } from '../dialogs/ui';

function fileWith(step: ReturnType<typeof newStep>) {
  const seq = newSequence('MainSequence', { main: [step] });
  return newSequenceFile({ sequences: [seq] });
}

describe('step property ops', () => {
  it('creates missing containers then sets the leaf', () => {
    const step = newStep('NumericLimitTest', 'Volt', { adapter: 'None' });
    const ops = stepPropOps(step, 'Limits.Low', 2.5, 'Number');
    expect(ops.map((o) => o.op)).toEqual(['insertProperty', 'insertProperty']);
    const doc = fileWith(step);
    for (const op of ops) applyOpDraft(doc, op);
    expect(readProp(doc.sequences[0].main[0], 'Limits.Low', 0)).toBe(2.5);
    // A second edit is one setValue.
    expect(stepPropOps(doc.sequences[0].main[0], 'Limits.Low', 3, 'Number')).toEqual([{ op: 'setValue', target: { tree: 'step', stepId: step.id }, path: 'Limits.Low', value: 3 }]);
  });

  it('keeps the module only between C-style adapters', () => {
    const step = newStep('Action', 'A', { adapter: 'DLL', module: { adapter: 'DLL', path: 'x.dll', entry: 'f', params: [] } });
    const toCvi = changeAdapterOp(step, 'CVI');
    const toPy = changeAdapterOp(step, 'Python');
    expect(toCvi.op === 'setModule' && toCvi.module?.path).toBe('x.dll');
    expect(toPy.op === 'setModule' && toPy.module?.path).toBeUndefined();
  });

  it('edits module parameters by position', () => {
    let p = insertParam([], 0);
    p = insertParam(p, 1);
    expect(p.map((x) => x.name)).toEqual(['Parameter0', 'Parameter1']);
    p = moveParam(p, 1, -1);
    expect(p[0].name).toBe('Parameter1');
    expect(removeParam(p, 0).map((x) => x.name)).toEqual(['Parameter0']);
  });

  it('writes the Multiple Numeric Limit table as Result.Measurement elements', () => {
    const step = newStep('NI_MultipleNumericLimitTest', 'M');
    const doc = fileWith(step);
    const rows = [{ name: 'Vout', low: 1, high: 2, comp: 'GELE', units: 'V' }, { name: 'Iq', low: 0, high: 5, comp: 'LT', units: 'mA' }];
    for (const op of measurementsOps(step, rows)) applyOpDraft(doc, op);
    expect(readMeasurements(doc.sequences[0].main[0])).toEqual(rows);
  });

  it('summarises non-default settings', () => {
    const step = newStep('Action', 'A');
    step.settings.precondition = 'Locals.Go';
    step.settings.looping = { type: 'FixedIterations', iterations: 3 };
    step.settings.runMode = 'Skip';
    const s = settingsSummary(step).join(' | ');
    expect(s).toMatch(/Precondition/);
    expect(s).toMatch(/Loop/);
    expect(s).toMatch(/Skip/);
  });
});

describe('limits text', () => {
  it('reads like the comparison', () => {
    expect(describeLimits('GELE', 1, 5)).toBe('1 <= x <= 5');
    expect(describeLimits('GTLT', 1, 5)).toBe('1 < x < 5');
    expect(describeLimits('LTGT', 1, 5)).toBe('x < 1 or x > 5');
    expect(describeLimits('GE', 3, 0)).toBe('x >= 3');
    expect(describeLimits('LOG', 0, 0)).toMatch(/log/i);
  });
});

describe('precondition builder model', () => {
  const s1 = { id: 'ID#:abc', name: 'Power On' };
  const s2 = { id: 'ID#:def', name: 'Measure' };
  it('round-trips AllOf/AnyOf trees to expressions', () => {
    const tree: PreNode = { kind: 'allOf', children: [{ kind: 'expr', text: stepConditionExpr('Main', s1, 'Passed') }, { kind: 'anyOf', children: [{ kind: 'expr', text: stepConditionExpr('Main', s2, 'Failed') }, { kind: 'expr', text: 'Locals.Force' }] }] };
    const text = toExpression(tree);
    expect(text).toContain('AllOf(');
    expect(text).toContain('AnyOf(');
    expect(text).toContain('RunState.Sequence.Main["ID#:abc"].Result.Status == "Passed"');
    expect(toExpression(parsePrecondition(text))).toBe(text);
  });
  it('names steps in the tree', () => {
    const n: PreNode = { kind: 'expr', text: stepConditionExpr('Main', s1, 'Passed') };
    expect(describeNode(n, (id) => (id === s1.id ? s1.name : undefined))).toBe("Step 'Power On' passed");
  });
  it('inserts, toggles, ungroups and removes', () => {
    let root: PreNode = { kind: 'allOf', children: [] };
    [root] = insertNode(root, [], { kind: 'expr', text: 'A' });
    [root] = insertNode(root, [], { kind: 'anyOf', children: [{ kind: 'expr', text: 'B' }] });
    expect(toExpression(root)).toBe('AllOf(A, AnyOf(B))');
    root = toggleGroup(root, [1]);
    expect(toExpression(root)).toBe('AllOf(A, AllOf(B))');
    root = ungroup(root, [1]);
    expect(toExpression(root)).toBe('AllOf(A, B)');
    root = removeNode(root, [0]);
    expect(toExpression(root)).toBe('B');
  });
});

describe('tabs', () => {
  it('shows Module and limits for a numeric test without a registered type', () => {
    const t = tabsFor(newStep('NumericLimitTest', 'N', { adapter: 'LabVIEW' }));
    expect(t.module).toBe(true);
    expect(t.edit.map((e) => e.editor)).toContain('numericLimits');
  });
  it('maps NI flow types to the flow editor', () => {
    const t = tabsFor(newStep('NI_Flow_If', 'If'));
    expect(t.flow).toBe('If');
    expect(t.edit[0]?.editor).toBe('flow');
    expect(t.module).toBe(false);
  });
});

describe('expressions', () => {
  it('lists all 84 function names', () => {
    const fallback = Object.values(FUNCTION_GROUPS).flat();
    expect(fallback.length).toBe(84);
    expect(Object.values(functionNames()).flat().length).toBeGreaterThanOrEqual(84);
  });
  it('fallback check flags unbalanced input and unknown functions', () => {
    expect(fallbackCheck('Locals.A + (1')).not.toHaveLength(0);
    expect(fallbackCheck('"abc')).not.toHaveLength(0);
    expect(fallbackCheck('Bogus(1)').some((d) => /Bogus/.test(d.message))).toBe(true);
    expect(fallbackCheck('Round(Locals.X, 2) == 3')).toHaveLength(0);
  });
});

describe('adapters and sequence calls', () => {
  it('blocks Windows-only adapters on macOS with a reason', () => {
    expect(adapterBlocked('ActiveX', 'darwin')).toMatch(/Windows/);
    expect(adapterBlocked('Python', 'darwin')).toBeNull();
    expect(adapterInfo('Nope').id).toBe('Nope');
  });
  it('loads a prototype and keeps values already set', () => {
    const target = newSequence('Sub', { parameters: container('Parameters', [num('Gain', 1), bool('Enable')]) });
    const params = prototypeParams(target, [{ name: 'gain', direction: 'in', valueExpr: 'Locals.G', useDefault: false }]);
    expect(params.map((p) => [p.name, p.valueExpr, p.useDefault])).toEqual([['Gain', 'Locals.G', false], ['Enable', '', true]]);
  });
});

describe('variable values', () => {
  it('formats numbers with TestStand formats', () => {
    expect(formatNumber(255, '%#x')).toBe('0xff');
    expect(formatNumber(3.14159, '%.2f')).toBe('3.14');
    expect(formatNumber(10n, '%b')).toBe('1010');
    expect(formatNumber(0.1 + 0.2)).toBe('0.3');
  });
  it('parses typed values per kind', () => {
    expect(parseValue(num('N', 0), '0x10')).toEqual({ value: 16 });
    expect(parseValue(num('I', 0n, 'Int64'), '42')).toEqual({ value: 42n });
    expect(parseValue(bool('B'), 'true')).toEqual({ value: true });
    expect(parseValue(num('N', 0), 'abc')).toHaveProperty('error');
  });
});

describe('render smoke', () => {
  it('renders the empty pane text', () => {
    const html = renderToString(<div><PaneTitle>Step Settings</PaneTitle><Empty>There are no steps selected.</Empty></div>);
    expect(html).toContain('There are no steps selected.');
  });
});
