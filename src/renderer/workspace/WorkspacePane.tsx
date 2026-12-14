// Workspace pane (Task 45): projects, folders and files. Double-click opens a sequence file. Source control
// (Task 59) adds badges through registerWorkspaceBadgeProvider; the pane leaves a slot for them.
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import type { WorkspaceDoc } from '../../shared/model/doc';
import { confirmDialog, promptDialog } from '../dialogs/host';
import { Button, cx, Empty, openContextMenu, PaneTitle, type MenuItem } from '../dialogs/ui';
import { reportError } from '../settings/edit';
import { openFilesNow } from '../settings/scope';
import { openWorkspaceItemProperties } from './WorkspaceDialogs';
import { addFiles, addFolder, addProject, emptyWorkspace, moveAt, removeAt, renameAt, rows, type WsRow } from './wsOps';

// ---- workspace state (mirrors main; every change is saved) ---------------------------------------

interface WsState { doc: WorkspaceDoc | null; dirty: boolean; loaded: boolean }
export const useWorkspace = create<WsState>(() => ({ doc: null, dirty: false, loaded: false }));

export async function loadWorkspace(): Promise<void> {
  const api = window.sq?.editor;
  if (!api) return;
  const s = await api.workspace.get();
  useWorkspace.setState({ doc: s.doc, dirty: s.dirty, loaded: true });
}

export async function setWorkspace(doc: WorkspaceDoc | null, dirty = true): Promise<void> {
  useWorkspace.setState({ doc, dirty });
  const r = await window.sq?.editor?.workspace.set(doc, dirty);
  if (r && !r.ok && r.error) reportError(r.error);
}

export async function newWorkspace(): Promise<void> {
  const cur = useWorkspace.getState();
  if (cur.doc && cur.dirty && !(await confirmDialog('New Workspace', 'Discard the changes to the current workspace?', 'Discard'))) return;
  await setWorkspace(addProject(emptyWorkspace(), 'Project'), true);
}

export async function openWorkspace(): Promise<void> {
  const s = await window.sq?.editor?.workspace.open();
  if (s) useWorkspace.setState({ doc: s.doc, dirty: s.dirty, loaded: true });
}

export async function closeWorkspace(): Promise<void> {
  const cur = useWorkspace.getState();
  if (cur.doc && cur.dirty && !(await confirmDialog('Close Workspace', 'The workspace has unsaved changes. Close it anyway?', 'Close'))) return;
  await setWorkspace(null, false);
}

export async function saveWorkspaceAs(): Promise<void> {
  const r = await window.sq?.editor?.workspace.saveAs();
  if (r?.ok) useWorkspace.setState({ dirty: false });
  else if (r?.error) reportError(r.error);
}

/** File > Add File to Workspace: the current file (or a picked one) goes into the first project. */
export async function addCurrentFileToWorkspace(path?: string | null): Promise<void> {
  let ws = useWorkspace.getState().doc ?? addProject(emptyWorkspace(), 'Project');
  if (ws.projects.length === 0) ws = addProject(ws, 'Project');
  const files = path ? [path] : (await window.sq?.editor?.pickFiles({ title: 'Add Files to Workspace', multi: true, extensions: ['seq'] })) ?? [];
  if (files.length) await setWorkspace(addFiles(ws, [0], files));
}

// ---- badge slot for source control (Task 59) -----------------------------------------------------

export interface WorkspaceBadge { text: string; tone?: 'ok' | 'warn'; title?: string }
type BadgeProvider = (path: string) => WorkspaceBadge | null;
const useBadges = create<{ provider: BadgeProvider | null; tick: number }>(() => ({ provider: null, tick: 0 }));

/** Source control registers a provider; call refreshWorkspaceBadges() when statuses change. */
export function registerWorkspaceBadgeProvider(provider: BadgeProvider | null): void {
  useBadges.setState((s) => ({ provider, tick: s.tick + 1 }));
}
export function refreshWorkspaceBadges(): void {
  useBadges.setState((s) => ({ tick: s.tick + 1 }));
}

// ---- pane ---------------------------------------------------------------------------------------

async function openFile(path: string): Promise<void> {
  const r = await window.sq?.doc.open(path);
  if (r && 'error' in r) reportError(r.error);
}

export function WorkspacePane() {
  const { doc, dirty, loaded } = useWorkspace();
  const provider = useBadges((s) => s.provider);
  useBadges((s) => s.tick);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<string | null>(null);
  useEffect(() => { if (!loaded) void loadWorkspace(); }, [loaded]);

  if (!doc)
    return (
      <div className="sqe-pane" data-testid="workspace">
        <PaneTitle>Workspace</PaneTitle>
        <Empty>No workspace is open.</Empty>
        <div className="sqe-pane-toolbar"><Button onClick={() => void newWorkspace()}>New Workspace</Button><Button onClick={() => void openWorkspace()}>Open Workspace...</Button></div>
      </div>
    );

  const list = rows(doc, collapsed);
  const save = (next: WorkspaceDoc) => void setWorkspace(next);
  const guard = (fn: () => WorkspaceDoc) => { try { save(fn()); } catch (e) { reportError((e as Error).message); } };
  const menu = (e: React.MouseEvent, r: WsRow | null) => {
    const items: MenuItem[] = [{ label: 'Insert Project...', onClick: async () => { const n = await promptDialog('Insert Project', 'Project name', 'Project'); if (n) save(addProject(doc, n)); } }];
    if (r) {
      items.push(
        { label: 'Insert Folder...', onClick: async () => { const n = await promptDialog('Insert Folder', 'Folder name', 'Folder'); if (n) guard(() => addFolder(doc, r.path, n)); } },
        { label: 'Add Files...', onClick: async () => { const f = await window.sq?.editor?.pickFiles({ title: 'Add Files', multi: true }); if (f?.length) guard(() => addFiles(doc, r.path, f)); } },
        { label: 'Add Open Sequence Files', onClick: () => guard(() => addFiles(doc, r.path, openFilesNow().map((x) => x.path).filter((p): p is string => !!p))), disabled: openFilesNow().some((x) => x.path) ? false : 'No saved sequence files are open.' },
        { separator: true },
      );
      if (r.kind === 'file' && r.filePath) items.push(
        { label: 'Open', onClick: () => void openFile(r.filePath!) },
        { label: 'Copy Full Path', onClick: () => void window.sq?.editor?.copyText(r.filePath!) },
        { label: 'Open Containing Folder', onClick: () => void window.sq?.editor?.reveal(r.filePath!) },
      );
      else items.push({ label: 'Rename...', onClick: async () => { const n = await promptDialog('Rename', 'Name', r.label); if (n) guard(() => renameAt(doc, r.path, n)); } });
      items.push(
        { label: 'Move Up', onClick: () => save(moveAt(doc, r.path, -1)), disabled: r.path[r.path.length - 1] === 0 ? 'Already first.' : false },
        { label: 'Move Down', onClick: () => save(moveAt(doc, r.path, 1)) },
        { label: 'Remove From Workspace', onClick: () => save(removeAt(doc, r.path)) },
        { separator: true },
        { label: 'Properties...', onClick: async () => { const n = await openWorkspaceItemProperties(doc, r.path); if (n) save(n); } },
      );
    }
    items.push({ separator: true }, { label: 'Save Workspace As...', onClick: () => void saveWorkspaceAs() }, { label: 'Close Workspace', onClick: () => void closeWorkspace() });
    openContextMenu(e, items);
  };

  return (
    <div className="sqe-pane" data-testid="workspace">
      <PaneTitle>{`Workspace${doc.path ? `: ${doc.path.split(/[\\/]/).pop()}` : ''}${dirty ? ' *' : ''}`}</PaneTitle>
      <div className="sqe-tree" role="tree" aria-label="Workspace" onContextMenu={(e) => { if (e.target === e.currentTarget) menu(e, null); }}>
        {list.map((r) => {
          const badge = r.kind === 'file' && r.filePath && provider ? provider(r.filePath) : null;
          const toggle = () => setCollapsed((c) => { const n = new Set(c); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; });
          return (
            <div key={r.key} role="treeitem" aria-selected={sel === r.key} className={cx('sqe-tree-row', sel === r.key && 'is-selected')} data-depth={r.depth}
              onClick={() => setSel(r.key)}
              onDoubleClick={() => (r.kind === 'file' && r.filePath ? void openFile(r.filePath) : toggle())}
              onContextMenu={(e) => { setSel(r.key); menu(e, r); }}>
              <span className={`sqe-depth-${Math.min(r.depth, 8)}`} />
              {r.kind !== 'file' ? <button type="button" className="sqe-twisty" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-label={collapsed.has(r.key) ? 'Expand' : 'Collapse'}>{collapsed.has(r.key) ? '+' : '−'}</button> : <span className="sqe-twisty-space" />}
              <span className="sqe-tree-label" title={r.filePath}>{r.label}</span>
              {badge ? <span className={cx('sqe-badge', badge.tone === 'ok' && 'is-ok', badge.tone === 'warn' && 'is-warn')} title={badge.title}>{badge.text}</span> : null}
            </div>
          );
        })}
        {list.length === 0 ? <p className="sqe-muted">Right-click to insert a project.</p> : null}
      </div>
    </div>
  );
}
