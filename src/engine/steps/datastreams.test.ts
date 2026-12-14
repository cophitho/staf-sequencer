import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StepDoc } from '../../shared/model/doc';
import { array, bool, container, num, resolve, setValue, str, type PropertyObject } from '../../shared/model/property';
import {
  NEW_CSV_INPUT_STREAM, NEW_CSV_OUTPUT_STREAM, STREAM_LOOP, SWEEP_LOOP, WRITE_RECORD, sweepParameter,
} from '../../shared/steps/builtins/datastreams';
import { expandMapping, splitCsvLine } from './csvstream';
import { dataStreamBehaviors, executionStreams } from './datastreams';
import { VectorPlan, arraySeq, startStopCount, startStopStep } from './sweep';
import { fakeExec, runBehavior, runLoop } from './testing';

const B = (t: string) => dataStreamBehaviors.find((b) => b.type === t)!;
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'sq-ds-'));
function step(info: { create(n?: string): StepDoc }, values: Record<string, string | number | boolean>): StepDoc {
  const s = info.create();
  for (const [k, v] of Object.entries(values)) setValue(s.props, k, v);
  return s;
}
const first = (seq: { count: number | undefined; at(i: number): unknown }, n: number) => Array.from({ length: Math.min(n, seq.count ?? n) }, (_, i) => seq.at(i));

describe('sweep strategies (NI example tables)', () => {
  it.each([
    [1, 5, 1, 'Linear', [1, 2, 3, 4, 5]],
    [0, 100, 40, 'Linear', [0, 40, 80]],
    [5, 1, -2, 'Linear', [5, 3, 1]],
    [1, Infinity, 100, 'Linear', [1, 101, 201, 301, 401]],
    [1, 1000, 10, 'GeometricProgression', [1, 10, 100, 1000]],
    [20, 3, 0.5, 'GeometricProgression', [20, 10, 5]],
    [1, Infinity, 100, 'GeometricProgression', [1, 100, 10000, 1e6, 1e8]],
  ] as const)('Start %d Stop %d Step %d %s', (a, b, c, d, want) => {
    expect(first(startStopStep(a, b, c, d), 5)).toEqual(want);
  });

  it.each([
    [1, 5, 5, 'Linear', [1, 2, 3, 4, 5]],
    [0, 100, 6, 'Linear', [0, 20, 40, 60, 80, 100]],
    [5, 1, 5, 'Linear', [5, 4, 3, 2, 1]],
    [1, 1000, 2, 'Decade', [1, 3.162277660168, 10, 31.62277660168, 100, 316.2277660168, 1000]],
    [1, 16, 2, 'Octave', [1, 1.414213562373, 2, 2.828427124746, 4, 5.656854249492, 8, 11.31370849898, 16]],
    [1, 1000, 4, 'GeometricProgression', [1, 10, 100, 1000]],
    [1000, 1, 4, 'GeometricProgression', [1000, 100, 10, 1]],
  ] as const)('Start %d Stop %d Count %d %s', (a, b, c, d, want) => {
    expect(first(startStopCount(a, b, c, d), 20)).toEqual(want);
  });

  it('same level advances together; deeper levels nest; mismatched counts are an error', () => {
    const plan = new VectorPlan([
      { level: 0, seq: arraySeq(['a', 'b']), param: 'P' },
      { level: 0, seq: arraySeq([1, 2]), param: 'Q' },
      { level: 1, seq: arraySeq([10, 20, 30]), param: 'R' },
    ]);
    expect(plan.count).toBe(6);
    expect(plan.at(4).values.map((v) => v.value)).toEqual(['b', 2, 20]);
    expect(plan.at(4).levelOffsets).toEqual([1, 1]);
    expect(() => new VectorPlan([{ level: 0, seq: arraySeq([1]), param: 1 }, { level: 0, seq: arraySeq([1, 2]), param: 2 }])).toThrow(/same level/);
  });

  it('mappings expand ranges, reversed ranges, open ends and names', () => {
    expect(expandMapping('0, 3-5, 8-7', 10)).toEqual([0, 3, 4, 5, 8, 7]);
    expect(expandMapping('2, 3-', 6)).toEqual([2, 3, 4, 5]);
    expect(expandMapping('Temperature, Pressure, 0-1', 4)).toEqual(['Temperature', 'Pressure', 0, 1]);
    expect(expandMapping('', 3)).toEqual([0, 1, 2]);
    expect(splitCsvLine('TRUE,37,"Default, mode",100.0,"say ""hi"""')).toEqual(['TRUE', '37', 'Default, mode', '100.0', 'say "hi"']);
  });
});

describe('Data Streams', () => {
  it('stream loop reads every record', async () => {
    const dir = tmp();
    const input = path.join(dir, 'units.csv');
    writeFileSync(input, [
      'Settings for line 3', 'skip me', '[UNITS]', 'comment line',
      'Enabled,UnitId,Mode,Temperature,Voltage', 'Boolean,UInt64,String,Float64,Float64',
      'TRUE,37,"Default",100.0,12.1', 'FALSE,38,"Sleep",93.7,6.0', 'TRUE,39,"Burn, in",120.5,13.8', '',
    ].join('\r\n'));
    const out = path.join(dir, 'log.csv');
    const sessions = new Map<string, unknown>();
    const rec = () => container('Unit', [bool('Enabled'), num('UnitId'), str('Mode'), num('Temperature'), num('Voltage'), str('Note', 'extra')]);
    const locals = [
      str('In'), str('Out'), rec(), num('Iter', -1), str('Path', input), str('OutPath', out),
    ];
    const o = { sessions, locals };

    await runBehavior(B('NI_NewCsvInputRecordStream'), fakeExec(step(NEW_CSV_INPUT_STREAM, {
      FilePath: 'Locals.Path', FilePathByExpr: true, StreamRef: 'Locals.In', ScanForTag: true, Tag: '"[units]"', IgnoreCase: true,
      SkipLinesEnabled: true, SkipLines: '1', ParsePrototype: true, Prototype: 'Locals.Unit', AllowExtraFields: true,
    }), o));
    await runBehavior(B('NI_NewCsvOutputRecordStream'), fakeExec(step(NEW_CSV_OUTPUT_STREAM, {
      FilePath: 'Locals.OutPath', FilePathByExpr: true, StreamRef: 'Locals.Out', FieldHeaders: 'Locals.Unit', HeaderMapping: '"UnitId, Temperature"',
      SpecifyPrototype: true, AttachToExecution: true, StreamName: '"Units"',
    }), o));

    const loop = step(STREAM_LOOP, {
      'Input.Stream': 'Locals.In', 'Input.Record': 'Locals.Unit', 'Input.Iteration': 'Locals.Iter',
      'Output.Enabled': true, 'Output.Stream': '"Units"', 'Output.Mapping': '"UnitId, Temperature"',
    });
    const sx = fakeExec(loop, o);
    const seen: unknown[][] = [];
    const n = await runLoop(B('NI_StreamLoop'), sx, () => {
      const u = resolve(sx.ctx, 'Locals.Unit')!;
      seen.push(['Enabled', 'UnitId', 'Mode', 'Temperature', 'Voltage', 'Note'].map((f) => resolve(u, f)!.value));
      expect(resolve(sx.ctx, 'Locals.Iter')!.value).toBe(seen.length - 1);
    });
    expect(n).toBe(3);
    expect(seen).toEqual([
      [true, 37, 'Default', 100, 12.1, 'extra'],
      [false, 38, 'Sleep', 93.7, 6, 'extra'],
      [true, 39, 'Burn, in', 120.5, 13.8, 'extra'],
    ]);
    // Auto close cleared the input reference; the attached CSV got headers, prototype and one row per pass.
    expect(resolve(sx.ctx, 'Locals.In')!.value).toBeNull();
    expect(readFileSync(out, 'utf8').trim().split(/\r?\n/)).toEqual(['UnitId,Temperature', 'Float64,Float64', '37,100', '38,93.7', '39,120.5']);
    expect(executionStreams(sx).get('Units')!.records.length).toBe(3);
  });

  it('prototype check rejects extra container fields unless allowed; missing tag is an error', async () => {
    const dir = tmp();
    const f = path.join(dir, 'p.csv');
    writeFileSync(f, 'A,B\nFloat64,String\n1,x\n');
    const locals = [str('In'), container('R', [num('A'), str('B'), num('C')])];
    const s = step(NEW_CSV_INPUT_STREAM, { FilePath: f, StreamRef: 'Locals.In', ParsePrototype: true, Prototype: 'Locals.R' });
    await expect(runBehavior(B('NI_NewCsvInputRecordStream'), fakeExec(s, { locals }))).rejects.toThrow(/Allow Extra Fields/);
    const t = step(NEW_CSV_INPUT_STREAM, { FilePath: f, StreamRef: 'Locals.In', ScanForTag: true, Tag: '"nope"' });
    await expect(runBehavior(B('NI_NewCsvInputRecordStream'), fakeExec(t, { locals }))).rejects.toThrow(/not found/);
  });

  it('write record with mappings; array and string records; file open modes', async () => {
    const dir = tmp();
    const f = path.join(dir, 'out.csv');
    writeFileSync(f, 'old\r\n');
    const sessions = new Map<string, unknown>();
    const locals = [str('Out'), container('Rec', [num('Temperature', 25), num('Pressure', 1.2), str('Id', 'A')]), array('Arr', { kind: 'Number' }, [num('[0]', 1), num('[1]', 2), num('[2]', 3)])];
    const o = { sessions, locals };
    await expect(runBehavior(B('NI_NewCsvOutputRecordStream'), fakeExec(step(NEW_CSV_OUTPUT_STREAM, { FilePath: f, FileOpenMode: 'FileOpenMode_NoOptions', StreamRef: 'Locals.Out' }), o))).rejects.toThrow(/already exists/);
    await runBehavior(B('NI_NewCsvOutputRecordStream'), fakeExec(step(NEW_CSV_OUTPUT_STREAM, { FilePath: f, FileOpenMode: 'FileOpenMode_Uniquify', StreamRef: 'Locals.Out', Tag: '"[DATA]"' }), o));
    expect(existsSync(path.join(dir, 'out_2.csv'))).toBe(true);
    await runBehavior(B('NI_WriteRecord'), fakeExec(step(WRITE_RECORD, { Stream: 'Locals.Out', Record: 'Locals.Rec', Mapping: '"Id, 0-1"' }), o));
    await runBehavior(B('NI_WriteRecord'), fakeExec(step(WRITE_RECORD, { Stream: 'Locals.Out', Record: 'Locals.Arr', Mapping: '"2-0"' }), o));
    await runBehavior(B('NI_WriteRecord'), fakeExec(step(WRITE_RECORD, { Stream: 'Locals.Out', Record: '"x,\\"y, z\\""' }), o));
    await expect(runBehavior(B('NI_WriteRecord'), fakeExec(step(WRITE_RECORD, { Stream: '"NoSuchStream"', Record: 'Locals.Arr' }), o))).rejects.toThrow(/neither/);
    // The stream is still open: read what is flushed through a new handle after closing via the session.
    for (const v of sessions.values()) (v as { close?(): void }).close?.();
    expect(readFileSync(path.join(dir, 'out_2.csv'), 'utf8').split(/\r?\n/).slice(0, 4)).toEqual(['[DATA]', 'A,25,1.2', '3,2,1', 'x,"y, z"']);
    expect(readFileSync(f, 'utf8')).toBe('old\r\n');
  });
});

describe('Sweep Loop', () => {
  function sweep(params: PropertyObject[], extra: Record<string, string | number | boolean> = {}): StepDoc {
    const s = step(SWEEP_LOOP, extra);
    const arr = resolve(s.props, 'Parameters')!;
    arr.elements = params.map((p, i) => ({ ...p, name: `[${i}]` }));
    arr.lowerBounds = [0]; arr.upperBounds = [params.length - 1];
    return s;
  }

  it('sweep loop nested parameters', async () => {
    const dir = tmp();
    const s = sweep([
      sweepParameter('Voltage', 'StartStopStep', { Value: 'Locals.V', Start: '1', Stop: '3', Step: '1', log: true }),
      sweepParameter('Label', 'Array', { Value: 'Locals.L', Array: '{"lo", "mid", "hi"}', Type: 'String', log: true }),
      sweepParameter('Freq', 'Array', { Value: 'Locals.F', Array: '{10, 20}', level: 1, log: true }),
      sweepParameter('Gain', 'Constant', { Value: 'Locals.G', Constant: 'Locals.Base * 2', level: 1 }),
      sweepParameter('Reading', 'CaptureValue', { Value: 'Locals.R', log: true }),
      sweepParameter('Off', 'Constant', { Value: 'Locals.Unused', Constant: '99', enabled: false }),
    ], {
      'Output.Enabled': true, 'Output.Directory': dir, 'Output.FileName': 'sweep.csv',
      'LoopInfo.Offset': 'Locals.Offset', 'LoopInfo.Iteration': 'Locals.Iteration',
    });
    const locals = [num('V'), str('L'), num('F'), num('G'), num('R'), num('Base', 1.5), num('Unused', -1), num('Offset'), str('Iteration')];
    const sx = fakeExec(s, { locals });
    const L = (n: string) => resolve(sx.ctx, `Locals.${n}`)!;
    const seen: string[] = [];
    const n = await runLoop(B('NI_SweepLoop'), sx, (i) => {
      seen.push(`${L('V').value}/${L('L').value}/${L('F').value}/${L('G').value}/${L('Offset').value}/${L('Iteration').value}`);
      L('R').value = i * 10; // the block measures something; Capture Value logs it
      L('Base').value = 100; // the Constant expression was evaluated once, before the first pass
    });
    expect(n).toBe(6);
    expect(seen).toEqual([
      '1/lo/10/3/0/[0][0]', '1/lo/20/3/1/[0][1]',
      '2/mid/10/3/2/[1][0]', '2/mid/20/3/3/[1][1]',
      '3/hi/10/3/4/[2][0]', '3/hi/20/3/5/[2][1]',
    ]);
    expect(L('Unused').value).toBe(-1);
    expect(readFileSync(path.join(dir, 'sweep.csv'), 'utf8').trim().split(/\r?\n/)).toEqual([
      'Voltage,Label,Freq,Reading', '1,lo,10,0', '1,lo,20,10', '2,mid,10,20', '2,mid,20,30', '3,hi,10,40', '3,hi,20,50',
    ]);
  });

  it('break stops an unbounded sweep; Stream strategy reads parameters from a CSV input', async () => {
    const inf = sweep([sweepParameter('N', 'StartStopStep', { Value: 'Locals.N', Start: '1', Stop: 'INF', Step: '100' })]);
    const sx = fakeExec(inf, { locals: [num('N')] });
    const vals: unknown[] = [];
    await runLoop(B('NI_SweepLoop'), sx, () => { vals.push(resolve(sx.ctx, 'Locals.N')!.value); }, 4);
    expect(vals).toEqual([1, 101, 201, 301]);

    const dir = tmp();
    const csv = path.join(dir, 'in.csv');
    writeFileSync(csv, 'Volts,Amps\n1.5,0.1\n3.3,0.2\n5,0.5\n');
    const st = sweep([
      sweepParameter('V', 'Stream', { Value: 'Locals.V', FieldId: '0' }),
      sweepParameter('A', 'Stream', { Value: 'Locals.A', FieldId: '1' }),
    ], { 'Input.Enabled': true, 'Input.FilePath': csv, 'Input.SkipLines': '1' });
    const sx2 = fakeExec(st, { locals: [num('V'), num('A')] });
    const pairs: string[] = [];
    const n = await runLoop(B('NI_SweepLoop'), sx2, () => { pairs.push(`${resolve(sx2.ctx, 'Locals.V')!.value}@${resolve(sx2.ctx, 'Locals.A')!.value}`); });
    expect(n).toBe(3);
    expect(pairs).toEqual(['1.5@0.1', '3.3@0.2', '5@0.5']);

    const nested = sweep([sweepParameter('V', 'Stream', { Value: 'Locals.V', level: 1 })], { 'Input.Enabled': true, 'Input.FilePath': csv });
    await expect(runLoop(B('NI_SweepLoop'), fakeExec(nested, { locals: [num('V')] }), () => {})).rejects.toThrow(/nesting level 0/);
  });
});
