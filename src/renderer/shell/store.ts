// Shell state (Tasks 3 and 40): mode, run state, locks, toolbar and menu customizations, auto-hidden panes,
// status bar fields. Persistent parts are mirrored to settings through saveSetting().
import { create } from 'zustand';
import { DEFAULT_TOOLBAR, type MenuEntry, type MenuId } from '../../shared/commands';

export type ShellMode = 'edit' | 'run';
export type Side = 'left' | 'right' | 'bottom';
export interface HiddenPane { id: string; side: Side }
export interface LockState { toolbars: boolean; menus: boolean; panes: boolean }

/** Panes auto-hidden on a fresh layout: the agent waits as a side tab on the right, as the Sequence
 *  Editor's AI pane does (e2e/parity frame 01), and docks full height on the right edge when pinned. */
export const defaultHidden = (): Record<ShellMode, HiddenPane[]> => ({
  edit: [{ id: 'agent', side: 'right' }],
  run: [{ id: 'agent', side: 'right' }],
});

export interface ShellState {
  ready: boolean;
  platform: string;
  /** Draw the 39px menu bar in the renderer (Windows, Linux, or SQ_RENDERER_MENU=1). */
  rendererMenu: boolean;
  mode: ShellMode;
  /** An execution is running: the title reads [Running...]. The run lane sets it. */
  running: boolean;
  lock: LockState;
  toolbar: string[];
  menus: Partial<Record<MenuId, MenuEntry[]>>;
  hidden: Record<ShellMode, HiddenPane[]>;
  /** Panes the user closed, per mode, so new-pane defaults do not reopen them. */
  closed: Record<ShellMode, string[]>;
  /** Auto-hidden pane shown as a flyout. */
  flyout: string | null;
  user: string;
  environment: string;
  /** Station model file name, shown when a file uses the station model. */
  stationModel: string;
  /** Short message in a toast. */
  toast: { id: number; text: string } | null;
  settings: Record<string, unknown>;
}

export const DEFAULT_LOCK: LockState = { toolbars: false, menus: false, panes: false };

export const useShell = create<ShellState>(() => ({
  ready: false,
  platform: typeof window !== 'undefined' && window.sq ? window.sq.app.platform : 'linux',
  rendererMenu: true,
  mode: 'edit',
  running: false,
  lock: DEFAULT_LOCK,
  toolbar: DEFAULT_TOOLBAR,
  menus: {},
  hidden: defaultHidden(),
  closed: { edit: [], run: [] },
  flyout: null,
  user: 'administrator',
  environment: '<Global>',
  stationModel: 'SequentialModel.seq',
  toast: null,
  settings: {},
}));

/** Writes one setting to main and to the local mirror. */
export function saveSetting(key: string, value: unknown): void {
  useShell.setState((s) => ({ settings: { ...s.settings, [key]: value } }));
  void window.sq?.shell.setSetting(key, value);
}

export function setting<T>(key: string): T | undefined {
  return useShell.getState().settings[key] as T | undefined;
}

let toastId = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** Shows a short message (errors from IPC results, confirmations). */
export function notify(text: string): void {
  useShell.setState({ toast: { id: ++toastId, text } });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => useShell.setState({ toast: null }), 4000);
}

/** Loads persisted shell state. Called once before the dock is created. */
export async function loadShellSettings(): Promise<void> {
  const sq = window.sq;
  const [settings, env] = await Promise.all([sq.shell.getSettings(), sq.shell.env()]);
  const platform = sq.app.platform;
  useShell.setState({
    settings,
    platform,
    rendererMenu: platform !== 'darwin' || env.rendererMenu,
    lock: { ...DEFAULT_LOCK, ...(settings['lock'] as Partial<LockState> | undefined) },
    toolbar: Array.isArray(settings['toolbar']) ? (settings['toolbar'] as string[]) : DEFAULT_TOOLBAR,
    menus: (settings['menus'] as ShellState['menus'] | undefined) ?? {},
    hidden: { ...defaultHidden(), ...(settings['hidden'] as ShellState['hidden'] | undefined) },
    closed: { edit: [], run: [], ...(settings['closed'] as ShellState['closed'] | undefined) },
    ready: true,
  });
}

/** Lets the run lane flip the title to [Running...] and switch layouts. */
export function setRunning(running: boolean): void {
  useShell.setState({ running });
}

/** Status bar fields other lanes own (users lane: user; environments: environment; station: model). */
export function setStatus(fields: Partial<Pick<ShellState, 'user' | 'environment' | 'stationModel'>>): void {
  useShell.setState(fields);
}
