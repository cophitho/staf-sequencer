// Sequence Analyzer renderer state: the last analysis, progress, and the current analyzer project.
import { create } from 'zustand';
import type { AnalysisResult, Message } from '../../tools/analyzer/types';
import type { AnalyzerEvent, AnalyzerProjectInfo } from '../../shared/ipc/tools';
import { useDocs } from '../store/docs';

export type GroupBy = 'none' | 'file' | 'rule' | 'severity';

interface AnalyzerState {
  result: AnalysisResult | null;
  scope: string;
  running: boolean;
  progress: { file: string; done: number; total: number } | null;
  info: AnalyzerProjectInfo | null;
  showIgnored: boolean;
  groupBy: GroupBy;
  error: string | null;
}

export const useAnalyzer = create<AnalyzerState>(() => ({
  result: null, scope: '', running: false, progress: null, info: null, showIgnored: false, groupBy: 'file', error: null,
}));

let started = false;
export function startAnalyzerMirror(): void {
  if (started || typeof window === 'undefined' || !window.sq?.tools) return;
  started = true;
  window.sq.tools.analyzer.onEvent((e: AnalyzerEvent) => {
    if (e.t === 'progress') useAnalyzer.setState({ running: true, progress: { file: e.file, done: e.done, total: e.total } });
    else if (e.t === 'done') useAnalyzer.setState({ running: false, progress: null, result: e.result, scope: e.scope });
    else useAnalyzer.setState((s) => (s.info ? { info: { ...s.info, project: e.project, path: e.path } } : {}));
  });
  void window.sq.tools.analyzer.last().then((r) => { if (r) useAnalyzer.setState({ result: r }); });
}

export async function refreshProject(): Promise<void> {
  const info = await window.sq.tools.analyzer.project();
  useAnalyzer.setState({ info });
}

async function run(p: Promise<{ ok: boolean; error?: string }>): Promise<void> {
  useAnalyzer.setState({ running: true, error: null });
  const r = await p;
  useAnalyzer.setState({ running: false, progress: null, error: r.ok ? null : r.error ?? null });
}

/** Analyze File: the current document as it is in the editor. */
export function analyzeCurrent(): Promise<void> {
  const id = useDocs.getState().selection.docId;
  if (!id) return Promise.resolve();
  return run(window.sq.tools.analyzer.analyzeDoc(id));
}
export const analyzeProject = () => run(window.sq.tools.analyzer.analyzeProject());
/** Restart: repeats the last kind of analysis. */
export function restart(): Promise<void> {
  const s = useAnalyzer.getState();
  return s.scope && s.info && s.scope === s.info.project.name ? analyzeProject() : analyzeCurrent();
}

/** Ignore or reactivate a message; the project remembers ignored message keys. */
export async function setIgnored(msgs: Message[], ignore: boolean): Promise<void> {
  if (!useAnalyzer.getState().info) await refreshProject();
  const info = useAnalyzer.getState().info!;
  const keys = new Set(info.project.ignored);
  for (const m of msgs) (ignore ? keys.add(m.key) : keys.delete(m.key));
  const project = { ...info.project, ignored: [...keys] };
  await window.sq.tools.analyzer.setProject(project);
  useAnalyzer.setState((s) => {
    if (!s.result) return { info: { ...info, project } };
    const all = [...s.result.messages, ...s.result.ignored];
    return {
      info: { ...info, project },
      result: { ...s.result, messages: all.filter((m) => !keys.has(m.key)), ignored: all.filter((m) => keys.has(m.key)) },
    };
  });
}

/** Go To Location: selects the step in its open document. */
export function goTo(m: Message): boolean {
  const d = useDocs.getState();
  const docId = Object.keys(d.infos).find((id) => d.infos[id].path === m.file) ?? (d.selection.docId && !d.infos[d.selection.docId]?.path ? d.selection.docId : undefined);
  if (!docId || !m.location) return false;
  const loc = m.location;
  d.select({ docId, sequence: loc.sequence ?? null, group: loc.group ?? 'Main', stepIds: loc.stepId ? [loc.stepId] : [] });
  return true;
}
