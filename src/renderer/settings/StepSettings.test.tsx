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
import {
  appendDotNetChainSegment,
  applyComMember,
  applyDllFunction,
  applyDotNetInvocation,
  applyExecutableOutputs,
  applyLabViewTerminals,
  applyPythonMember,
  applyScpiPreset,
  canChainReturnType,
  formatChainExpression,
  formatChainMenuLabel,
  formatComMemberLabel,
  formatDllFunctionLabel,
  formatDotNetMemberLabel,
  formatDotNetSignatureParts,
  formatFriendlyDotNetType,
  formatPythonMemberLabel,
  groupDotNetParams,
  isExpandableDotNetType,
  isObjectRefType,
  popDotNetChainSegment,
  SCPI_PRESETS,
  type DotNetChainStep,
} from './modulePrototypes';
import { ParamsTable } from './ParamsTable';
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

describe('module prototype helpers (.NET & C/C++ DLL)', () => {
  it('applies .NET constructor, static method, instance method with out params, and property get/set while preserving valueExpr', () => {
    const base = { adapter: 'DotNet' as const, path: 'Bench.dll', params: [{ name: 'serial', valueExpr: '"SN-1"', direction: 'in' as const }], extra: { objectRef: 'Locals.Sim' } };
    const ctor = { kind: 'constructor' as const, name: '.ctor', isStatic: false, params: [{ name: 'serial', type: 'System.String', direction: 'in' as const }] };
    expect(formatDotNetMemberLabel(ctor, 'Staf.Bench')).toBe('Bench(string serial)  [Create Object]');
    const afterCtor = applyDotNetInvocation(base, 'Staf.Bench', ctor);
    expect(afterCtor.member).toBeUndefined();
    expect(afterCtor.extra).toMatchObject({ memberKind: 'constructor', static: false, instance: 'Locals.Sim', callType: 'Create Object' });
    expect(afterCtor.params).toEqual([{ name: 'serial', valueExpr: '"SN-1"', direction: 'in', type: 'System.String' }]);

    const staticM = { kind: 'method' as const, name: 'GetBits', isStatic: true, returnType: 'System.Int32', params: [] };
    expect(formatDotNetMemberLabel(staticM, 'Staf.Bench')).toBe('GetBits() -> int  (static)');
    const afterStatic = applyDotNetInvocation(afterCtor, 'Staf.Bench', staticM);
    expect(afterStatic.extra).toMatchObject({ memberKind: 'method', static: true, callType: 'Call Static Method' });
    expect(afterStatic.params).toEqual([{ name: 'return', valueExpr: '', direction: 'return', type: 'System.Int32' }]);

    const outM = {
      kind: 'method' as const, name: 'SelfTest', isStatic: false, returnType: 'System.Boolean',
      params: [{ name: 'leakage', type: 'System.Double', direction: 'out' as const }],
    };
    const afterOut = applyDotNetInvocation({ ...afterCtor, params: [{ name: 'leakage', valueExpr: 'Locals.L', direction: 'out' }] }, 'Staf.Bench', outM);
    expect(afterOut.params).toEqual([
      { name: 'leakage', valueExpr: 'Locals.L', direction: 'out', type: 'System.Double' },
      { name: 'return', valueExpr: '', direction: 'return', type: 'System.Boolean' },
    ]);

    const prop = { kind: 'property' as const, name: 'Serial', isStatic: false, type: 'System.String', canRead: true, canWrite: true };
    expect(formatDotNetMemberLabel(prop, 'Staf.Bench', 'get')).toBe('Serial  [get: string]');
    expect(applyDotNetInvocation(afterCtor, 'Staf.Bench', prop, 'set').params).toEqual([{ name: 'value', valueExpr: '', direction: 'in', type: 'System.String' }]);
    expect(applyDotNetInvocation(afterCtor, 'Staf.Bench', prop, 'get').params).toEqual([{ name: 'return', valueExpr: '', direction: 'return', type: 'System.String' }]);
  });

  it('applies native DLL function prototypes with bufferSize and preserves existing valueExpr', () => {
    const fn = {
      name: 'FormatTag',
      convention: 'stdcall' as const,
      returnType: 'int32',
      fromHeader: true,
      params: [
        { name: 'serial', type: 'const char *', direction: 'in' as const },
        { name: 'outBuf', type: 'char *', direction: 'out' as const, isStringBuffer: true },
        { name: 'return', type: 'int32', direction: 'return' as const },
      ],
    };
    expect(formatDllFunctionLabel(fn)).toBe('int32 FormatTag(const char * serial, char * outBuf)  [stdcall]');
    const updated = applyDllFunction(
      { adapter: 'DLL', path: 'sim.dll', params: [{ name: 'serial', valueExpr: '"UUT1"', direction: 'in' }] },
      fn,
      'sim.h',
    );
    expect(updated.entry).toBe('FormatTag');
    expect(updated.extra).toMatchObject({ callingConvention: 'stdcall', header: 'sim.h' });
    expect(updated.params).toEqual([
      { name: 'serial', valueExpr: '"UUT1"', direction: 'in', type: 'const char *' },
      { name: 'outBuf', valueExpr: '', direction: 'out', type: 'char *', extra: { bufferSize: 64 } },
      { name: 'return', valueExpr: '', direction: 'return', type: 'int32' },
    ]);
  });

  it('builds, formats, and pops chained .NET invocations', () => {
    expect(canChainReturnType('System.Void')).toBe(false);
    expect(canChainReturnType('System.Double')).toBe(false);
    expect(canChainReturnType('System.String')).toBe(true);
    expect(canChainReturnType('Microsoft.ManagementConsole.ScopeNode')).toBe(true);

    const ctor = { kind: 'constructor' as const, name: '.ctor', isStatic: false, params: [{ name: 'serial', type: 'System.String', direction: 'in' as const }] };
    const start = applyDotNetInvocation({ adapter: 'DotNet', path: 'Bench.dll', params: [] }, 'Staf.Bench', ctor);
    const scopeProp = { kind: 'property' as const, name: 'ScopeNode', isStatic: false, type: 'Staf.ScopeNode', canRead: true, canWrite: false };
    expect(formatChainMenuLabel(scopeProp, 'Staf.Bench', 'get')).toBe('ScopeNode - Get');
    const dispProp = { kind: 'property' as const, name: 'DisplayName', isStatic: false, type: 'System.String', canRead: true, canWrite: true };
    expect(formatChainMenuLabel(dispProp, 'Staf.ScopeNode', 'set')).toBe('DisplayName - Set');

    const step1 = appendDotNetChainSegment(start, 'Staf.Bench', scopeProp, 'get');
    const step2 = appendDotNetChainSegment(step1, 'Staf.Bench', dispProp, 'get');
    expect(formatChainExpression('Staf.Bench', step2.extra!.chain as DotNetChainStep[])).toBe('Bench().ScopeNode.DisplayName');
    expect(step2.params.map((p) => p.extra?.segmentIndex)).toEqual([0, 1, 2]);

    const poppedOnce = popDotNetChainSegment(step2);
    expect((poppedOnce.extra!.chain as DotNetChainStep[])).toHaveLength(2);
    const poppedAll = popDotNetChainSegment(poppedOnce);
    expect(poppedAll.extra!.chain).toBeUndefined();
    expect(poppedAll.params).toHaveLength(1);
    expect(poppedAll.params[0].extra?.segmentIndex).toBeUndefined();

    // Propagates XML Help documentation comments onto params and return value.
    const documented = {
      kind: 'method' as const,
      name: 'Send',
      isStatic: false,
      returnType: 'System.Boolean',
      doc: 'Sends one frame.',
      returnDoc: 'True if queued.',
      params: [{ name: 'id', type: 'System.Int32', direction: 'in' as const, doc: 'Arbitration ID.' }],
    };
    const afterDoc = applyDotNetInvocation({ adapter: 'DotNet', path: 'ComLIB.dll', params: [] }, 'ComLIB.Can', documented);
    expect(afterDoc.params[0].extra?.doc).toBe('Arbitration ID.');
    expect(afterDoc.params[1].extra?.doc).toBe('True if queued.');
  });

  it('populates Python, LabVIEW, COM, SCPI, and Executable module prototypes while preserving valueExpr', () => {
    // Python
    const pyFn = {
      kind: 'function' as const,
      name: 'measure',
      returnType: 'float',
      doc: 'Measure rail.',
      params: [{ name: 'rail', type: 'int' }, { name: 'load', type: 'float', hasDefault: true, defaultValue: '1.0' }],
    };
    expect(formatPythonMemberLabel(pyFn)).toBe('measure(rail: int, load: float = 1.0) -> float');
    const pyOut = applyPythonMember({ adapter: 'Python', path: 'bench.py', params: [{ name: 'rail', valueExpr: '1', direction: 'in' }] }, undefined, pyFn);
    expect(pyOut.extra).toMatchObject({ scope: 'module', operation: 'call' });
    expect(pyOut.params.map((p) => [p.name, p.valueExpr, p.direction, Boolean(p.useDefault)])).toEqual([
      ['rail', '1', 'in', false],
      ['load', '', 'in', true],
      ['return', '', 'return', false],
    ]);

    // LabVIEW
    const lvOut = applyLabViewTerminals(
      { adapter: 'LabVIEW', path: 'test.vi', params: [{ name: 'error out', valueExpr: 'Locals.Err', direction: 'out' }] },
      [
        { name: 'error in (no error)', type: 'Container', direction: 'in', required: 'optional', doc: 'Input error cluster.' },
        { name: 'error out', type: 'Container', direction: 'out', required: 'recommended', doc: 'Output error cluster.' },
      ],
    );
    expect(lvOut.params[0]).toMatchObject({ name: 'error in (no error)', useDefault: true, extra: { doc: 'Input error cluster.' } });
    expect(lvOut.params[1]).toMatchObject({ name: 'error out', valueExpr: 'Locals.Err' });

    // COM
    const comM = { kind: 'method' as const, name: 'Add', returnType: 'Void', doc: 'Adds key/value.', params: [{ name: 'Key', type: 'Variant', direction: 'in' as const }, { name: 'Item', type: 'Variant', direction: 'in' as const }] };
    expect(formatComMemberLabel(comM)).toBe('Add(Variant Key, Variant Item)');
    const comOut = applyComMember({ adapter: 'ActiveX', params: [] }, 'Scripting.Dictionary', comM);
    expect(comOut.extra).toMatchObject({ progId: 'Scripting.Dictionary', memberKind: 'method' });
    expect(comOut.params.map((p) => p.name)).toEqual(['Key', 'Item']);

    // SCPI
    const idn = SCPI_PRESETS.find((p) => p.command === '*IDN?')!;
    const scpiOut = applyScpiPreset({ adapter: 'SCPI', params: [] }, idn);
    expect(scpiOut.entry).toBe('*IDN?');
    expect(scpiOut.params[0]).toMatchObject({ name: 'Idn', direction: 'out', type: 'String' });

    // Executable
    const exeOut = applyExecutableOutputs({ adapter: 'Executable', path: 'tool.exe', params: [{ name: 'ExitCode', valueExpr: 'Locals.Rc', direction: 'return' }] });
    expect(exeOut.params.map((p) => [p.name, p.valueExpr, p.direction])).toEqual([
      ['ExitCode', 'Locals.Rc', 'return'],
      ['StdOut', '', 'out'],
      ['StdErr', '', 'out'],
    ]);
  });

  it('formats friendly .NET types, detects object refs, groups params, and renders grouped ParamsTable', () => {
    expect(formatFriendlyDotNetType('System.String')).toBe('String (System.String)');
    expect(formatFriendlyDotNetType('System.Boolean')).toBe('Boolean (System.Boolean)');
    expect(formatFriendlyDotNetType('System.Int32')).toBe('Number (Int32)');
    expect(formatFriendlyDotNetType('System.Double')).toBe('Number (Double)');
    expect(formatFriendlyDotNetType('System.Void')).toBe('Void');
    expect(formatFriendlyDotNetType('ComLIB.Automation.AutomationManager')).toBe('Object Reference (ComLIB.Automation.AutomationManager)');

    expect(isObjectRefType('System.String')).toBe(false);
    expect(isObjectRefType('System.Int32')).toBe(false);
    expect(isObjectRefType('System.Boolean')).toBe(false);
    expect(isObjectRefType('System.Void')).toBe(false);
    expect(isObjectRefType('ComLIB.Automation.AutomationManager')).toBe(true);

    const mod = {
      adapter: 'DotNet' as const,
      path: 'ComLIB.dll',
      className: 'ComLIB.Automation.AutomationManager',
      params: [
        { name: 'configurationFilePath', type: 'System.String', direction: 'in' as const, valueExpr: 'Locals.Cfg', extra: { doc: 'Config path' } },
        { name: 'errorMessage', type: 'System.String', direction: 'out' as const, valueExpr: '' },
        { name: 'errorOccurred', type: 'System.Boolean', direction: 'out' as const, valueExpr: '' },
        { name: 'errorCode', type: 'System.Int32', direction: 'out' as const, valueExpr: '' },
        { name: 'return', type: 'ComLIB.Automation.AutomationManager', direction: 'return' as const, valueExpr: 'Locals.Mgr' },
      ],
      extra: { memberKind: 'constructor', static: false, instance: 'Locals.Mgr' },
    };

    const sig = formatDotNetSignatureParts(mod);
    expect(sig.segments).toEqual([{
      label: 'AutomationManager',
      paramsText: '(System.String, System.String ByRef, Boolean ByRef, Int32 ByRef)',
      isCtor: true,
    }]);

    const groups = groupDotNetParams(mod);
    expect(groups).toHaveLength(1);
    expect(groups[0].title).toBe('AutomationManager');
    // Return Value must be sorted first in the group
    expect(mod.params[groups[0].paramIndices[0]].direction).toBe('return');

    const html = renderToString(
      <ParamsTable params={mod.params} onChange={() => undefined} showDispose groups={groups} />,
    );
    expect(html).toContain('AutomationManager');
    expect(html).toContain('Return Value');
    expect(html).toContain('Object Reference (ComLIB.Automation.AutomationManager)');
    expect(html).toContain('Dispose');
  });

  it('formats Dictionary and Array CLR types cleanly and marks complex DTOs expandable with chevron', () => {
    expect(formatFriendlyDotNetType('System.Collections.Generic.Dictionary`2[[System.String, System.Private.CoreLib],[System.Int32, System.Private.CoreLib]]'))
      .toBe('Dictionary (String, Int32)');
    expect(formatFriendlyDotNetType('System.Byte[]')).toBe('Array of Number (Byte)');
    expect(formatFriendlyDotNetType('System.String[]')).toBe('Array of String');

    expect(isExpandableDotNetType('Fixtures.UdsResponse')).toBe(true);
    expect(isExpandableDotNetType('Fixtures.Point')).toBe(true);
    expect(isExpandableDotNetType('System.String')).toBe(false);
    expect(isExpandableDotNetType('System.Int32')).toBe(false);
    expect(isExpandableDotNetType('System.Byte[]')).toBe(false);
    expect(isExpandableDotNetType('System.Collections.Generic.Dictionary`2[[System.String],[System.String]]')).toBe(false);

    const html = renderToString(
      <ParamsTable
        params={[{
          name: 'return',
          type: 'Fixtures.UdsResponse',
          direction: 'return',
          valueExpr: 'Locals.Resp',
          extra: { fieldBindings: { StatusCode: 'Locals.Code', Message: 'Locals.Msg' } },
        }]}
        onChange={() => undefined}
        showDispose
        reflected
        dotNetInspectCtx={{ path: 'Instrument.dll', baseDir: null }}
      />,
    );
    expect(html).toContain('sqe-pgrid-expand');
    expect(html).toContain('title="Return Value (2 mapped)"');
    expect(html.replace(/<!-- -->/g, '')).toContain(' (2)');
  });

  it('renders .NET Enum parameters as Enum (<Type>) with dropdown trigger, numeric hint, and no expand chevron or Dispose checkbox', () => {
    expect(formatFriendlyDotNetType('ComLIB.Core.DeviceType', true)).toBe('Enum (ComLIB.Core.DeviceType)');
    expect(isObjectRefType('ComLIB.Core.DeviceType', true)).toBe(false);
    expect(isExpandableDotNetType('ComLIB.Core.DeviceType', true)).toBe(false);

    const html = renderToString(
      <ParamsTable
        params={[{
          name: 'deviceType',
          type: 'ComLIB.Core.DeviceType',
          direction: 'in',
          valueExpr: '6',
        }]}
        onChange={() => undefined}
        showDispose
        reflected
        dotNetTypes={[{
          name: 'ComLIB.Core.DeviceType',
          isEnum: true,
          isValueType: true,
          enumValues: [
            { name: 'Kvaser', value: 0 },
            { name: 'VectorXL', value: 1 },
            { name: 'Peak', value: 2 },
            { name: 'NiXnet', value: 6 },
          ],
          members: [],
        }]}
        dotNetInspectCtx={{ path: 'ComLIB.dll', baseDir: null }}
      />,
    );
    expect(html).toContain('Enum (ComLIB.Core.DeviceType)');
    expect(html).toContain('sqe-enum-btn');
    expect(html).toContain('sqe-enum-hint');
    expect(html).toContain('>NiXnet<');
    expect(html).not.toContain('sqe-pgrid-expand');
    // Only Log and Default checkboxes should render; Dispose must be empty for enums.
    expect(html.match(/type="checkbox"/g) ?? []).toHaveLength(2);
  });
});
