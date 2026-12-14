// Task 28: process model plug-ins (Process_Model_Plug-In_Architecture.txt, Model_Plug-in_Entry_Points.txt).
import { describe, expect, it } from 'vitest';
import { harness, action, sequence, file } from './testkit';
import { PluginRegistry, type ModelPlugin } from './plugins';
import type { EngineEvent } from './contracts';
import type { Engine } from './executor';

function fakeReports(written: { instance: string; format: string; serial: string; steps: string[] }[], calls: string[]) {
  const reg = new PluginRegistry();
  reg.register({
    name: 'Report',
    create: (options, instanceId): ModelPlugin => {
      const format = (options as { format: string }).format;
      const fly: string[] = [];
      const log = (n: string): void => { calls.push(`${instanceId}:${n}`); };
      return {
        initialize: () => log('Initialize'),
        begin: () => log('Begin'),
        preUUT: () => log('PreUUT'),
        uutStart: () => log('UUTStart'),
        onTheFlyStepResults: (_c, rs) => { fly.push(...rs.map((r) => r.stepName)); },
        uutDone: (_c, uut) => {
          log('UUTDone');
          written.push({ instance: instanceId, format, serial: uut.serialNumber, steps: format === 'xml' ? fly.slice() : uut.results.map((r) => r.stepName) });
        },
        postUUT: () => log('PostUUT'),
        end: () => log('End'),
      };
    },
  });
  return reg;
}

describe('model plug-ins', () => {
  it('two report instances with different formats both write', async () => {
    const written: { instance: string; format: string; serial: string; steps: string[] }[] = [];
    const calls: string[] = [];
    let engine!: Engine;
    let serials = ['U1'];
    const h = harness({
      plugins: fakeReports(written, calls),
      resultProcessing: { instances: [
        { id: 'html', plugin: 'Report', enabled: true, options: { format: 'html' } },
        { id: 'xml', plugin: 'Report', enabled: true, onTheFly: true, options: { format: 'xml' } },
        { id: 'off', plugin: 'Report', enabled: false, options: { format: 'txt' } },
        { id: 'missing', plugin: 'Nope', enabled: true },
      ] },
      emit: (e: EngineEvent) => {
        if (e.t === 'dialog' && e.kind === 'uutInfo') queueMicrotask(() => void engine.handle({ t: 'dialogReply', dialogId: e.dialogId, value: serials.shift() ?? null }));
      },
    });
    engine = h.engine;
    const c = file('client.seq', [sequence('MainSequence', [action('S1'), action('S2')])]);
    const ex = await h.engine.start({ t: 'start', file: c, sequence: 'MainSequence', entryPoint: 'Test UUTs', modelPath: 'SequentialModel.seq' });
    expect((await ex.done).status).toBe('Passed');
    expect(written).toEqual([
      { instance: 'html', format: 'html', serial: 'U1', steps: ['S1', 'S2'] },
      { instance: 'xml', format: 'xml', serial: 'U1', steps: ['S1', 'S2'] },
    ]);
    expect(calls.filter((x) => x.startsWith('html:'))).toEqual(['html:Initialize', 'html:Begin', 'html:PreUUT', 'html:UUTStart', 'html:UUTDone', 'html:PostUUT', 'html:End']);
    expect(h.events.some((e) => e.t === 'output' && /Nope/.test(e.message))).toBe(true);
    serials = [];
  });
});
