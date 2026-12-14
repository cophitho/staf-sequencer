// Deployment Utility state: the open .tsqd spec, the last analysis or build, and the live build log.
import { create } from 'zustand';
import type { BuildResult } from '../../tools/deploy/build';
import type { LogEntry } from '../../tools/deploy/log';
import type { DeploySpec } from '../../tools/deploy/spec';
import type { DeployEvent } from '../../shared/ipc/tools';
import { notify } from '../shell';

export type DeployTab = 'mode' | 'source' | 'files' | 'installer' | 'status';

interface DeployState {
  spec: DeploySpec | null;
  path: string | null;
  dirty: boolean;
  tab: DeployTab;
  running: 'analyze' | 'build' | null;
  progress: { value: number; text: string };
  log: LogEntry[];
  result: BuildResult | null;
}

export const useDeploy = create<DeployState>(() => ({
  spec: null, path: null, dirty: false, tab: 'mode', running: null, progress: { value: 0, text: '' }, log: [], result: null,
}));

let started = false;
export function startDeployMirror(): void {
  if (started || typeof window === 'undefined' || !window.sq?.tools) return;
  started = true;
  window.sq.tools.deploy.onEvent((e: DeployEvent) => {
    if (e.t === 'log') useDeploy.setState((s) => ({ log: [...s.log, e.entry] }));
    else if (e.t === 'progress') useDeploy.setState({ progress: { value: e.value, text: e.text } });
    else useDeploy.setState({ result: e.result });
  });
}

export function edit(patch: (s: DeploySpec) => DeploySpec): void {
  useDeploy.setState((st) => (st.spec ? { spec: patch(st.spec), dirty: true } : {}));
}

export async function newSpec(): Promise<void> {
  const r = await window.sq.tools.deploy.newSpec();
  useDeploy.setState({ spec: r.spec, path: null, dirty: false, tab: 'mode', log: [], result: null, progress: { value: 0, text: '' } });
}

export async function loadSpec(path?: string): Promise<void> {
  const r = await window.sq.tools.deploy.open(path);
  if (r.ok && r.value) useDeploy.setState({ spec: r.value.spec, path: r.value.path, dirty: false, log: [], result: null, progress: { value: 0, text: '' } });
  else if (r.error) notify(r.error);
}

export async function saveSpec(saveAs = false): Promise<boolean> {
  const { spec, path } = useDeploy.getState();
  if (!spec) return false;
  const r = await window.sq.tools.deploy.save(spec, path, saveAs);
  if (r.ok && r.value) { useDeploy.setState({ path: r.value, dirty: false }); return true; }
  if (r.error) notify(r.error);
  return false;
}

async function run(kind: 'analyze' | 'build'): Promise<void> {
  const { spec, path } = useDeploy.getState();
  if (!spec) return;
  useDeploy.setState({ running: kind, log: [], result: null, progress: { value: 0, text: 'Starting' }, tab: kind === 'build' ? 'status' : useDeploy.getState().tab });
  const r = await (kind === 'build' ? window.sq.tools.deploy.build(spec, path) : window.sq.tools.deploy.analyze(spec, path));
  useDeploy.setState({ running: null, ...(r.value ? { result: r.value, log: r.value.log } : {}) });
  if (!r.ok && r.error) notify(r.error);
}
export const analyzeSpec = () => run('analyze');
export const buildSpec = () => run('build');
