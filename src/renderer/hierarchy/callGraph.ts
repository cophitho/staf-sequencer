// Sequence call graph across open files (Sequence Hierarchy window). Pure: nodes are sequences, edges are
// Sequence Call steps. Calls into files that are not open become external nodes; calls by expression,
// to missing sequences, and recursion are marked so the window can draw them differently.
import { STEP_GROUPS, type SequenceDoc, type StepDoc } from '../../shared/model/doc';
import { callTargetsFile, stepsOfGroup, type OpenFile } from '../../shared/find';

export interface GraphNode {
  id: string;
  label: string;
  file: string;
  docId: string | null;
  sequence: string;
  external?: boolean;
  missing?: boolean;
  dynamic?: boolean;
  depth: number;
  row: number;
}

export interface GraphEdge { from: string; to: string; stepId: string; stepName: string; mode: string; recursive?: boolean }
export interface CallGraph { nodes: GraphNode[]; edges: GraphEdge[]; rootId: string | null }

const fileLabel = (f: OpenFile) => f.path?.split(/[\\/]/).pop() ?? f.name;
export const nodeId = (file: string, seq: string) => `${file.toLowerCase()}::${seq}`;

function isCall(st: StepDoc): boolean {
  return st.module?.adapter === 'Sequence' || st.type === 'SequenceCall';
}

function stepsOf(seq: SequenceDoc): StepDoc[] {
  return STEP_GROUPS.flatMap((g) => stepsOfGroup(seq, g));
}

/** Builds the graph reachable from `root` (callees). `direction: 'callers'` lists who calls root instead. */
export function buildCallGraph(files: OpenFile[], root: { docId: string; sequence: string }, opts: { direction?: 'callees' | 'callers'; maxDepth?: number } = {}): CallGraph {
  const maxDepth = opts.maxDepth ?? 32;
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const rootFile = files.find((f) => f.docId === root.docId);
  if (!rootFile) return { nodes: [], edges: [], rootId: null };

  const addNode = (n: Omit<GraphNode, 'depth' | 'row'>, depth: number): GraphNode => {
    const existing = nodes.get(n.id);
    if (existing) return existing;
    const node = { ...n, depth, row: 0 };
    nodes.set(n.id, node);
    return node;
  };

  /** Every outgoing call of one sequence, resolved to a target node. */
  const callsOf = (file: OpenFile, seq: SequenceDoc) =>
    stepsOf(seq).filter(isCall).map((st) => {
      const m = st.module!;
      const mode = m.seqCall?.executionMode ?? 'sameThread';
      if (m.seqCall?.sequenceExpr !== undefined || m.seqCall?.fileExpr !== undefined) {
        const label = m.seqCall?.sequenceExpr || '<expression>';
        return { st, mode, target: { id: `dyn::${st.id}`, label, file: m.seqCall?.fileExpr || fileLabel(file), docId: null, sequence: label, dynamic: true } };
      }
      const tf = files.find((f) => callTargetsFile(st, file, f));
      const seqName = m.entry ?? '';
      if (tf) {
        const exists = tf.doc.sequences.some((s) => s.name === seqName);
        return { st, mode, target: { id: nodeId(fileLabel(tf), seqName), label: seqName || '<none>', file: fileLabel(tf), docId: tf.docId, sequence: seqName, missing: !exists } };
      }
      const fname = (m.path ?? '').split(/[\\/]/).pop() || '<file>';
      return { st, mode, target: { id: nodeId(fname, seqName), label: seqName || '<none>', file: fname, docId: null, sequence: seqName, external: true } };
    });

  const rootId = nodeId(fileLabel(rootFile), root.sequence);
  addNode({ id: rootId, label: root.sequence, file: fileLabel(rootFile), docId: rootFile.docId, sequence: root.sequence }, 0);

  if (opts.direction === 'callers') {
    // Reverse search: every sequence in every open file whose calls reach the current frontier.
    let frontier = new Set([rootId]);
    for (let depth = 1; depth <= maxDepth && frontier.size; depth++) {
      const next = new Set<string>();
      for (const f of files)
        for (const s of f.doc.sequences)
          for (const c of callsOf(f, s)) {
            if (!frontier.has(c.target.id)) continue;
            const id = nodeId(fileLabel(f), s.name);
            const seen = nodes.has(id);
            addNode({ id, label: s.name, file: fileLabel(f), docId: f.docId, sequence: s.name }, depth);
            edges.push({ from: id, to: c.target.id, stepId: c.st.id, stepName: c.st.name, mode: c.mode, recursive: seen });
            if (!seen) next.add(id);
          }
      frontier = next;
    }
  } else {
    const queue: { id: string; file: OpenFile; seq: SequenceDoc; depth: number; path: Set<string> }[] = [];
    const rs = rootFile.doc.sequences.find((s) => s.name === root.sequence);
    if (rs) queue.push({ id: rootId, file: rootFile, seq: rs, depth: 0, path: new Set([rootId]) });
    const expanded = new Set<string>();
    while (queue.length) {
      const q = queue.shift()!;
      if (expanded.has(q.id) || q.depth >= maxDepth) continue;
      expanded.add(q.id);
      for (const c of callsOf(q.file, q.seq)) {
        const recursive = q.path.has(c.target.id);
        addNode(c.target, q.depth + 1);
        edges.push({ from: q.id, to: c.target.id, stepId: c.st.id, stepName: c.st.name, mode: c.mode, recursive });
        if (recursive || !c.target.docId || c.target.missing) continue;
        const tf = files.find((f) => f.docId === c.target.docId)!;
        const ts = tf.doc.sequences.find((s) => s.name === c.target.sequence);
        if (ts) queue.push({ id: c.target.id, file: tf, seq: ts, depth: q.depth + 1, path: new Set([...q.path, c.target.id]) });
      }
    }
  }

  const list = [...nodes.values()];
  const perDepth = new Map<number, number>();
  for (const n of list) { n.row = perDepth.get(n.depth) ?? 0; perDepth.set(n.depth, n.row + 1); }
  return { nodes: list, edges, rootId };
}
