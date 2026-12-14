// Executor hooks the steps, results and station lanes rely on: step switching at actions 8 and 28, run-time
// copies for the Property Loader, default instance properties, loop detection, plug-in End status, verdicts.
import { describe, expect, it } from 'vitest';
import { harness, action, sequence, file, num, seqCall, station } from './testkit';
import { container, field, str, type PropertyObject } from '../shared/model/property';
import { newStep } from '../shared/model/factory';
import type { Adapter, AdapterCallResult, EngineEvent, StepExec } from './contracts';
import type { Engine } from './executor';
import { isLoopType } from './flow-blocks';
import { sessionManagerFor } from './instruments/session-manager';
import { PluginRegistry } from './plugins';
import type { StationDoc } from '../shared/model/doc';

function bench(): StationDoc {
  return station([
    container('InstrumentSessions', [str('Matrix', 'SIM::SWITCH')]),
    container('SwitchRoutes', [str('DMM to TP1', 'Matrix:101,201')]),
  ]);
}
async function closed(st: StationDoc): Promise<string> {
  const m = sessionManagerFor(st);
  const h = await m.get('Matrix', 'probe');
  return (await m.pool.query(h.id, 'ROUT:CLOS:STAT?', new AbortController().signal)).trim();
}
function probe(fn: (sx: StepExec) => Promise<void> | void): Adapter {
  return { id: 'Probe', displayName: 'Probe', unsupportedReason: () => null, async call(_m, _i, sx): Promise<AdapterCallResult> { await fn(sx); return { outputs: {}, moduleTimeMs: 0 }; } };
}
const probeStep = (name: string, settings = {}) => {
  const s = action(name, 'ok', settings);
  s.adapter = 'Probe'; s.module!.adapter = 'Probe';
  return s;
};

describe('executor hooks', () => {
  it('step switching connects at action 8 and disconnects at action 28', async () => {
    const st = bench();
    let during = '';
    const h = harness({ station: st, adapters: [probe(async () => { during = await closed(st); })] });
    const r = await h.run(file('t.seq', [sequence('MainSequence', [
      probeStep('Measure', { switching: { routes: ['DMM to TP1'], operation: 'connect', lifetime: 'step' } }),
    ])]));
    expect(r.status).toBe('Passed');
    expect(during).toMatch(/101/);
    expect(await closed(st)).not.toMatch(/101/);
  });

  it('sequence-lifetime routes stay connected until the sequence ends', async () => {
    const st = bench();
    let later = '';
    const h = harness({ station: st, adapters: [probe(async () => { later = await closed(st); })] });
    await h.run(file('t.seq', [
      sequence('MainSequence', [seqCall('Call', 'Sub'), probeStep('After')]),
      sequence('Sub', [action('Connect', 'ok', { switching: { routes: ['DMM to TP1'], operation: 'connect', lifetime: 'sequence' } }), probeStep('Inside')]),
    ]));
    // "After" ran last, once Sub had returned and disconnected.
    expect(later).not.toMatch(/101/);
  });

  it('currentFile is a run-time copy: edits reach the run, never the document', async () => {
    const later = action('Later', 'ok', { postExpression: 'Parameters.G = Step.Gain' });
    later.props.fields!.push(num('Gain', 1));
    const subStep = action('SubStep', 'ok', { postExpression: 'Parameters.H = Step.Gain' });
    subStep.props.fields!.push(num('Gain', 1));
    const h = harness({ adapters: [probe((sx) => {
      const f = sx.services.currentFile!;
      const main = f.sequences.find((s) => s.name === 'MainSequence')!;
      field(main.main.find((s) => s.name === 'Later')!.props, 'Gain')!.value = 5;
      field(f.sequences.find((s) => s.name === 'Sub')!.main[0].props, 'Gain')!.value = 7;
    })] });
    const doc = file('t.seq', [
      sequence('MainSequence', [probeStep('Loader'), later, seqCall('Call', 'Sub', { args: [['H', 'Parameters.H']] })], { params: [num('G', 0), num('H', 0)] }),
      sequence('Sub', [subStep], { params: [num('H', 0)] }),
    ]);
    const r = await h.run(doc);
    expect(field(r.parameters, 'G')?.value).toBe(5);
    expect(field(r.parameters, 'H')?.value).toBe(7);
    expect(field(later.props, 'Gain')?.value).toBe(1);
    expect(field(subStep.props, 'Gain')?.value).toBe(1);
  });

  it('a Numeric Limit Test made without its defaults runs and the model gives a verdict', async () => {
    let engine!: Engine;
    const serials = ['N1'];
    const h = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'dialog' && e.kind === 'uutInfo') queueMicrotask(() => void engine.handle({ t: 'dialogReply', dialogId: e.dialogId, value: serials.shift() ?? null }));
      },
    });
    engine = h.engine;
    const c = file('c.seq', [sequence('MainSequence', [newStep('NumericLimitTest', 'Measure 3V3'), newStep('PassFailTest', 'Self Test')])]);
    const r = await (await h.engine.start({ t: 'start', file: c, sequence: 'MainSequence', entryPoint: 'Test UUTs', modelPath: 'SequentialModel.seq' })).done;
    const uut = h.events.find((e) => e.t === 'uutDone');
    expect(uut && uut.t === 'uutDone' && uut.uut.status).not.toBe(undefined);
    expect(uut && uut.t === 'uutDone' && uut.uut.results.map((x) => x.status).every((s) => s !== 'Error')).toBe(true);
    expect(r.status).not.toBe('Error');
  });

  it('a run-time error in MainSequence is the UUT verdict Error, and the UUT loop goes on', async () => {
    let engine!: Engine;
    const serials = ['E1', 'E2'];
    const h = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'dialog' && e.kind === 'uutInfo') queueMicrotask(() => void engine.handle({ t: 'dialogReply', dialogId: e.dialogId, value: serials.shift() ?? null }));
      },
    });
    engine = h.engine;
    const c = file('c.seq', [sequence('MainSequence', [action('Boom', 'fail')])]);
    await (await h.engine.start({ t: 'start', file: c, sequence: 'MainSequence', entryPoint: 'Test UUTs', modelPath: 'SequentialModel.seq' })).done;
    const v = h.events.flatMap((e) => (e.t === 'uutDone' ? [[e.uut.serialNumber, e.uut.status, e.uut.error?.code]] : []));
    expect(v).toEqual([['E1', 'Error', -9001], ['E2', 'Error', -9001]]);
  });

  it('plug-ins get the execution status at End, including after Abort', async () => {
    const ends: (string | undefined)[] = [];
    const reg = new PluginRegistry();
    reg.register({ name: 'R', create: () => ({ end: (_c, s) => { ends.push(s); } }) });
    const cfg = { instances: [{ id: 'r', plugin: 'R', enabled: true }] };
    const failing = file('c.seq', [sequence('MainSequence', [action('F', 'ok', { statusExpression: '"Failed"' })])]);
    const h = harness({ plugins: reg, resultProcessing: cfg });
    await (await h.engine.start({ t: 'start', file: failing, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' })).done;
    const slow = file('s.seq', [sequence('MainSequence', [action('Wait', 'sleep:5000')])]);
    const ex = await h.engine.start({ t: 'start', file: slow, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    await new Promise((res) => setTimeout(res, 30));
    ex.abort();
    await ex.done;
    expect(ends).toEqual(['Failed', 'Aborted']);
  });

  it('result records carry stepIndex and causedSeqFail', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [sequence('MainSequence', [action('A'), action('F', 'ok', { statusExpression: '"Failed"' })])]));
    expect(r.results.map((x) => [x.stepIndex, x.causedSeqFail])).toEqual([[0, undefined], [1, true]]);
  });

  it('loop types come from the step catalog, not the name', () => {
    expect(isLoopType('For')).toBe(true);
    expect(isLoopType('NI_SweepLoop')).toBe(true);
    expect(isLoopType('If')).toBe(false);
    expect(isLoopType('MyLoopLikeName')).toBe(false);
  });
});

export type { PropertyObject };
