import { describe, expect, it } from 'vitest';
import { getStepType, stepTypes } from '../registry';
import { FLOW_PROPS } from '../contracts';
import { field, resolve } from '../../model/property';
import { stepTypeDef } from './core';

describe('step type framework (core + flow)', () => {
  it('registers the core and flow control types', () => {
    const names = stepTypes().map((t) => t.type);
    for (const t of ['Action', 'SequenceCall', 'Statement', 'Label', 'If', 'ElseIf', 'Else', 'For', 'ForEach', 'While',
      'DoWhile', 'Break', 'Continue', 'Select', 'Case', 'Goto', 'End']) expect(names).toContain(t);
    expect(getStepType('If')!.opensBlock).toBe(true);
    expect(getStepType('End')!.opensBlock).toBeFalsy();
    expect(getStepType('SequenceCall')!.fixedAdapter).toBe('Sequence');
  });

  it('instance gets defaults', () => {
    const s = getStepType('For')!.create();
    expect(s.type).toBe('For');
    expect(s.settings.recordResult).toBe(false);
    expect(resolve(s.props, FLOW_PROPS.numLoops)!.value).toBe(10);
    expect(resolve(s.props, FLOW_PROPS.loopVariable)!.value).toBe('Locals.Loop');
    expect(resolve(s.props, 'Result.Error.Occurred')!.value).toBe(false);
    const call = getStepType('SequenceCall')!.create('Call Sub');
    expect(call.name).toBe('Call Sub');
    expect(call.adapter).toBe('Sequence');
    expect(call.module!.seqCall!.executionMode).toBe('sameThread');
    const action = getStepType('Action')!.create();
    expect(action.settings.recordResult).toBe(true);
    // Two instances never share property objects.
    const a = getStepType('If')!.create();
    const b = getStepType('If')!.create();
    expect(a.props).not.toBe(b.props);
    expect(a.id).not.toBe(b.id);
  });

  it('class props not copied to instances', () => {
    const info = getStepType('SequenceCall')!;
    const def = stepTypeDef(info);
    expect(def.kind).toBe('StepType');
    expect(field(def.stepType!.classProps!, 'Adapter')!.value).toBe('Sequence');
    const inst = info.create();
    expect(field(inst.props, 'ClassProps')).toBeUndefined();
    expect(field(inst.props, 'Adapter')).toBeUndefined();
    expect(field(inst.props, 'AllowNewThread')).toBeUndefined();
    const flowDef = stepTypeDef(getStepType('While')!);
    expect(field(flowDef.stepType!.classProps!, 'FlowKind')!.value).toBe('While');
    expect(field(getStepType('While')!.create().props, 'FlowKind')).toBeUndefined();
  });
});
