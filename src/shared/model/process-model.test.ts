// Unit tests for Process Model metadata extraction, Entry Points, Callback Overrides, and Phase 2-4 ops.
import { describe, expect, it } from 'vitest';
import { buildBatchModel } from '../../engine/models/batch';
import { buildParallelModel } from '../../engine/models/parallel';
import { buildSequentialModel } from '../../engine/models/sequential';
import { readXmlSeq } from '../../files/xml/read';
import { writeXmlSeq } from '../../files/xml/write';
import { applyOpDraft } from '../ops/apply';
import { newSequence, newSequenceFile } from './factory';
import { buildCallbackOverrideSequence, ENGINE_CALLBACK_CATALOG, extractModelDescriptor } from './process-model';
import { bool, container, str } from './property';

describe('process-model metadata', () => {
  it('extracts entry points and callbacks from built-in Sequential, Parallel, and Batch models', () => {
    const seqDesc = extractModelDescriptor(buildSequentialModel(), 'SequentialModel.seq');
    expect(seqDesc.kind).toBe('Sequential');
    expect(seqDesc.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.name)).toEqual(['Test UUTs', 'Single Pass']);
    expect(seqDesc.configurationEntryPoints.map((e) => e.name)).toContain('Configure Result Processing');
    expect(seqDesc.configurationEntryPoints.map((e) => e.name)).toContain('Configure Model Options');
    expect(seqDesc.callbacks.some((c) => c.name === 'PreUUT')).toBe(true);

    const parDesc = extractModelDescriptor(buildParallelModel(), 'ParallelModel.seq');
    expect(parDesc.kind).toBe('Parallel');
    expect(parDesc.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.name)).toEqual(['Test UUTs', 'Single Pass']);
    expect(parDesc.executionEntryPoints.some((e) => e.hidden && /Test Socket Entry Point/.test(e.name))).toBe(true);

    const batchDesc = extractModelDescriptor(buildBatchModel(), 'BatchModel.seq');
    expect(batchDesc.kind).toBe('Batch');
    expect(batchDesc.callbacks.some((c) => c.name === 'PreBatch')).toBe(true);
  });

  it('extracts custom Execution and Configuration entry points with RTS metadata', () => {
    const customEp = newSequence('Run Calibration', { kind: 'ExecutionEntryPoint' });
    customEp.props.fields!.push(
      container('RTS', [str('EntryPointNameExpr', '"Calibrate Station"'), str('Description', 'Runs calibration')]),
    );
    const customCfg = newSequence('Configure Hardware', { kind: 'ConfigurationEntryPoint' });
    const file = newSequenceFile({ sequences: [newSequence('MainSequence'), customEp, customCfg] });

    const desc = extractModelDescriptor(file, 'C:\\Models\\CustomModel.seq');
    expect(desc.kind).toBe('Custom');
    expect(desc.executionEntryPoints.map((e) => e.label)).toEqual(['Calibrate Station']);
    expect(desc.configurationEntryPoints.map((e) => e.name)).toEqual(['Configure Hardware']);
  });

  it('builds callback override sequences with expected parameters', () => {
    const preStep = ENGINE_CALLBACK_CATALOG.find((c) => c.name === 'SequenceFilePreStep')!;
    const seq = buildCallbackOverrideSequence(preStep);
    expect(seq.kind).toBe('Callback');
    expect(seq.name).toBe('SequenceFilePreStep');
    expect(seq.parameters.fields?.map((f) => f.name)).toEqual(['Step']);
  });
});

describe('setSequenceKind & setFileProtection ops + XML round-trip', () => {
  it('updates seq.kind and RTS.Type and round-trips through XML', () => {
    const doc = newSequenceFile();
    applyOpDraft(doc, { op: 'setSequenceKind', name: 'MainSequence', kind: 'ExecutionEntryPoint' });
    expect(doc.sequences[0].kind).toBe('ExecutionEntryPoint');
    applyOpDraft(doc, { op: 'setFileProtection', protection: 'lockedForEdit' });
    expect(doc.protection).toBe('lockedForEdit');

    const xml = writeXmlSeq(doc);
    const back = readXmlSeq(xml).doc;
    expect(back.sequences[0].kind).toBe('ExecutionEntryPoint');
  });

  it('round-trips NI TestStand RTS.Type (0/1/3/5/7) and ModelOption (0/1/2) accurately', () => {
    const doc = newSequenceFile({
      modelOption: { kind: 'file', path: 'ParallelModel.seq' },
      sequences: [
        newSequence('MainSequence', { kind: 'Normal' }),
        newSequence('PreUUT', { kind: 'Callback' }),
        newSequence('SequenceFileLoad', { kind: 'Callback' }),
        newSequence('Test UUTs', { kind: 'ExecutionEntryPoint' }),
        newSequence('Configure Model Options', { kind: 'ConfigurationEntryPoint' }),
      ],
    });
    const xml = writeXmlSeq(doc);
    expect(xml).toMatch(/<ModelOption[^>]*>\s*<value>2<\/value>/);
    const back = readXmlSeq(xml).doc;
    expect(back.modelOption).toEqual({ kind: 'file', path: 'ParallelModel.seq' });
    expect(back.sequences.map((s) => [s.name, s.kind])).toEqual([
      ['MainSequence', 'Normal'],
      ['PreUUT', 'Callback'],
      ['SequenceFileLoad', 'Callback'],
      ['Test UUTs', 'ExecutionEntryPoint'],
      ['Configure Model Options', 'ConfigurationEntryPoint'],
    ]);

    const noneDoc = newSequenceFile({ modelOption: { kind: 'none' } });
    const noneXml = writeXmlSeq(noneDoc);
    expect(noneXml).toMatch(/<ModelOption[^>]*>\s*<value>1<\/value>/);
    expect(readXmlSeq(noneXml).doc.modelOption).toEqual({ kind: 'none' });
  });

  it('decodes NI EPNameExpr ResStr labels and hides internal ShowEPForFileWin=false entry points', () => {
    const ep = newSequence('Test UUTs', { kind: 'ExecutionEntryPoint' });
    ep.props.fields!.push(container('RTS', [
      str('EPNameExpr', 'ResStr("MODEL", "TEST_UUTS")'),
      bool('ShowEPForFileWin', true),
    ]));
    const internalEp = newSequence('Hidden Helper EP', { kind: 'ExecutionEntryPoint' });
    internalEp.props.fields!.push(container('RTS', [
      str('EPNameExpr', '"Internal Use Only"'),
      bool('ShowEPForFileWin', false),
      bool('ShowEPForExeWin', false),
      bool('ShowEPAlways', false),
    ]));
    const cfgEp = newSequence('Configure Model Options', { kind: 'ConfigurationEntryPoint' });
    cfgEp.props.fields!.push(container('RTS', [
      str('EPNameExpr', 'ResStr("MODEL", "CONFIGURE_MODEL_OPTIONS")'),
      bool('ShowEPAlways', true),
    ]));
    const file = newSequenceFile({ sequences: [ep, internalEp, cfgEp] });
    const desc = extractModelDescriptor(file, 'ParallelModel.seq');
    expect(desc.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.label)).toEqual(['Test UUTs']);
    expect(desc.executionEntryPoints.find((e) => e.name === 'Hidden Helper EP')?.hidden).toBe(true);
    expect(desc.configurationEntryPoints.filter((e) => !e.hidden).map((e) => e.label)).toEqual(['Configure Model Options']);
  });
});
