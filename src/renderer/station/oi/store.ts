// Operator interface state (Task 54). Everything comes from main through window.sq.station (StationCore),
// which talks to the engine lane's host when present and to the Simulated engine otherwise.
import { create } from 'zustand';
import type {
  ExecutionView, FileView, StationConfigSummary, StationMetricsView, StationStatus, StationTask, StepRow, UiProfile,
} from '../../../shared/ipc/station';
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
  metrics: StationMetricsView | null;
  tasks: StationTask[];
  activeTaskId: string | null;
  configSummary: StationConfigSummary | null;
  uiProfiles: UiProfile[];
  configDrawerOpen: boolean;
  barcodeText: string;
  barcodeError: string;
  pendingBarcode: { serial: string; executionId: string; expiresAt: number } | null;
}

export const useOi = create<OiState>(() => ({
  strings: {}, engine: null, status: null, files: [], activeFileId: null, activeSequence: 'MainSequence', steps: [],
  executions: [], selectedExecId: null, view: 'sequences', starting: false, message: '', loginOpen: false, loginError: '',
  showReport: false, showErrors: false, drawerOpen: false, theme: 'station-dark',
  metrics: null, tasks: [], activeTaskId: null, configSummary: null, uiProfiles: [],
  configDrawerOpen: false, barcodeText: '', barcodeError: '', pendingBarcode: null,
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

export async function refreshProductionData(): Promise<void> {
  const s = window.sq?.station;
  if (!s) return;
  const [tasksRes, configSummary, uiProfiles] = await Promise.all([
    s.tasksList(),
    s.configSummary(),
    s.uiProfilesList(),
  ]);
  const metrics = await s.metricsGet(tasksRes.activeTaskId);
  set({
    tasks: tasksRes.tasks,
    activeTaskId: tasksRes.activeTaskId,
    metrics,
    configSummary,
    uiProfiles,
  });
}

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
  void refreshProductionData();
  window.sq.station.onEvent((m) => {
    if (m.kind === 'executionChanged' && m.execution) {
      upsert(m.execution);
      if (mine.has(m.execution.executionId) && m.event && (m.event as { t?: string }).t === 'executionStarted') set({ selectedExecId: m.execution.executionId, view: 'executions' });
      const pending = get().pendingBarcode;
      if (pending && Date.now() > pending.expiresAt) {
        set({ pendingBarcode: null });
      } else if (pending && m.execution.executionId === pending.executionId) {
        if (m.execution.state === 'Completed') {
          set({ pendingBarcode: null });
        } else if (m.execution.waiting?.kind === 'uutInfo') {
          const dialogId = m.execution.waiting.dialogId;
          const serial = pending.serial;
          set({ pendingBarcode: null, barcodeText: '' });
          void answer(dialogId, serial);
        }
      }
    } else if (m.kind === 'executionClosed') {
      const pending = get().pendingBarcode;
      if (pending && pending.executionId === m.executionId) set({ pendingBarcode: null });
      set({ executions: get().executions.filter((x) => x.executionId !== m.executionId), selectedExecId: get().selectedExecId === m.executionId ? null : get().selectedExecId });
    } else if (m.kind === 'fileOpened' || m.kind === 'fileClosed') {
      void refreshFiles();
      void refreshProductionData();
    } else if (m.kind === 'loginChanged') {
      void refreshStatus();
      void refreshProductionData();
    } else if (m.kind === 'metricsChanged' && m.metrics) {
      set({ metrics: m.metrics });
    } else if (m.kind === 'tasksChanged' && m.tasks) {
      set({ tasks: m.tasks, activeTaskId: m.activeTaskId ?? null });
      void window.sq.station.configSummary().then((configSummary) => set({ configSummary }));
    } else if (m.kind === 'uiProfilesChanged' && m.uiProfiles) {
      set({ uiProfiles: m.uiProfiles });
    }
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

export async function execute(entryPoint: string | null, sequence?: string): Promise<string | null> {
  const fileId = get().activeFileId;
  if (!fileId) return null;
  set({ starting: true, message: '', showReport: false });
  const r = await window.sq.station.start({ fileId, sequence: sequence ?? get().activeSequence, entryPoint });
  set({ starting: false });
  if ('error' in r) { set({ message: r.error }); return null; }
  mine.add(r.executionId);
  set({ selectedExecId: r.executionId, view: 'executions' });
  return r.executionId;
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

export async function activateTask(id: string | null): Promise<void> {
  const r = await window.sq.station.taskActivate(id);
  if (!r.ok) { set({ message: r.error ?? '' }); return; }
  if (r.file) set({ activeFileId: r.file.fileId, activeSequence: 'MainSequence' });
  await refreshFiles();
  await refreshProductionData();
}

export async function saveTask(task: Omit<StationTask, 'updatedAt'> & { updatedAt?: number }): Promise<boolean> {
  const r = await window.sq.station.tasksSave(task);
  if (!r.ok) { set({ message: r.error ?? 'Failed to save task.' }); return false; }
  await refreshProductionData();
  return true;
}

export async function deleteTask(id: string): Promise<void> {
  const r = await window.sq.station.tasksDelete(id);
  if (!r.ok) { set({ message: r.error ?? 'Failed to delete task.' }); return; }
  await refreshProductionData();
}

export async function resetMetrics(): Promise<void> {
  const r = await window.sq.station.metricsReset(get().activeTaskId);
  if (!r.ok) { set({ message: r.error ?? 'Could not reset metrics.' }); return; }
  if (r.metrics) set({ metrics: r.metrics });
}

export async function exportMetricsCsv(): Promise<void> {
  const r = await window.sq.station.metricsExportCsv(get().activeTaskId);
  if (!r.ok && r.error) set({ message: r.error });
  else if (r.ok && r.path) set({ message: `Exported yield report to ${r.path}` });
}

export async function submitBarcode(rawSerial: string): Promise<void> {
  const serial = rawSerial.trim();
  if (!serial) { set({ barcodeError: 'Scan or enter a UUT serial number.' }); return; }
  const task = get().tasks.find((x) => x.id === get().activeTaskId) ?? null;
  if (task?.barcodeRegex?.trim()) {
    try {
      const rx = new RegExp(task.barcodeRegex.trim());
      if (!rx.test(serial)) {
        set({ barcodeError: `Barcode "${serial}" does not match pattern ${task.barcodeRegex}.` });
        return;
      }
    } catch {
      set({ barcodeError: `Invalid barcode regex on task: ${task.barcodeRegex}` });
      return;
    }
  }
  set({ barcodeError: '' });

  const waitingExec = get().executions.find((e) => e.waiting?.kind === 'uutInfo');
  if (waitingExec?.waiting) {
    set({ barcodeText: '', pendingBarcode: null });
    await answer(waitingExec.waiting.dialogId, serial);
    return;
  }

  if (task?.autoStartOnScan === false) {
    set({ message: `Barcode "${serial}" validated. Press Start / Entry Point to run.` });
    return;
  }

  const fileId = get().activeFileId;
  if (!fileId) { set({ barcodeError: 'Open a sequence file or activate a Station Task first.' }); return; }
  const ep = task?.entryPoint ?? activeFile(get())?.entryPoints[0] ?? 'Test UUTs';
  const seq = task?.sequence || get().activeSequence || 'MainSequence';
  set({ pendingBarcode: null });
  const execId = await execute(ep, seq);
  if (execId) {
    const cur = get().executions.find((e) => e.executionId === execId);
    if (cur?.waiting?.kind === 'uutInfo') {
      set({ barcodeText: '' });
      await answer(cur.waiting.dialogId, serial);
    } else if (!cur || cur.state !== 'Completed') {
      set({ pendingBarcode: { serial, executionId: execId, expiresAt: Date.now() + 15_000 } });
    }
  }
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
