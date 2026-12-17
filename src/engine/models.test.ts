// Task 27: process models (Sequential, Parallel, Batch) and customer model files.
import { describe, expect, it } from 'vitest';
import { harness, action, seqCall, sequence, file, num, station } from './testkit';
import type { EngineEvent } from './contracts';
import type { Engine } from './executor';
import { newSequenceFile } from '../shared/model/factory';
import { buildSequentialModel } from './models/sequential';
import { buildParallelModel } from './models/parallel';
import { buildBatchModel } from './models/batch';
import { registerWithEngine } from '../results/engine-plugins';

/** Answers UUT dialogs from a per-socket list of serial numbers; an exhausted list stops testing. */
function answerer(serials: Record<number, (string | null)[]>, batches: (string[] | null)[] = []) {
  let engine!: Engine;
  const emit = (e: EngineEvent) => {
    if (e.t !== 'dialog') return;
    const reply = (value: unknown) => queueMicrotask(() => void engine.handle({ t: 'dialogReply', dialogId: e.dialogId, value }));
    if (e.kind === 'uutInfo') {
      const sock = (e.payload as { socket?: number }).socket ?? 0;
      reply(serials[sock]?.shift() ?? null);
    } else if (e.kind === 'batchInfo') {
      const b = batches.shift();
      reply(b ? { serialNumbers: b, batchSerialNumber: 'B' } : null);
    }
  };
  return { emit, bind: (e: Engine) => { engine = e; } };
}

const client = () => file('client.seq', [sequence('MainSequence', [action('Test', 'log:test')])]);

describe('process models', () => {
  it('Test UUTs order matches the documented steps', async () => {
    const a = answerer({ 0: ['SN1'] });
    const h = harness({ emit: a.emit });
    a.bind(h.engine);
    const ex = await h.engine.start({ t: 'start', file: client(), sequence: 'MainSequence', entryPoint: 'Test UUTs', modelPath: 'SequentialModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    const top = h.trace.filter((t) => t.kind === 'sequence' && t.phase === 'enter' && t.depth === 1).map((t) => (t.kind === 'sequence' ? t.name : ''));
    expect(top).toEqual([
      'Initialize Execution Entry Point', 'Model Plugins – Begin', 'ProcessSetup', 'PreUUTLoop',
      'PreUUT', 'Model Plugins – Pre UUT', 'Model Plugins – UUT Start', 'PreMainSequence', 'MainSequence', 'PostMainSequence',
      'Model Plugins – UUT Done', 'Model Plugins – Post UUT', 'PostUUT',
      'PreUUT', 'Model Plugins – Pre UUT',
      'PostUUTLoop', 'ProcessCleanup', 'Model Plugins – End',
    ]);
    const done = h.events.filter((e) => e.t === 'uutDone');
    expect(done.map((e) => e.t === 'uutDone' && [e.uut.serialNumber, e.uut.status])).toEqual([['SN1', 'Passed']]);
    expect(h.log).toEqual(['test']);
  });

  it('Single Pass runs MainSequence once without the UUT dialog', async () => {
    const h = harness();
    const ex = await h.engine.start({ t: 'start', file: client(), sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    expect((await ex.done).status).toBe('Passed');
    expect(h.events.some((e) => e.t === 'dialog' && e.kind === 'uutInfo')).toBe(false);
    expect(h.log).toEqual(['test']);
  });

  it('client callback overrides the model callback', async () => {
    const h = harness();
    const c = client();
    const pre = sequence('PreMainSequence', [action('Pre', 'log:pre')]);
    pre.kind = 'Callback';
    c.sequences.push(pre);
    const ex = await h.engine.start({ t: 'start', file: c, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    await ex.done;
    expect(h.log).toEqual(['pre', 'test']);
  });

  it('parallel sockets start and stop independently', async () => {
    const a = answerer({ 0: ['A1'], 1: ['B1', 'B2', 'B3'] });
    const h = harness({ emit: a.emit, station: station([num('ModelOptions.NumTestSockets', 2)]) });
    a.bind(h.engine);
    const c = file('client.seq', [sequence('MainSequence', [action('Test', 'sleep:5')])]);
    const ex = await h.engine.start({ t: 'start', file: c, sequence: 'MainSequence', entryPoint: 'Test UUTs', modelPath: 'ParallelModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    const done = h.events.flatMap((e) => (e.t === 'uutDone' ? [[e.uut.socket, e.uut.serialNumber]] : []));
    expect(done.filter((d) => d[0] === 0).map((d) => d[1])).toEqual(['A1']);
    expect(done.filter((d) => d[0] === 1).map((d) => d[1])).toEqual(['B1', 'B2', 'B3']);
    // Socket 0 finished while socket 1 was still testing.
    const fin = h.events.filter((e) => e.t === 'executionFinished').map((e) => (e.t === 'executionFinished' ? e.executionId : ''));
    const started = h.events.filter((e) => e.t === 'executionStarted' && e.socket !== undefined);
    const s0 = started.find((e) => e.t === 'executionStarted' && e.socket === 0);
    const s1 = started.find((e) => e.t === 'executionStarted' && e.socket === 1);
    expect(fin.indexOf(s0!.t === 'executionStarted' ? s0!.executionId : '')).toBeLessThan(fin.indexOf(s1!.t === 'executionStarted' ? s1!.executionId : ''));
    expect(fin[fin.length - 1]).toBe(ex.id);
  });

  it('batch steps run once per batch', async () => {
    const a = answerer({}, [['S0', 'S1']]);
    const h = harness({ emit: a.emit, station: station([num('ModelOptions.NumTestSockets', 2)]) });
    a.bind(h.engine);
    const c = file('client.seq', [sequence('MainSequence', [
      action('Once', 'log:once', { batchSync: 'oneThreadOnly' }),
      action('Each', 'log:each'),
    ])]);
    const ex = await h.engine.start({ t: 'start', file: c, sequence: 'MainSequence', entryPoint: 'Test UUTs', modelPath: 'BatchModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    expect(h.log.filter((x) => x === 'once')).toHaveLength(1);
    expect(h.log.filter((x) => x === 'each')).toHaveLength(2);
    const sns = h.events.flatMap((e) => (e.t === 'uutDone' ? [e.uut.serialNumber] : [])).sort();
    expect(sns).toEqual(['S0', 'S1']);
  });

  it('customer model file runs', async () => {
    const custom = newSequenceFile({ path: 'Acme.seq', modelOption: { kind: 'none' }, sequences: [] });
    const entry = sequence('Acme Test', [action('Banner', 'log:acme'), seqCall('Main', 'MainSequence', { settings: { recordResult: true } })]);
    entry.kind = 'ExecutionEntryPoint';
    const main = sequence('MainSequence', []);
    main.kind = 'Callback';
    custom.sequences.push(entry, main);
    const h = harness();
    h.register(custom);
    const ex = await h.engine.start({ t: 'start', file: client(), sequence: 'MainSequence', entryPoint: 'Acme Test', modelPath: 'Acme.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    expect(h.log).toEqual(['acme', 'test']);
  });

  it('model files are exportable sequence files', () => {
    for (const m of [buildSequentialModel(), buildParallelModel(), buildBatchModel()]) {
      expect(m.sequences.filter((s) => s.kind === 'ExecutionEntryPoint').map((s) => s.name)).toContain('Test UUTs');
      expect(m.sequences.some((s) => s.name === 'MainSequence' && s.kind === 'Callback')).toBe(true);
      expect(() => structuredClone(m)).not.toThrow();
    }
  });

  it('Run Selected Steps Using entry point runs only selected steps in MainSequence and rejects unmatched ids', async () => {
    const stepA = action('StepA', 'log:A');
    const stepB = action('StepB', 'log:B');
    const c = file('client.seq', [sequence('MainSequence', [stepA, stepB])]);
    const h = harness();
    const ex = await h.engine.start({
      t: 'start',
      file: c,
      sequence: 'MainSequence',
      entryPoint: 'Single Pass',
      modelPath: 'SequentialModel.seq',
      interactive: { stepIds: [stepB.id] },
    });
    const res = await ex.done;
    expect(res.status).toBe('Passed');
    expect(h.log).toEqual(['B']);

    await expect(
      h.engine.start({
        t: 'start',
        file: c,
        sequence: 'MainSequence',
        entryPoint: 'Single Pass',
        modelPath: 'SequentialModel.seq',
        interactive: { stepIds: ['missing-step-id'] },
      }),
    ).rejects.toThrow(/None of the selected steps/);
  });

  it('empty client PreUUT override stops UUT loop instead of looping forever', async () => {
    const emptyPreUut = sequence('PreUUT', []);
    emptyPreUut.kind = 'Callback';
    const c = file('client.seq', [sequence('MainSequence', [action('Work', 'log:work')]), emptyPreUut]);
    const h = harness();
    const ex = await h.engine.start({
      t: 'start',
      file: c,
      sequence: 'MainSequence',
      entryPoint: 'Test UUTs',
      modelPath: 'SequentialModel.seq',
    });
    const res = await ex.done;
    expect(res.status).toBe('Passed');
    expect(h.log.length).toBeLessThanOrEqual(2);
    expect(h.events.some((e) => e.t === 'output' && /infinite loop/i.test(e.message))).toBe(true);
  });

  it('executes customer .seq Model Plug-In entry points during Single Pass', async () => {
    registerWithEngine();
    const pluginDoc = file('MyPlugin.seq', [
      sequence('Model Plugin - Begin', [action('BeginLog', 'log:plugin-begin')]),
      sequence('Model Plugin - UUT Done', [action('DoneLog', 'log:plugin-uutdone')]),
    ]);
    const h = harness({
      resultProcessing: {
        name: 'CustomPluginTest',
        instances: [
          {
            id: 'cs1',
            plugin: 'CustomSeq',
            enabled: true,
            options: { id: 'cs1', kind: 'customSeq', options: { sequenceFile: 'MyPlugin.seq' } },
          },
        ],
      },
    });
    h.register(pluginDoc);
    const ex = await h.engine.start({
      t: 'start',
      file: client(),
      sequence: 'MainSequence',
      entryPoint: 'Single Pass',
      modelPath: 'SequentialModel.seq',
    });
    const res = await ex.done;
    expect(res.status).toBe('Passed');
    expect(h.log).toEqual(['plugin-begin', 'test', 'plugin-uutdone']);
  });
});
