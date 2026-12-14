// Workspace Object Properties, Workspace Folder Properties and the Workspace Browser (Task 45).
import { useState } from 'react';
import type { WorkspaceDoc } from '../../shared/model/doc';
import { DialogFrame, openDialog } from '../dialogs/host';
import { cx, Field } from '../dialogs/ui';
import { rows, type WsPath, type WsRow } from './wsOps';

/** Item at a path, with a setter that returns a new workspace. */
function itemAt(ws: WorkspaceDoc, path: WsPath) {
  if (path.length === 1) return { kind: 'project' as const, name: ws.projects[path[0]].name, file: ws.projects[path[0]].path };
  let list = ws.projects[path[0]].items;
  for (const i of path.slice(1, -1)) { const it = list[i]; if (it.kind !== 'folder') break; list = it.items; }
  const it = list[path[path.length - 1]];
  return it.kind === 'file' ? { kind: 'file' as const, name: '', file: it.path } : { kind: 'folder' as const, name: it.name, file: '' };
}

export function withItem(ws: WorkspaceDoc, path: WsPath, name: string, file: string): WorkspaceDoc {
  const next = structuredClone(ws);
  if (path.length === 1) { next.projects[path[0]].name = name; next.projects[path[0]].path = file; return next; }
  let list = next.projects[path[0]].items;
  for (const i of path.slice(1, -1)) { const it = list[i]; if (it.kind === 'folder') list = it.items; }
  const it = list[path[path.length - 1]];
  if (it.kind === 'file') it.path = file; else it.name = name;
  return next;
}

function PropsBody(props: { ws: WorkspaceDoc; path: WsPath; close(ws?: WorkspaceDoc): void }) {
  const it = itemAt(props.ws, props.path);
  const [name, setName] = useState(it.name);
  const [file, setFile] = useState(it.file ?? '');
  const title = it.kind === 'folder' ? 'Workspace Folder Properties' : 'Workspace Object Properties';
  const err = it.kind !== 'file' && !name.trim() ? 'Enter a name.' : it.kind === 'file' && !file.trim() ? 'Enter a path.' : false;
  return (
    <DialogFrame title={title} onOk={() => props.close(withItem(props.ws, props.path, name.trim(), file.trim()))} okDisabled={err} onCancel={() => props.close()} testId="ws-props">
      <Field label="Kind"><span className="sqe-muted">{it.kind === 'project' ? 'Project' : it.kind === 'folder' ? 'Folder' : 'File'}</span></Field>
      {it.kind !== 'file' ? <Field label="Name"><input className="sqe-input" autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" /></Field> : null}
      {it.kind !== 'folder' ? (
        <Field label={it.kind === 'project' ? 'Project File' : 'Path'} hint="Paths relative to the workspace file move with it.">
          <input className="sqe-input" value={file} onChange={(e) => setFile(e.target.value)} aria-label="Path" />
        </Field>
      ) : null}
    </DialogFrame>
  );
}

export function openWorkspaceItemProperties(ws: WorkspaceDoc, path: WsPath): Promise<WorkspaceDoc | undefined> {
  return openDialog<WorkspaceDoc>((api) => <PropsBody ws={ws} path={path} close={api.close} />);
}

function BrowserBody(props: { ws: WorkspaceDoc; title: string; close(path?: string): void }) {
  const [sel, setSel] = useState<WsRow | null>(null);
  return (
    <DialogFrame title={props.title} onOk={() => props.close(sel?.filePath)} okDisabled={sel?.kind === 'file' ? false : 'Select a file.'} onCancel={() => props.close()} testId="ws-browser">
      <div className="sqe-tree sqe-browser" role="tree">
        {rows(props.ws).map((r) => (
          <div key={r.key} role="treeitem" aria-selected={sel?.key === r.key} className={cx('sqe-tree-row', sel?.key === r.key && 'is-selected', r.kind !== 'file' && 'is-group')}
            onClick={() => setSel(r)} onDoubleClick={() => r.kind === 'file' && props.close(r.filePath)}>
            <span className={`sqe-depth-${Math.min(r.depth, 8)}`} /><span className="sqe-tree-label" title={r.filePath}>{r.label}</span>
          </div>
        ))}
      </div>
    </DialogFrame>
  );
}

/** Workspace Browser: pick a file listed in the workspace. */
export function browseWorkspace(ws: WorkspaceDoc, title = 'Workspace Browser'): Promise<string | undefined> {
  return openDialog<string>((api) => <BrowserBody ws={ws} title={title} close={api.close} />);
}
