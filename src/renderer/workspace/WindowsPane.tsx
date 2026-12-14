// Windows pane (Task 45): open sequence files and executions, grouped. Click to bring one to the front.
// Executions come from the run lane through registerExecutionsSource; files from the document mirror.
import { create } from 'zustand';
import { cx, Empty, openContextMenu, PaneTitle } from '../dialogs/ui';
import { useCur, useOpenFiles } from '../settings/scope';
import { useDocs } from '../store/docs';
import { tabMenuItems } from './TabMenu';

export interface ExecutionEntry { id: string; label: string; state: 'running' | 'paused' | 'done' | 'failed'; detail?: string }
interface ExecSource { list: ExecutionEntry[]; activate(id: string): void; close?(id: string): void }

const useExecs = create<{ source: ExecSource | null }>(() => ({ source: null }));

/** The run lane calls this whenever the execution list changes; pass null to clear. */
export function registerExecutionsSource(source: ExecSource | null): void {
  useExecs.setState({ source });
}

async function front(docId: string): Promise<void> {
  try { (await import('../shell/dock')).selectDoc(docId); } catch { useDocs.getState().select({ docId, stepIds: [] }); }
}

export function WindowsPane() {
  const files = useOpenFiles();
  const infos = useDocs((s) => s.infos);
  const { docId } = useCur();
  const execs = useExecs((s) => s.source);
  return (
    <div className="sqe-pane" data-testid="windows">
      <PaneTitle>Windows</PaneTitle>
      <div className="sqe-tree" role="tree" aria-label="Windows">
        <div className="sqe-tree-row is-group"><span className="sqe-tree-label">Sequence Files</span><span className="sqe-badge">{files.length}</span></div>
        {files.map((f) => {
          const info = infos[f.docId];
          return (
            <div key={f.docId} role="treeitem" aria-selected={f.docId === docId} className={cx('sqe-tree-row', f.docId === docId && 'is-selected')}
              title={f.path ?? 'Not saved yet'} onClick={() => void front(f.docId)} onContextMenu={(e) => openContextMenu(e, tabMenuItems(f.docId))}>
              <span className="sqe-depth-1" />
              <span className={cx('sqe-dot', info?.locked && 'is-running', !info?.locked && info?.dirty && 'is-dirty')} />
              <span className="sqe-tree-label">{f.name}{info?.dirty ? ' *' : ''}</span>
              {info?.locked ? <span className="sqe-badge">running</span> : null}
            </div>
          );
        })}
        {files.length === 0 ? <div className="sqe-tree-row"><span className="sqe-depth-1" /><span className="sqe-muted">No files are open.</span></div> : null}
        <div className="sqe-tree-row is-group"><span className="sqe-tree-label">Executions</span><span className="sqe-badge">{execs?.list.length ?? 0}</span></div>
        {(execs?.list ?? []).map((x) => (
          <div key={x.id} role="treeitem" className="sqe-tree-row" title={x.detail} onClick={() => execs?.activate(x.id)}
            onContextMenu={(e) => openContextMenu(e, [{ label: 'Show', onClick: () => execs?.activate(x.id) }, ...(execs?.close ? [{ label: 'Close', onClick: () => execs.close!(x.id), disabled: x.state === 'running' || x.state === 'paused' ? 'Stop the execution first.' : false } as const] : [])])}>
            <span className="sqe-depth-1" />
            <span className={cx('sqe-dot', (x.state === 'running' || x.state === 'paused') && 'is-running', x.state === 'failed' && 'is-failed')} />
            <span className="sqe-tree-label">{x.label}</span>
            <span className="sqe-badge">{x.state}</span>
          </div>
        ))}
        {!execs || execs.list.length === 0 ? <div className="sqe-tree-row"><span className="sqe-depth-1" /><span className="sqe-muted">No executions.</span></div> : null}
      </div>
      {files.length === 0 && !execs?.list.length ? <Empty>Open a file or start an execution.</Empty> : null}
    </div>
  );
}
