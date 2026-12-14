// Sequence Hierarchy window (Task 45): the call graph of the current sequence across open files. Click a
// sequence to go to it; click a call (edge) to select the Sequence Call step that makes it.
import { useMemo, useState } from 'react';
import { Empty, PaneTitle, Select } from '../dialogs/ui';
import { useCur, useOpenFiles } from '../settings/scope';
import { useDocs } from '../store/docs';
import { buildCallGraph, type GraphNode } from './callGraph';

const W = 190, H = 42, DX = 250, DY = 62, PAD = 20;

/** Makes a sequence current, through the shell's selectDoc when it is loaded (keeps its tab in sync). */
export async function goToSequence(docId: string, sequence: string, stepIds: string[] = []): Promise<void> {
  useDocs.getState().select({ docId, sequence, stepIds });
  try {
    const shell = await import('../shell/dock');
    if (useDocs.getState().selection.docId !== docId) shell.selectDoc(docId);
    useDocs.getState().select({ docId, sequence, stepIds });
  } catch { /* the shell is optional (previews, tests) */ }
}

export function HierarchyWindow() {
  const { docId, seq } = useCur();
  const files = useOpenFiles();
  const [direction, setDirection] = useState<'callees' | 'callers'>('callees');
  const [rootSeq, setRootSeq] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const doc = files.find((f) => f.docId === docId)?.doc;
  const root = rootSeq && doc?.sequences.some((s) => s.name === rootSeq) ? rootSeq : seq?.name ?? null;
  const graph = useMemo(() => (docId && root ? buildCallGraph(files, { docId, sequence: root }, { direction }) : null), [files, docId, root, direction]);

  if (!doc || !graph || !root) return <div className="sqe-pane" data-testid="hierarchy"><PaneTitle>Sequence Hierarchy</PaneTitle><Empty>Open a sequence file to see its call hierarchy.</Empty></div>;

  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const pos = (n: GraphNode) => (direction === 'callees'
    ? { x: PAD + n.depth * DX, y: PAD + n.row * DY }
    : { x: PAD + (Math.max(...graph.nodes.map((m) => m.depth)) - n.depth) * DX, y: PAD + n.row * DY });
  const width = PAD * 2 + (Math.max(0, ...graph.nodes.map((n) => n.depth)) + 1) * DX;
  const height = PAD * 2 + Math.max(1, ...graph.nodes.map((n) => n.row + 1)) * DY;

  const open = (n: GraphNode) => {
    setNote(null);
    if (n.docId && !n.missing && !n.dynamic) void goToSequence(n.docId, n.sequence);
    else if (n.dynamic) setNote('This call is made by expression. Its target is known only at run time.');
    else if (n.missing) setNote(`${n.file} has no sequence named ${n.sequence}.`);
    else setNote(`${n.file} is not open. Open it to follow this call.`);
  };

  return (
    <div className="sqe-pane" data-testid="hierarchy">
      <PaneTitle>Sequence Hierarchy</PaneTitle>
      <div className="sqe-pane-toolbar">
        <Select value={root} options={doc.sequences.map((s) => ({ value: s.name, label: s.name }))} onChange={setRootSeq} ariaLabel="Root sequence" />
        <Select<'callees' | 'callers'> value={direction} onChange={setDirection} options={[{ value: 'callees', label: 'Show calls from this sequence' }, { value: 'callers', label: 'Show callers of this sequence' }]} ariaLabel="Direction" />
      </div>
      {note ? <div className="sqe-banner" role="status">{note}</div> : null}
      <div className="sqe-graph">
        <svg width={width} height={height} role="img" aria-label={`Call hierarchy of ${root}`}>
          {graph.edges.map((e, i) => {
            const a = byId.get(direction === 'callees' ? e.from : e.to)!;
            const b = byId.get(direction === 'callees' ? e.to : e.from)!;
            const pa = pos(a), pb = pos(b);
            const x1 = pa.x + W, y1 = pa.y + H / 2, x2 = pb.x, y2 = pb.y + H / 2;
            const d = e.recursive && x2 <= x1 ? `M${x1},${y1} C${x1 + 60},${y1 - 50} ${x2 - 60},${y2 - 50} ${x2},${y2}` : `M${x1},${y1} C${x1 + 50},${y1} ${x2 - 50},${y2} ${x2},${y2}`;
            const caller = byId.get(e.from)!;
            return (
              <g key={i} className="sqe-graph-edge-g" onClick={() => caller.docId && void goToSequence(caller.docId, caller.sequence, [e.stepId])}>
                <title>{`${e.stepName}${e.mode !== 'sameThread' ? ` (${e.mode})` : ''}${e.recursive ? ' (recursive)' : ''}`}</title>
                <path d={d} className={['sqe-graph-edge', e.mode === 'newThread' || e.mode === 'newExecution' ? 'is-new-thread' : '', e.recursive ? 'is-recursive' : ''].join(' ')} markerEnd="url(#sqe-arrow)" />
              </g>
            );
          })}
          <defs><marker id="sqe-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="sqe-graph-arrow" /></marker></defs>
          {graph.nodes.map((n) => {
            const p = pos(n);
            const cls = ['sqe-graph-node', n.id === graph.rootId && 'is-root', n.external && 'is-external', (n.missing || n.dynamic) && 'is-missing', hover === n.id && 'is-selected'].filter(Boolean).join(' ');
            return (
              <g key={n.id} className={cls} transform={`translate(${p.x},${p.y})`} onClick={() => open(n)} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} role="button" aria-label={`${n.label} in ${n.file}`}>
                <rect width={W} height={H} rx={3} />
                <text x={8} y={17}>{n.label.length > 26 ? `${n.label.slice(0, 25)}...` : n.label}</text>
                <text x={8} y={33} className="sqe-graph-file">{n.file.length > 30 ? `${n.file.slice(0, 29)}...` : n.file}</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="sqe-legend">
        <span>Solid: same thread</span><span>Dashed: new thread or execution</span><span>Dashed box: file not open</span><span>Orange: missing, by expression, or recursive</span>
      </div>
    </div>
  );
}
