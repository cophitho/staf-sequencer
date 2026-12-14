// Pure workspace edits (Workspace pane): projects, folders and files as a tree addressed by index paths.
// Every function returns a new WorkspaceDoc; the pane saves it through window.sq.editor.workspace.set.
import type { WorkspaceDoc, WorkspaceItem } from '../../shared/model/doc';

/** [projectIndex, ...itemIndexes]. A project path has length 1. */
export type WsPath = number[];

export interface WsRow { key: string; path: WsPath; depth: number; label: string; kind: 'project' | 'folder' | 'file'; filePath?: string }

export const emptyWorkspace = (): WorkspaceDoc => ({ path: null, projects: [] });
const base = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function rows(ws: WorkspaceDoc, collapsed: Set<string> = new Set()): WsRow[] {
  const out: WsRow[] = [];
  const walk = (items: WorkspaceItem[], path: WsPath, depth: number) => {
    items.forEach((it, i) => {
      const p = [...path, i];
      const key = p.join('.');
      if (it.kind === 'file') out.push({ key, path: p, depth, label: base(it.path), kind: 'file', filePath: it.path });
      else {
        out.push({ key, path: p, depth, label: it.name, kind: 'folder' });
        if (!collapsed.has(key)) walk(it.items, p, depth + 1);
      }
    });
  };
  ws.projects.forEach((pr, i) => {
    out.push({ key: String(i), path: [i], depth: 0, label: pr.name, kind: 'project', filePath: pr.path || undefined });
    if (!collapsed.has(String(i))) walk(pr.items, [i], 1);
  });
  return out;
}

function clone(ws: WorkspaceDoc): WorkspaceDoc {
  return structuredClone(ws);
}

/** The item list a path points into (a project's items or a folder's items). */
function listAt(ws: WorkspaceDoc, path: WsPath): WorkspaceItem[] {
  let list = ws.projects[path[0]]?.items;
  if (!list) throw new Error('No such project.');
  for (const i of path.slice(1)) {
    const it = list[i];
    if (!it || it.kind !== 'folder') throw new Error('Files can only be added to projects and folders.');
    list = it.items;
  }
  return list;
}

/** The container to add into: the row itself when it is a project or folder, else its parent. */
export function containerOf(ws: WorkspaceDoc, path: WsPath): WsPath {
  if (path.length === 1) return path;
  const parent = listAt(ws, path.slice(0, -1));
  return parent[path[path.length - 1]]?.kind === 'folder' ? path : path.slice(0, -1);
}

export function addProject(ws: WorkspaceDoc, name: string, path = ''): WorkspaceDoc {
  const next = clone(ws);
  next.projects.push({ name, path, items: [] });
  return next;
}

export function addFolder(ws: WorkspaceDoc, at: WsPath, name: string): WorkspaceDoc {
  const next = clone(ws);
  listAt(next, containerOf(next, at)).push({ kind: 'folder', name, items: [] });
  return next;
}

/** Adds files, skipping ones already in that project (TestStand lists a file once per project). */
export function addFiles(ws: WorkspaceDoc, at: WsPath, files: string[]): WorkspaceDoc {
  const next = clone(ws);
  const have = new Set(allFiles({ ...next, projects: [next.projects[at[0]]] }).map((f) => f.toLowerCase()));
  const list = listAt(next, containerOf(next, at));
  for (const f of files) if (!have.has(f.toLowerCase())) { list.push({ kind: 'file', path: f }); have.add(f.toLowerCase()); }
  return next;
}

export function removeAt(ws: WorkspaceDoc, path: WsPath): WorkspaceDoc {
  const next = clone(ws);
  if (path.length === 1) next.projects.splice(path[0], 1);
  else listAt(next, path.slice(0, -1)).splice(path[path.length - 1], 1);
  return next;
}

export function renameAt(ws: WorkspaceDoc, path: WsPath, name: string): WorkspaceDoc {
  const next = clone(ws);
  if (path.length === 1) next.projects[path[0]].name = name;
  else {
    const it = listAt(next, path.slice(0, -1))[path[path.length - 1]];
    if (it.kind !== 'folder') throw new Error('Only projects and folders can be renamed here.');
    it.name = name;
  }
  return next;
}

/** Moves an item up or down within its list. */
export function moveAt(ws: WorkspaceDoc, path: WsPath, delta: -1 | 1): WorkspaceDoc {
  const next = clone(ws);
  const list: unknown[] = path.length === 1 ? next.projects : listAt(next, path.slice(0, -1));
  const i = path[path.length - 1], j = i + delta;
  if (j < 0 || j >= list.length) return ws;
  [list[i], list[j]] = [list[j], list[i]];
  return next;
}

export function allFiles(ws: WorkspaceDoc): string[] {
  const out: string[] = [];
  const walk = (items: WorkspaceItem[]) => items.forEach((it) => (it.kind === 'file' ? out.push(it.path) : walk(it.items)));
  ws.projects.forEach((p) => walk(p.items));
  return out;
}
