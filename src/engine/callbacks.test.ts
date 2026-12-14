// Task 26: engine callbacks (List_of_Engine_Callbacks.txt, Caveats_for_Using_Engine_Callbacks.txt).
import { describe, expect, it } from 'vitest';
import { harness, action, statement, sequence, file, num, str, station } from './testkit';
import { container, field } from '../shared/model/property';
import { buildSequentialModel } from './models/sequential';
import { seq as modelSeq } from './models/build';
import type { SequenceDoc } from '../shared/model/doc';

const cb = (name: string, main: SequenceDoc['main'], params = [container('Step')]) => {
  const s = sequence(name, main, { params });
  s.kind = 'Callback';
  return s;
};

describe('engine callbacks', () => {
  it('SequenceFilePostStepFailure fires once per failing step', async () => {
    const st = station([], [num('Count', 0), str('Names', '')]);
    const h = harness({ station: st });
    await h.run(file('t.seq', [
      sequence('MainSequence', [
        action('F1', 'ok', { statusExpression: '"Failed"' }),
        action('P', 'ok'),
        action('F2', 'ok', { statusExpression: '"Failed"' }),
      ]),
      cb('SequenceFilePostStepFailure', [statement('Count', 'StationGlobals.Count += 1, StationGlobals.Names += Parameters.Step.TS.StepName')]),
    ]));
    expect(field(st.stationGlobals, 'Count')?.value).toBe(2);
    expect(field(st.stationGlobals, 'Names')?.value).toBe('F1F2');
  });

  it('override precedence file over model over station', async () => {
    const st = station([], [str('Order', '')]);
    // Station and model callbacks also see the model's own steps; count only the client step "A".
    const only = (w: string) => `StationGlobals.Order += Parameters.Step.TS.StepName == "A" ? "${w} " : ""`;
    const stationCbs = file('StationCallbacks.seq', [cb('StationPostStep', [statement('S', only('station'))])]);
    const model = buildSequentialModel('MyModel.seq');
    const mcb = modelSeq('ProcessModelPostStep', 'Callback', { params: [container('Step')], main: [statement('M', only('model'))] });
    model.sequences.push(mcb);
    const h = harness({ station: st, stationCallbacks: stationCbs });
    h.register(model);
    const client = file('client.seq', [
      sequence('MainSequence', [action('A')]),
      cb('SequenceFilePostStep', [statement('F', only('file'))]),
    ]);
    const ex = await h.engine.start({ t: 'start', file: client, sequence: 'MainSequence', entryPoint: 'Single Pass', modelPath: 'MyModel.seq' });
    const r = await ex.done;
    expect(r.status).toBe('Passed');
    expect(field(st.stationGlobals, 'Order')?.value).toBe('file model station ');
  });

  it('CancelStepCallback stops the lower levels; callbacks do not nest', async () => {
    const st = station([], [str('Order', '')]);
    const stationCbs = file('StationCallbacks.seq', [cb('StationPostStep', [statement('S', 'StationGlobals.Order += "station "')])]);
    const h = harness({ station: st, stationCallbacks: stationCbs });
    await h.run(file('t.seq', [
      sequence('MainSequence', [action('A'), action('B')]),
      cb('SequenceFilePostStep', [statement('F', 'StationGlobals.Order += "file ", Parameters.Step.CancelStepCallback = True')]),
    ]));
    expect(field(st.stationGlobals, 'Order')?.value).toBe('file file ');
  });

  it('PostStepRuntimeError callback can clear the error', async () => {
    const h = harness();
    const r = await h.run(file('t.seq', [
      sequence('MainSequence', [action('Bad', 'fail'), action('after', 'log:after')]),
      cb('SequenceFilePostStepRuntimeError', [statement('Clear', 'Parameters.Step.Result.Error.Occurred = False')]),
    ]));
    expect(h.log).toEqual(['after']);
    expect(r.status).toBe('Passed');
  });

  it('empty callbacks are not called; Load runs once per file', async () => {
    const st = station([], [num('Loads', 0)]);
    const h = harness({ station: st });
    const r = await h.run(file('t.seq', [
      sequence('MainSequence', [action('A')]),
      cb('SequenceFilePostStep', []),
      cb('SequenceFileLoad', [statement('L', 'StationGlobals.Loads += 1')], []),
    ]));
    expect(r.status).toBe('Passed');
    expect(field(st.stationGlobals, 'Loads')?.value).toBe(1);
  });

  it('front-end LoginLogout callback runs and returns its parameters', async () => {
    const fe = file('FrontEndCallbacks.seq', [sequence('LoginLogout', [statement('Who', 'Parameters.User = "operator1"')], { params: [str('User', ''), num('LogoutOnly', 0)] })]);
    const h = harness({ frontEndCallbacks: fe });
    h.engine.handle({ t: 'frontEndCallback', name: 'LoginLogout', requestId: 'r1', params: { LogoutOnly: 0 } });
    await new Promise((r) => setTimeout(r, 20));
    const reply = h.events.find((e) => e.t === 'reply');
    expect(reply && reply.t === 'reply' && reply.ok).toBe(true);
    const v = reply && reply.t === 'reply' ? (reply.value as { fields: { name: string; value: unknown }[] }) : undefined;
    expect(v?.fields.find((f) => f.name === 'User')?.value).toBe('operator1');
  });
});
