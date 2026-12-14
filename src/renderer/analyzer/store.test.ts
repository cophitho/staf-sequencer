import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalysisResult, AnalyzerProject, Message } from '../../tools/analyzer/types';
import { useDocs } from '../store/docs';
import { goTo, setIgnored, useAnalyzer } from './store';

const msg = (key: string, stepId?: string): Message => ({
  ruleId: 'SQ_VariablesDefined', severity: 'error', text: `Problem ${key}`, file: '/w/Main.seq', key,
  location: stepId ? { sequence: 'MainSequence', group: 'Main', stepId, stepName: 'Measure' } : undefined,
});
const project: AnalyzerProject = {
  format: 'tsqa', version: 1, name: 'P', files: [], rules: {}, ignored: [], customRuleFiles: [],
  options: { analyzeSkippedSteps: false, analyzeSubsequences: false, analyzeModelFiles: false, autoSave: true },
};

describe('Analysis Results state', () => {
  beforeEach(() => {
    const setProject = vi.fn(async () => ({ ok: true }));
    (globalThis as { window?: unknown }).window = { sq: { tools: { analyzer: { setProject, project: async () => ({ project, path: '/p.tsqa', rules: [], errors: [] }) } } } };
    const result: AnalysisResult = { id: '1', startedAt: '', finishedAt: '', stopped: false, files: [], messages: [msg('a', 's1'), msg('b')], ignored: [], rules: [] };
    useAnalyzer.setState({ result, info: { project, path: '/p.tsqa', rules: [], errors: [] } });
  });

  it('ignoring a message moves it to the ignored list and saves the key in the project', async () => {
    await setIgnored([msg('a', 's1')], true);
    const s = useAnalyzer.getState();
    expect(s.result!.messages.map((m) => m.key)).toEqual(['b']);
    expect(s.result!.ignored.map((m) => m.key)).toEqual(['a']);
    expect(s.info!.project.ignored).toEqual(['a']);
    await setIgnored([msg('a', 's1')], false);
    expect(useAnalyzer.getState().result!.messages.map((m) => m.key).sort()).toEqual(['a', 'b']);
  });

  it('Go To Location selects the step in its open document', () => {
    useDocs.setState({ infos: { d1: { docId: 'd1', path: '/w/Main.seq', name: 'Main.seq', dirty: false, locked: false } } });
    expect(goTo(msg('a', 's1'))).toBe(true);
    expect(useDocs.getState().selection).toMatchObject({ docId: 'd1', sequence: 'MainSequence', group: 'Main', stepIds: ['s1'] });
    expect(goTo(msg('b'))).toBe(false);
  });
});
