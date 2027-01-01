// The shell's own commands (Tasks 3 and 40): File, Edit routing, View panes and layout, Window and Help.
// Other lanes register the rest; unregistered ids render disabled with a reason.
import { COMMANDS, DEFAULT_TOOLBAR, accelMatches } from '../../shared/commands';
import { getPanels, hasCommand, registerCommand } from '../panels/registry';
import { useDocs } from '../store/docs';
import { invoke } from './commandState';
import { openCustomize } from './Customize';
import { closeDocument, dock, docPanelId, selectDoc } from './dock';
import { currentMenus, toNativeMenus } from './menuModel';
import { showMessage } from './overlays';
import { DEFAULT_LOCK, notify, saveSetting, useShell } from './store';

// ---- edit routing: text fields get native editing, panes get their own cut/copy/paste ----

export type EditAction = 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll' | 'rename';
export interface EditTarget {
  /** true, or a reason the action is unavailable. */
  can(action: EditAction): true | string;
  run(action: EditAction): void;
}

let activeTarget: EditTarget | null = null;
let defaultTarget: EditTarget | null = null;
/** The pane with keyboard focus claims Cut/Copy/Paste/Delete/Select All/Rename. */
export function setEditTarget(t: EditTarget | null): void { activeTarget = t; }
/** Used when no pane has claimed edits (the Steps grid). */
export function setDefaultEditTarget(t: EditTarget | null): void { defaultTarget = t; }
const target = () => activeTarget ?? defaultTarget;

export function textFocused(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly;
  if (el instanceof HTMLInputElement) return !el.readOnly && !['checkbox', 'radio', 'button', 'submit'].includes(el.type);
  return false;
}

// ---- view history (Back / Forward) ----

interface Loc { docId: string; sequence: string | null }
const back: Loc[] = [];
const fwd: Loc[] = [];
let current: Loc | null = null;
let navigating = false;
useDocs.subscribe((s, prev) => {
  const { docId, sequence } = s.selection;
  if (navigating || !docId || (docId === prev.selection.docId && sequence === prev.selection.sequence)) return;
  if (current && (current.docId !== docId || current.sequence !== sequence)) { back.push(current); fwd.length = 0; }
  current = { docId, sequence };
});
const alive = (l: Loc) => !!useDocs.getState().docs[l.docId];
function go(from: Loc[], to: Loc[]): void {
  while (from.length && !alive(from[from.length - 1])) from.pop();
  const l = from.pop();
  if (!l) return;
  if (current) to.push(current);
  current = l;
  navigating = true;
  try { useDocs.getState().select({ docId: l.docId, sequence: l.sequence, stepIds: [] }); } finally { navigating = false; }
}

// ---- registration ----

const curDoc = () => useDocs.getState().selection.docId;
const needDoc = (): true | string => (curDoc() ? true : 'No sequence file is open.');

async function result(p: Promise<{ ok: boolean; error?: string }>): Promise<void> {
  const r = await p;
  if (!r.ok && r.error) notify(r.error);
}

let registered = false;
export function registerShellCommands(): void {
  if (registered) return;
  registered = true;
  const sq = window.sq;

  // File
  registerCommand('file.newSequenceFile', async () => { await sq.doc.create(); });
  registerCommand('file.open', async () => {
    const r = await sq.doc.openDialog();
    if (r && 'error' in r) notify(r.error);
  });
  registerCommand('file.close', async () => { const d = curDoc(); if (d) await closeDocument(d); }, needDoc);
  registerCommand('file.save', () => result(sq.doc.save(curDoc()!)), needDoc);
  registerCommand('file.saveAs', () => result(sq.doc.saveAs(curDoc()!)), needDoc);
  registerCommand('file.saveAll', async () => {
    const { order, infos } = useDocs.getState();
    for (const id of order) if (infos[id]?.dirty || !infos[id]?.path) await result(sq.doc.save(id));
  }, () => (useDocs.getState().order.length ? true : 'No file is open.'));
  registerCommand('file.unloadAllModules', async () => {
    const r = await sq.run.send({ t: 'unloadAllModules' });
    if (r.ok) notify('All modules unloaded.');
    else if (r.error) notify(r.error);
  });
  registerCommand('file.exit', async () => {
    for (const id of [...useDocs.getState().order]) if (!(await closeDocument(id))) return;
    dock.flushSave();
    await sq.shell.quit();
  });

  // Edit: undo and redo act on the document; the rest go to the focused pane.
  registerCommand('edit.undo', () => { if (textFocused()) void sq.shell.editRole('undo'); else void result(sq.doc.undo(curDoc()!)); },
    () => (textFocused() ? true : needDoc()));
  registerCommand('edit.redo', () => { if (textFocused()) void sq.shell.editRole('redo'); else void result(sq.doc.redo(curDoc()!)); },
    () => (textFocused() ? true : needDoc()));
  for (const a of ['cut', 'copy', 'paste', 'delete', 'selectAll', 'rename'] as EditAction[]) {
    registerCommand(`edit.${a}`, () => {
      if (textFocused() && a !== 'rename') { void sq.shell.editRole(a); return; }
      target()?.run(a);
    }, () => {
      if (textFocused() && a !== 'rename') return true;
      const t = target();
      return t ? t.can(a) : (COMMANDS[`edit.${a}`]?.pending ?? 'Not available.');
    });
  }

  // View: layout and modes
  registerCommand('view.back', () => go(back, fwd), () => (back.some(alive) ? true : 'No earlier view.'));
  registerCommand('view.forward', () => go(fwd, back), () => (fwd.some(alive) ? true : 'No later view.'));
  registerCommand('view.steps', () => { const d = curDoc(); if (d) dock.api?.getPanel(docPanelId(d))?.api.setActive(); }, needDoc);
  registerCommand('view.customize', () => openCustomize('toolbar'),
    () => (useShell.getState().lock.toolbars && useShell.getState().lock.menus ? 'Toolbars and menus are locked.' : true));
  registerCommand('view.lockUi', () => {
    const l = useShell.getState().lock;
    const any = l.toolbars || l.menus || l.panes;
    const lock = any ? DEFAULT_LOCK : { toolbars: true, menus: true, panes: true };
    useShell.setState({ lock });
    saveSetting('lock', lock);
    notify(any ? 'UI configuration unlocked.' : 'UI configuration locked.');
  }, undefined, () => { const l = useShell.getState().lock; return l.toolbars || l.menus || l.panes; });
  registerCommand('view.resetUi', () => {
    useShell.setState({ toolbar: DEFAULT_TOOLBAR, menus: {} });
    saveSetting('toolbar', undefined);
    saveSetting('menus', undefined);
    dock.reset();
  }, () => { const l = useShell.getState().lock; return l.toolbars || l.menus || l.panes ? 'The UI configuration is locked.' : true; });
  for (const [id, theme] of [['view.themeDark', 'dark'], ['view.themeClassic', 'classic']] as const) {
    registerCommand(id, () => { saveSetting('theme', theme); notify(theme === 'dark' ? 'Graphite Dark theme.' : 'Classic Light theme.'); },
      undefined, () => (useShell.getState().settings['theme'] === 'classic' ? 'classic' : 'dark') === theme);
  }
  registerCommand('view.editMode', () => dock.setMode('edit'), undefined, () => useShell.getState().mode === 'edit');
  registerCommand('view.runMode', () => dock.setMode('run'), undefined, () => useShell.getState().mode === 'run');

  // Window
  const centre = () => (dock.centreWindowCount() ? true : 'No windows are open.');
  registerCommand('window.cascade', () => dock.cascade(), centre);
  registerCommand('window.tile', () => dock.tile(), centre);
  registerCommand('window.closeAll', async () => {
    for (const id of [...useDocs.getState().order]) if (!(await closeDocument(id))) return;
  }, centre);

  // Track MRU sequence files whenever a saved file opens or becomes active.
  useDocs.subscribe((s) => {
    const id = s.selection.docId;
    const p = id ? s.infos[id]?.path : null;
    if (!p) return;
    const prev = (useShell.getState().settings['mru.sequenceFiles'] as string[] | undefined) ?? [];
    if (prev[0] === p) return;
    const next = [p, ...prev.filter((x) => x !== p)].slice(0, 10);
    saveSetting('mru.sequenceFiles', next);
  });

  // Help
  registerCommand('help.gettingStarted', async () => {
    const { openGettingStartedDialog } = await import('../dialogs/GettingStartedDialog');
    await openGettingStartedDialog();
  });
  registerCommand('help.guideToDocumentation', async () => {
    const { openGettingStartedDialog } = await import('../dialogs/GettingStartedDialog');
    await openGettingStartedDialog();
  });
  registerCommand('help.checkForUpdates', async () => {
    const { openUpdateCenter } = await import('../dialogs/UpdateCenterDialog');
    await openUpdateCenter();
  });
  registerCommand('help.about', async () => {
    const version = await sq.app.version();
    await showMessage('About STAF Sequencer', <div className="sq-about" data-testid="sq-about"><b>STAF Sequencer</b><p>Version {version}</p><p>© 2026 STAF Automations</p><p>Based on Test Sequencer by TestFlow Technologies Inc., MIT licensed.</p></div>);
  });
}

/** View menu commands for registered panes: by the pane's `command`, or a View command with its title. */
export function registerPaneCommands(): void {
  const viewByLabel = new Map(Object.values(COMMANDS).filter((c) => c.id.startsWith('view.')).map((c) => [c.label.toLowerCase(), c.id]));
  for (const def of getPanels()) {
    const id = def.command ?? viewByLabel.get(def.title.toLowerCase());
    if (id && !hasCommand(id)) registerCommand(id, () => dock.openPanel(def.id));
  }
}

/** Shortcuts on Windows and Linux (macOS menus own their accelerators). */
export function installKeyboard(): () => void {
  const withAccel = Object.values(COMMANDS).filter((c) => c.accel);
  const textKeys = new Set(['edit.undo', 'edit.redo', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.delete', 'edit.selectAll']);
  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector('.sq-scrim')) return;
    const platform = useShell.getState().platform;
    const hit = withAccel.find((c) => accelMatches(c.accel!, e, platform));
    if (!hit) return;
    if (textFocused() && hit.id === 'edit.rename') return;
    // Text fields: Windows and Linux edit natively; a Mac without its Edit menu routes to native roles.
    if (textFocused() && textKeys.has(hit.id) && platform !== 'darwin') return;
    e.preventDefault();
    invoke(hit.id);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

/** Keeps the native macOS menu's enabled states and file names current. */
export function installNativeMenuSync(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const push = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const st = useDocs.getState();
      const name = st.selection.docId ? st.infos[st.selection.docId]?.name : undefined;
      window.sq.shell.setMenu(toNativeMenus(currentMenus(), name));
    }, 120);
  };
  push();
  const a = useDocs.subscribe(push);
  const b = useShell.subscribe(push);
  const c = window.sq.shell.onCommand((id) => invoke(id));
  return () => { a(); b(); c(); };
}

/** The users lane reports the logged-in user; until it exists the status bar keeps its default. */
export function installUserStatus(): void {
  const users = (window.sq as { users?: { state(): Promise<{ user: { loginName: string } | null }>; onEvent(cb: () => void): () => void } }).users;
  if (!users?.state) return;
  const refresh = () => void users.state().then((s) => useShell.setState({ user: s.user?.loginName ?? '' })).catch(() => undefined);
  refresh();
  users.onEvent?.(refresh);
}

export { selectDoc };
