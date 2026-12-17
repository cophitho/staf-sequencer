import { describe, expect, it } from 'vitest';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { makeStep } from '../../shared/steps/builtins/core';
import { analyze, DEFAULT_OPTIONS, RC, toMigrationMarkdown } from './index';
import { defaultExpr } from '../common/expr';
import { getStepType } from '../../shared/steps/registry';

describe('TestStand migration readiness analyzer rules', () => {
  it('flags binary files, legacy callbacks, NI paths, NXG/DAQ steps, and 32-bit/ActiveX usage and formats Markdown', async () => {
    const legacyCb = newSequence('ReportOptions', { kind: 'Callback' });
    const main = newSequence('MainSequence', {
      main: [
        makeStep('Action', 'Old NXG Step', [], {}, { adapter: 'LabVIEWNXG', module: { adapter: 'LabVIEWNXG', path: 'C:\\National Instruments\\TestStand 2023\\foo.vi', params: [] } }),
        makeStep('Action', 'ActiveX Legacy', [], {}, { adapter: 'ActiveX', module: { adapter: 'ActiveX', path: 'C:\\vendor\\driver_32.dll', params: [] } }),
      ],
    });
    const doc = newSequenceFile({
      path: 'C:\\bench\\legacy.seq',
      format: 'binary-converted',
      sequences: [main, legacyCb],
      modelOption: { kind: 'file', path: 'C:\\National Instruments\\TestStand 2023\\Components\\Models\\SequentialModel.seq' },
    });

    const openDocs = new Map([[doc.path!, doc]]);
    const res = await analyze([{ path: doc.path!, doc }], { rules: {}, exclude: [], ignore: [], customRuleFiles: [], files: [], options: DEFAULT_OPTIONS }, {
      stepType: getStepType,
      expr: await defaultExpr(),
      openDocs,
    });

    const ids = new Set(res.messages.map((m) => m.ruleId));
    expect(ids.has(RC.binaryFile)).toBe(true);
    expect(ids.has(RC.legacyCallbacks)).toBe(true);
    expect(ids.has(RC.unsupportedAdapters)).toBe(true);
    expect(ids.has(RC.hardcodedNiPaths)).toBe(true);
    expect(ids.has(RC.activeXOr32Bit)).toBe(true);

    const md = toMigrationMarkdown(res);
    expect(md).toContain('TestStand Migration Readiness Report');
    expect(md).toContain('SQ_CompatLegacyCallbacks');
  });
});
