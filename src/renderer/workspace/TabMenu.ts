// Tab Context Menu for Sequence File windows (Task 45): Close, Close All But This, Copy Full Path, Open
// Containing Folder, New Horizontal/Vertical Tab Group, Move to Next/Previous Tab Group. The shell's tab
// component shows it with openTabContextMenu(e, docId). The dock is imported lazily: no import cycle.
import { openContextMenu, type MenuItem } from '../dialogs/ui';
import { reportError } from '../settings/edit';
import { useDocs } from '../store/docs';

type DockModule = typeof import('../shell/dock');
const dockModule = (): Promise<DockModule> => import('../shell/dock');

async function close(docId: string): Promise<boolean> {
  try { return await (await dockModule()).closeDocument(docId); } catch {
    const r = await window.sq.doc.close(docId);
    if (!r.ok && r.error) reportError(r.error);
    return r.ok;
  }
}

async function withPanel(docId: string, fn: (m: DockModule, panel: NonNullable<ReturnType<NonNullable<DockModule['dock']['api']>['getPanel']>>) => void): Promise<void> {
  const m = await dockModule();
  const panel = m.dock.api?.getPanel(m.docPanelId(docId));
  if (panel) fn(m, panel);
}

/** Groups that hold sequence file windows, in layout order. */
function docGroups(m: DockModule) {
  return (m.dock.api?.groups ?? []).filter((g) => g.panels.some((p) => p.id.startsWith(m.docPanelId(''))));
}

export function tabMenuItems(docId: string): MenuItem[] {
  const s = useDocs.getState();
  const path = s.infos[docId]?.path ?? null;
  const others = s.order.filter((id) => id !== docId);
  const noPath = path ? false : 'Save the file first.';
  return [
    { label: 'Close', onClick: () => void close(docId) },
    { label: 'Close All But This', disabled: others.length ? false : 'No other files are open.', onClick: async () => { for (const id of others) if (!(await close(id))) break; } },
    { separator: true },
    { label: 'Copy Full Path', disabled: noPath, onClick: () => path && void window.sq.editor.copyText(path) },
    { label: 'Open Containing Folder', disabled: noPath, onClick: () => path && void window.sq.editor.reveal(path) },
    { separator: true },
    { label: 'New Horizontal Tab Group', onClick: () => void withPanel(docId, (_m, p) => p.api.moveTo({ group: p.group, position: 'bottom' })) },
    { label: 'New Vertical Tab Group', onClick: () => void withPanel(docId, (_m, p) => p.api.moveTo({ group: p.group, position: 'right' })) },
    { label: 'Move to Next Tab Group', onClick: () => void withPanel(docId, (m, p) => { const g = docGroups(m); const i = g.indexOf(p.group); if (i >= 0 && i < g.length - 1) p.api.moveTo({ group: g[i + 1], position: 'center' }); }) },
    { label: 'Move to Previous Tab Group', onClick: () => void withPanel(docId, (m, p) => { const g = docGroups(m); const i = g.indexOf(p.group); if (i > 0) p.api.moveTo({ group: g[i - 1], position: 'center' }); }) },
  ];
}

export function openTabContextMenu(e: React.MouseEvent | MouseEvent, docId: string): void {
  openContextMenu(e, tabMenuItems(docId));
}
