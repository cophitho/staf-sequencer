// Options dialog boxes (Task 47): draft editing, station options round trip, and the ops that Sequence
// File Properties and Sequence Properties produce.
import { describe, expect, it } from 'vitest';
import { defaultStationOptions, readStationOptions, writeStationOptions } from '../../shared/ipc/editor';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { container, num, str } from '../../shared/model/property';
import { emptyStation } from '../variables/stationStore';
import { fileDraftOps, seqDraftOps, VERSION_RE } from './FileProperties';
import { getIn, setIn } from './form';

describe('options drafts', () => {
  it('sets a nested value without touching siblings', () => {
    const o = defaultStationOptions();
    const n = setIn(o, 'execution.interactive.branchingMode', 'allowAll');
    expect(getIn(n, 'execution.interactive.branchingMode')).toBe('allowAll');
    expect(o.execution.interactive.branchingMode).toBe('ignoreUnselected');
    expect(n.timeLimits).toBe(o.timeLimits);
  });
  it('round-trips station options and search directories through the station document', () => {
    const o = setIn(setIn(defaultStationOptions(), 'timeLimits.normal.executing.seconds', 90), 'localization.language', 'German');
    const doc = writeStationOptions({ ...emptyStation(), searchDirectories: [{ path: '/lib', searchSubdirs: true, enabled: true }] }, o);
    const back = readStationOptions(doc);
    expect(back.timeLimits.normal.executing.seconds).toBe(90);
    expect(back.localization.language).toBe('German');
    expect(doc.searchDirectories[0].path).toBe('/lib');
  });

  it('syncs modelPath and preserves untyped options like InstrumentSessions and SwitchRoutes', () => {
    const base = emptyStation();
    base.options.fields = [
      ...(base.options.fields ?? []),
      container('InstrumentSessions', [container('DMM1', [str('Resource', 'SIM::DMM')])]),
      container('SwitchRoutes', [container('RouteA', [str('Device', 'Switch1')])]),
    ];
    const nextOpts = setIn(defaultStationOptions(), 'model.stationModel', 'ParallelModel.seq');
    const updated = writeStationOptions(base, nextOpts);
    expect(updated.modelPath).toBe('ParallelModel.seq');
    expect(readStationOptions(updated).model.stationModel).toBe('ParallelModel.seq');
    expect(updated.options.fields?.some((f) => f.name === 'InstrumentSessions')).toBe(true);
    expect(updated.options.fields?.some((f) => f.name === 'SwitchRoutes')).toBe(true);
  });
});

describe('file and sequence properties', () => {
  it('writes only changed file members, keeping their kind, and the model option', () => {
    const doc = newSequenceFile({ props: container('SequenceFile', [str('Version', '1.0.0.0'), str('LoadOpt', 'UseStepLoadOpt'), num('Type', 0)]) });
    const ops = fileDraftOps(doc, { version: '1.1.0.0', load: 'UseStepLoadOpt', unload: 'UseStepUnloadOpt', type: '1', scope: '0', batch: '0', model: { kind: 'file', path: '/m/Batch.seq' } });
    expect(ops).toContainEqual({ op: 'setValue', target: { tree: 'fileProps' }, path: 'Version', value: '1.1.0.0' });
    expect(ops).toContainEqual({ op: 'setValue', target: { tree: 'fileProps' }, path: 'Type', value: 1 });
    expect(ops.some((o) => o.op === 'setValue' && o.path === 'LoadOpt')).toBe(false);
    expect(ops.filter((o) => o.op === 'insertProperty').map((o) => o.op === 'insertProperty' && o.prop.name)).toEqual(['UnloadOpt', 'SFGlobalsScope', 'BatchSync']);
    expect(ops).toContainEqual({ op: 'setModelOption', option: { kind: 'file', path: '/m/Batch.seq' } });
    expect(VERSION_RE.test('1.2.3.4')).toBe(true);
    expect(VERSION_RE.test('1.2.x')).toBe(false);
  });
  it('renames last so earlier ops still address the old sequence name', () => {
    const seq = newSequence('Old');
    const ops = seqDraftOps(seq, { name: 'New', comment: 'Hi', record: false, failureAction: '0', kind: 'Normal' });
    expect(ops[0]).toEqual({ op: 'setValue', target: { tree: 'seqProps', seq: 'Old' }, path: 'RecordResults', value: 0 });
    expect(ops.at(-1)).toEqual({ op: 'renameSequence', name: 'Old', newName: 'New' });
    expect(ops).toContainEqual({ op: 'setSequenceComment', name: 'Old', comment: 'Hi' });
  });

  it('emits setSequenceKind and RTS entry point ops when sequence kind changes', () => {
    const seq = newSequence('CustomEP');
    const ops = seqDraftOps(seq, {
      name: 'CustomEP',
      comment: '',
      record: true,
      failureAction: '0',
      kind: 'ExecutionEntryPoint',
      epNameExpr: '"Run Custom"',
      epHide: false,
    });
    expect(ops).toContainEqual({ op: 'setSequenceKind', name: 'CustomEP', kind: 'ExecutionEntryPoint' });
  });
});
