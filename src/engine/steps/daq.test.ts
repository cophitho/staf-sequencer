// End-to-end engine tests for DAQ class steps (SIM::DAQ loopback, Digital I/O, Counter, Task Control).
import { describe, expect, it } from 'vitest';
import { field } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import { file, harness, num, sequence, str } from '../testkit';

describe('DAQ class steps (SIM::DAQ)', () => {
  it('supports AO -> AI loopback, Digital I/O, Counter, and Task Control with simulated provenance', async () => {
    const ao = getStepType('STAF_DaqAnalogOutput')!.create('Set AO0');
    field(ao.props, 'DeviceChannel')!.value = 'SIM::DAQ/ao0';
    field(ao.props, 'VoltageExpr')!.value = '3.3';

    const ai = getStepType('STAF_DaqAnalogInput')!.create('Read AI0');
    field(ai.props, 'DeviceChannel')!.value = 'SIM::DAQ/ai0';
    field(ai.props, 'Destination')!.value = 'Locals.V';

    const dioW = getStepType('STAF_DaqDigitalIO')!.create('Write Port0');
    field(dioW.props, 'DeviceChannel')!.value = 'SIM::DAQ/port0';
    field(dioW.props, 'Direction')!.value = 'Write';
    field(dioW.props, 'WriteValueExpr')!.value = '165';

    const dioR = getStepType('STAF_DaqDigitalIO')!.create('Read Port0');
    field(dioR.props, 'DeviceChannel')!.value = 'SIM::DAQ/port0';
    field(dioR.props, 'Direction')!.value = 'Read';
    field(dioR.props, 'Destination')!.value = 'Locals.D';

    const ctr = getStepType('STAF_DaqCounter')!.create('Freq Ctr0');
    field(ctr.props, 'DeviceChannel')!.value = 'SIM::DAQ/ctr0';
    field(ctr.props, 'Mode')!.value = 'Frequency';
    field(ctr.props, 'Destination')!.value = 'Locals.Freq';

    const selfTest = getStepType('STAF_DaqTask')!.create('SelfTest DAQ');
    field(selfTest.props, 'DeviceName')!.value = 'SIM::DAQ';
    field(selfTest.props, 'Operation')!.value = 'SelfTest';
    field(selfTest.props, 'Destination')!.value = 'Locals.Info';

    const seq = sequence('MainSequence', [ao, ai, dioW, dioR, ctr, selfTest], {
      locals: [num('V', 0), num('D', 0), num('Freq', 0), str('Info', '')],
    });
    const doc = file('daq-demo.seq', [seq]);
    const records: { stepName: string; simulated: boolean }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') records.push({ stepName: e.result.stepName, simulated: e.result.simulated });
      },
    });
    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', modelPath: null });
    const out = await ex.done;

    expect(out.status).toBe('Passed');
    expect(records.length).toBeGreaterThanOrEqual(6);
    expect(records.every((r) => r.simulated)).toBe(true);
    expect(records[1].stepName).toBe('Read AI0');
  });
});
