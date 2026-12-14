// A deterministic UUT used by the results tests: every kind of record the reports and DB must carry.
import type { ResultRecord, UutResult } from '../../engine/contracts';

const T0 = Date.UTC(2026, 11, 14, 9, 30, 0);
const FILE = '/tests/Computer Motherboard Test.seq';
let t = T0;
function rec(p: Partial<ResultRecord> & { stepName: string; status: ResultRecord['status'] }, path = ['MainSequence']): ResultRecord {
  const r: ResultRecord = {
    stepId: `ID-${p.stepName.replace(/\W/g, '')}`, stepType: 'Action', sequencePath: path, sequenceFile: FILE, group: 'Main',
    startedAt: t, durationMs: 10, simulated: false, ...p,
  };
  t += 10;
  return r;
}

export function sampleUut(over: Partial<UutResult> = {}): UutResult {
  t = T0;
  const cpu = ['MainSequence', 'CPU Test'];
  const results: ResultRecord[] = [
    rec({ stepName: 'Simulation Dialog', status: 'Done', group: 'Setup', stepIndex: 0 }),
    rec({ stepName: 'Powerup Test', status: 'Passed', stepType: 'PassFailTest', passFail: true, stepIndex: 0, moduleTimeMs: 4 }),
    rec({
      stepName: 'Video Test', status: 'Passed', stepType: 'NumericLimitTest', stepIndex: 1,
      measurements: [{ value: 5, units: 'microseconds', comp: 'GTLT', low: 0, high: 10, status: 'Passed' }],
    }),
    rec({
      stepName: 'CPU Test', status: 'Failed', stepType: 'SequenceCall', stepIndex: 2, causedSeqFail: true,
      children: [
        rec({ stepName: 'Cache Test', status: 'Passed', stepType: 'PassFailTest', passFail: true, stepIndex: 0 }, cpu),
        rec({
          stepName: 'RAM Test', status: 'Failed', stepType: 'NumericLimitTest', stepIndex: 1, causedSeqFail: true, simulated: true,
          measurements: [{ value: 0.1 + 0.2, units: 'V', comp: 'GELE', low: 1.5, high: 3.3, status: 'Failed' }],
        }, cpu),
        rec({ stepName: 'FPU Test', status: 'Error', stepIndex: 2, error: { code: -17502, msg: 'Module not found: fpu.dll' } }, cpu),
      ],
    }),
    rec({
      stepName: 'Rail Voltages', status: 'Passed', stepType: 'MultipleNumericLimitTest', stepIndex: 3,
      measurements: [
        { name: '3V3', value: 3.3000000000000003, units: 'V', comp: 'GELE', low: 3.1, high: 3.5, status: 'Passed' },
        { name: '5V', value: 5.01, units: 'V', comp: 'EQT', nominal: 5, low: 4.75, high: 5.25, status: 'Passed' },
      ],
    }),
    rec({
      stepName: 'Firmware Version', status: 'Passed', stepType: 'StringValueTest', stepIndex: 4,
      measurements: [{ value: 'v2.1 <beta> & "rc"', comp: 'IgnoreCase', low: 'v2.1 <beta> & "rc"', status: 'Passed' }],
    }),
    rec({
      stepName: 'Capture', status: 'Done', stepIndex: 5, reportText: 'Captured the ramp.',
      additional: [
        { name: 'Samples', value: [1, 2.5, 4, 8.25] },
        { name: 'Ramp', value: { t0: 0, dt: 0.001, Y: [0, 0.5, 1, 1.5, 2] } },
        { name: 'Bus', value: { t0: 0, dt: 0.000001, transitions: [0, 3], data: [[0, 1], [1, 0]] } },
        { name: 'Datasheet', value: { href: 'https://example.com/ds.pdf', text: 'Datasheet' } },
        { name: 'Operator Note', value: 'ok' },
      ],
    }),
    rec({ stepName: 'Power Off', status: 'Done', group: 'Cleanup', stepIndex: 0 }),
  ];
  return {
    executionId: 'exec-1', serialNumber: 'SN-0042', status: 'Failed', startedAt: T0, durationMs: 1234, stationId: 'BENCH-7',
    loginName: 'administrator', sequenceFile: FILE, entryPoint: 'Single Pass', results, partNumber: 'PN-100', ...over,
  };
}

export const passingUut = (serial = 'SN-0001'): UutResult => {
  t = T0;
  return {
    executionId: 'exec-2', serialNumber: serial, status: 'Passed', startedAt: T0, durationMs: 50, stationId: 'BENCH-7', loginName: 'oper',
    sequenceFile: FILE, entryPoint: 'Test UUTs',
    results: [rec({ stepName: 'Video Test', status: 'Passed', stepType: 'NumericLimitTest', measurements: [{ value: 6, comp: 'GT', low: 5, status: 'Passed' }] })],
  };
};
