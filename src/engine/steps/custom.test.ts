// Custom step types (NI docs: steps/um/using-substeps.txt, multiple-code-templates-per-step-type.txt,
// managing-step-type-version-compatibility.txt).
import { describe, expect, it } from 'vitest';
import type { ModuleCall, TypeDef } from '../../shared/model/doc';
import { num, resolve, setValue, str } from '../../shared/model/property';
import { newCustomStepType } from '../../shared/steps/builtins/custom';
import { editSubstep, executeWithSubsteps, menuSubsteps, newStepFromTemplate, runSubsteps, typeUsableBy } from './custom';
import { fakeExec } from './testing';

const py = (entry: string): ModuleCall => ({ adapter: 'Python', path: 'steps.py', entry, params: [{ name: 'step', valueExpr: 'Step', direction: 'inout' }] });

function myType(): TypeDef {
  const t = newCustomStepType('MyLimitStep', 'MyTypes.ini');
  t.root.fields!.push(num('Low', 1), num('High', 2), str('Units', 'V'));
  t.stepType!.substeps = [
    { kind: 'PreStep', name: 'Arm', module: py('arm') },
    { kind: 'PostStep', name: 'Judge', module: py('judge') },
    { kind: 'PostStep', name: 'Log', module: py('log') },
    { kind: 'Edit', name: 'Edit Limits', module: py('edit_dialog') },
    { kind: 'Custom', name: 'Calibrate', module: py('calibrate') },
  ];
  t.stepType!.codeTemplates = [
    { name: 'Python measure', files: ['measure.py'], adapter: 'Python', module: py('measure') },
    { name: 'DLL measure', files: ['measure.c'], adapter: 'DLL', module: { adapter: 'DLL', path: 'measure.dll', entry: 'Measure', params: [{ name: 'reading', valueExpr: 'Step.Result.Numeric', direction: 'out', type: 'double*' }] } },
  ];
  return t;
}

describe('custom step types', () => {
  it('post substep runs after module error', async () => {
    const t = myType();
    const step = newStepFromTemplate(t);
    const calls: string[] = [];
    const sx = fakeExec(step, { typeDef: t, moduleWith: (m) => { calls.push(m.entry!); } });
    await expect(executeWithSubsteps(sx, () => { calls.push('module'); throw new Error('instrument fault'); })).rejects.toThrow('instrument fault');
    expect(calls).toEqual(['arm', 'module', 'judge', 'log']);
    expect(resolve(step.props, 'Result.Error.Msg')!.value).toBe('instrument fault');

    // A Post-Step substep that clears the error handles it: no rethrow, status Done.
    const step2 = newStepFromTemplate(t);
    const sx2 = fakeExec(step2, {
      typeDef: t,
      moduleWith: (m, s) => { if (m.entry === 'judge') setValue(s.stepProps, 'Result.Error.Occurred', false); },
    });
    await executeWithSubsteps(sx2, () => { throw new Error('recoverable'); });
    expect(sx2.status).toBe('Done');

    // The executor's own path (actions 14/18) uses runSubsteps per kind.
    const sx3 = fakeExec(newStepFromTemplate(t), { typeDef: t });
    expect(await runSubsteps('PreStep', sx3)).toBe(1);
    expect(await runSubsteps('PostStep', sx3)).toBe(2);
    expect(await runSubsteps('Custom', sx3, 'Calibrate')).toBe(1);
    expect(sx3.moduleCalls.map((m) => m.entry)).toEqual(['arm', 'judge', 'log', 'calibrate']);
  });

  it('new step from template copies module call', () => {
    const t = myType();
    const a = newStepFromTemplate(t, { name: 'Measure VCC' });
    expect(a.name).toBe('Measure VCC');
    expect(a.type).toBe('MyLimitStep');
    expect(a.adapter).toBe('Python');
    expect(a.module).toEqual(py('measure'));
    // A copy, not the template's own object.
    a.module!.params[0].valueExpr = 'Locals.X';
    expect(t.stepType!.codeTemplates[0].module!.params[0].valueExpr).toBe('Step');
    expect(resolve(a.props, 'Low')!.value).toBe(1);

    const b = newStepFromTemplate(t, { template: 'DLL measure' });
    expect(b.adapter).toBe('DLL');
    expect(b.module!.entry).toBe('Measure');
    const c = newStepFromTemplate(t, { adapter: 'DLL' });
    expect(c.module!.path).toBe('measure.dll');
    expect(() => newStepFromTemplate(t, { template: 'Nope' })).toThrow(/no code template/);
  });

  it('edit substep opens its dialog module', async () => {
    const t = myType();
    const step = newStepFromTemplate(t);
    expect(menuSubsteps(t).edit.map((s) => s.name)).toEqual(['Edit Limits']);
    expect(menuSubsteps(t).custom.map((s) => s.name)).toEqual(['Calibrate']);

    const opened: string[] = [];
    const ok = await editSubstep(t, step, async (m, s) => { opened.push(m.entry!); setValue(s.props, 'High', 5); return { ok: true }; });
    expect(opened).toEqual(['edit_dialog']);
    expect(ok.changed).toBe(true);
    expect(resolve(ok.step.props, 'High')!.value).toBe(5);
    expect(resolve(step.props, 'High')!.value).toBe(2); // the original is untouched until the caller applies it

    const cancel = await editSubstep(t, step, async (_m, s) => { setValue(s.props, 'High', 9); return { ok: false }; }, 'Edit Limits');
    expect(cancel.changed).toBe(false);
    expect(cancel.step).toBe(step);
    await expect(editSubstep(t, step, async () => ({ ok: true }), 'Other')).rejects.toThrow(/no Edit substep named/);
  });

  it('version compatibility: earliest engine version', () => {
    const t = myType();
    expect(typeUsableBy(t, '1.0.0').ok).toBe(true);
    t.earliestVersion = '2.1.0.0';
    expect(typeUsableBy(t, '2.0.9').ok).toBe(false);
    expect(typeUsableBy(t, '2.10.0').ok).toBe(true);
  });
});
