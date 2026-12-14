// Operator interface state (Task 54). Everything comes from main through window.sq.station (StationCore),
// which talks to the engine lane's host when present and to the Simulated engine otherwise.
import { create } from 'zustand';
import type { ExecutionView, FileView, StationStatus, StepRow } from '../../../shared/ipc/station';
import { startUsersMirror, useUsers } from '../../users/store';

export interface OiState {
  strings: Record<string, string>;
  engine: { name: string; simulated: boolean } | null;
  status: StationStatus | null;
  files: FileView[];
  activeFileId: string | null;
  activeSequence: string;
  steps: StepRow[];
  executions: ExecutionView[];
  selectedExecId: string | null;
  view: 'sequences' | 'executions';
  starting: boolean;
  message: string;
  loginOpen: boolean;
  loginError: string;
  showReport: boolean;
  showErrors: boolean;
  drawerOpen: boolean;
  theme: 'station-dark' | 'station-light';
}

export const useOi = create<OiState>(() => ({
  strings: {}, engine: null, status: null, files: [], activeFileId: null, activeSequence: 'MainSequence', steps: [],
  executions: [], selectedExecId: null, view: 'sequences', starting: false, message: '', loginOpen: false, loginError: '',
  showReport: false, showErrors: false, drawerOpen: false, theme: 'station-dark',
}));

const set = useOi.setState;
const get = useOi.getState;
/** Executions this window started: these auto-select and switch to the Executions view. */
const mine = new Set<string>();

export const t = (tag: string, english: string) => get().strings[tag] ?? english;

export async function refreshFiles(): Promise<void> {
  const files = await window.sq.station.files();
  let active = get().activeFileId;
  if (!files.some((f) => f.fileId === active)) active = files[0]?.fileId ?? null;
  set({ files, activeFileId: active });
  await loadSteps();
}

export async function loadSteps(): Promise<void> {
  const { activeFileId, activeSequence } = get();
  if (!activeFileId) { set({ steps: [] }); return; }
  const r = await window.sq.station.fileInfo(activeFileId, activeSequence);
  if ('error' in r) { set({ steps: [], message: r.error }); return; }
  set({ steps: r.steps, activeSequence: r.sequence });
}

export async function refreshStatus(): Promise<void> { set({ status: await window.sq.station.status() }); }

function upsert(v: ExecutionView): void {
  const list = get().executions.filter((x) => x.executionId !== v.executionId);
  const i = get().executions.findIndex((x) => x.executionId === v.executionId);
  if (i >= 0) list.splice(i, 0, v); else list.push(v);
  set({ executions: list });
}

let started = false;
export function startOi(): void {
  if (started || !window.sq?.station) return;
  started = true;
  startUsersMirror();
  const theme = (localStorage.getItem('sq-oi-theme') as OiState['theme'] | null) ?? 'station-dark';
  document.documentElement.dataset.theme = theme;
  set({ theme });
  void window.sq.station.strings('TSQ_OI').then((strings) => set({ strings }));
  void window.sq.station.engineInfo().then((engine) => set({ engine }));
  void window.sq.station.executions().then((executions) => set({ executions }));
  void refreshFiles();
  void refreshStatus();
  window.sq.station.onEvent((m) => {
    if (m.kind === 'executionChanged' && m.execution) {
      upsert(m.execution);
      if (mine.has(m.execution.executionId) && m.event && (m.event as { t?: string }).t === 'executionStarted') set({ selectedExecId: m.execution.executionId, view: 'executions' });
    } else if (m.kind === 'executionClosed') {
      set({ executions: get().executions.filter((x) => x.executionId !== m.executionId), selectedExecId: get().selectedExecId === m.executionId ? null : get().selectedExecId });
    } else if (m.kind === 'fileOpened' || m.kind === 'fileClosed') void refreshFiles();
    else if (m.kind === 'loginChanged') void refreshStatus();
  });
  window.sq.doc?.onEvent((e) => { if (e.t === 'opened' || e.t === 'closed') void refreshFiles(); });
  // NI's OI opens the login dialog on first render when nobody is logged in.
  void window.sq.users.state().then((s) => { useUsers.setState({ state: s }); if (!s.user && s.options.loginOnStart) set({ loginOpen: true }); });
}

// ---- actions -------------------------------------------------------------------------------------

export async function login(loginName: string, password: string): Promise<void> {
  const r = await window.sq.users.login(loginName, password);
  if (r.ok) set({ loginOpen: false, loginError: '' });
  else set({ loginError: t('INVALID_LOGIN', r.error ?? 'Invalid user name or password.') });
}
export async function logout(): Promise<void> { await window.sq.users.logout(); set({ loginOpen: true, loginError: '' }); }

export async function openFile(): Promise<void> {
  const r = await window.sq.station.openFile();
  if (!r) return;
  if ('error' in r) { set({ message: r.error }); return; }
  set({ activeFileId: r.fileId, activeSequence: 'MainSequence', view: 'sequences' });
  await refreshFiles();
}

export async function closeFile(): Promise<void> {
  const id = get().activeFileId;
  if (!id) return;
  const r = await window.sq.station.closeFile(id);
  if (!r.ok) set({ message: r.error ?? '' });
  await refreshFiles();
}

export async function selectFile(fileId: string): Promise<void> { set({ activeFileId: fileId, activeSequence: 'MainSequence' }); await loadSteps(); }
export async function selectSequence(name: string): Promise<void> { set({ activeSequence: name, drawerOpen: false }); await loadSteps(); }

export async function execute(entryPoint: string | null, sequence?: string): Promise<void> {
  const fileId = get().activeFileId;
  if (!fileId) return;
  set({ starting: true, message: '', showReport: false });
  const r = await window.sq.station.start({ fileId, sequence: sequence ?? get().activeSequence, entryPoint });
  set({ starting: false });
  if ('error' in r) { set({ message: r.error }); return; }
  mine.add(r.executionId);
  set({ selectedExecId: r.executionId, view: 'executions' });
}

export async function control(action: Parameters<typeof window.sq.station.control>[1]): Promise<void> {
  const r = await window.sq.station.control(get().selectedExecId, action);
  if (!r.ok) set({ message: r.error ?? '' });
}

export async function answer(dialogId: string, value: unknown): Promise<void> {
  const r = await window.sq.station.answer(dialogId, value);
  if (!r.ok) set({ message: r.error ?? '' });
}

export async function closeExecution(id: string | 'completed'): Promise<void> {
  const r = await window.sq.station.closeExecution(id);
  if (!r.ok) set({ message: r.error ?? '' });
}

export function toggleTheme(): void {
  const theme = get().theme === 'station-dark' ? 'station-light' : 'station-dark';
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('sq-oi-theme', theme);
  set({ theme });
}

export const selectedExecution = (s: OiState) => s.executions.find((x) => x.executionId === s.selectedExecId) ?? null;
export const activeFile = (s: OiState) => s.files.find((f) => f.fileId === s.activeFileId) ?? null;

/** NI's GetExecutionDisplayText: "Socket: n", "Serial#: ...", the name, the state, then [result]. */
export function displayText(v: ExecutionView, sockets = 1): string {
  const parts: string[] = [];
  if (sockets > 1 && v.socket !== undefined) parts.push(`Socket: ${v.socket}`);
  if (v.serialNumber) parts.push(`Serial#: ${v.serialNumber}`);
  parts.push(v.name);
  if (v.state === 'Completed') parts.push(`Completed [${v.result === 'Error' && v.errors[0] ? `Error - ${v.errors[0].msg}` : v.result}]`);
  else parts.push(v.state);
  return parts.join(' ');
}
