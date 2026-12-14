// Run-mode panes (Task 48): Threads, Call Stack, Watch View, Output, and the Analysis Results slot.
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { setWatches, useDebug, type Watch } from './commands';
import { rootOf, seqKeyOf } from './model';
import { useRun } from './store';
import './run.css';

function useActiveExecs() {
  // useShallow: the selector builds a new array; its items are the store's own objects.
  return useRun(useShallow((s) => (s.active ? s.order.filter((id) => rootOf(s, id) === s.active).map((id) => s.execs[id]) : [])));
}

export function ThreadsPane() {
  const execs = useActiveExecs();
  const rows = execs.flatMap((e) => Object.values(e.threads).map((t) => ({ e, t })));
  if (!rows.length) return <div className="sqx-empty">No threads.</div>;
  return (
    <div className="sqx-body" data-testid="run-threads">
      <table className="sqx-list">
        <thead><tr><th>Thread</th><th>Execution</th><th>Sequence</th><th>State</th></tr></thead>
        <tbody>{rows.map(({ e, t }) => (
          <tr key={`${e.id}:${t.id}`}><td>{t.id}</td><td>{e.socket !== undefined ? `Test Socket ${e.socket}` : e.name}</td><td>{t.sequence}</td>
            <td>{e.state === 'Completed' ? 'Done' : t.paused ? 'Paused' : 'Running'}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function CallStackPane() {
  const execs = useActiveExecs();
  const view = useRun((s) => s.view);
  const e = execs.find((x) => x.state === 'Paused') ?? execs.find((x) => x.state === 'Running') ?? execs[0];
  if (!e) return <div className="sqx-empty">No call stack.</div>;
  // Frames from the engine when it sends them; otherwise the sequences seen, innermost last.
  const frames = e.callStack.length ? e.callStack : e.current ? [{ file: e.current.seqKey.split('::')[0], sequence: e.current.seqKey.split('::')[1], stepId: e.current.stepId }] : [];
  const sel = view[e.id] ?? e.current?.seqKey;
  return (
    <div className="sqx-body" data-testid="run-callstack">
      <table className="sqx-list">
        <thead><tr><th>Sequence</th><th>File</th></tr></thead>
        <tbody>{[...frames].reverse().map((f, i) => {
          const key = seqKeyOf(f.file, f.sequence);
          return (
            <tr key={`${key}:${i}`} className={key === sel ? 'is-selected' : ''} onClick={() => useRun.setState((s) => ({ view: { ...s.view, [e.id]: key } }))}>
              <td>{f.sequence}</td><td>{f.file.replace(/^.*[\\/]/, '')}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

export function WatchPane() {
  const watches = useDebug((s) => s.watches);
  const execs = useActiveExecs();
  const values = Object.assign({}, ...execs.map((e) => e.watch)) as Record<string, { value: unknown; error?: string }>;
  const [expr, setExpr] = useState('');
  const add = () => { if (expr.trim()) { void setWatches([...watches, { id: `w${Date.now().toString(36)}`, expr: expr.trim() }]); setExpr(''); } };
  return (
    <div className="sqx-body" data-testid="run-watch">
      <table className="sqx-list">
        <thead><tr><th>Watch Expression</th><th>Value</th><th /></tr></thead>
        <tbody>
          {watches.map((w: Watch) => {
            const v = values[w.id];
            return (
              <tr key={w.id}><td>{w.expr}</td><td>{v ? (v.error ? v.error : JSON.stringify(v.value)) : ''}</td>
                <td><button type="button" className="sq-pane-btn" aria-label="Remove watch" onClick={() => void setWatches(watches.filter((x) => x.id !== w.id))}>×</button></td></tr>
            );
          })}
          <tr><td colSpan={3}><div className="sqx-row">
            <input className="sq-input" placeholder="Add an expression" value={expr} onChange={(e) => setExpr(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
            <button type="button" className="sq-btn" onClick={add}>Add</button>
          </div></td></tr>
        </tbody>
      </table>
    </div>
  );
}

export function OutputPane() {
  const out = useRun((s) => s.output);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [out.length]);
  return (
    <div className="sqx-body" data-testid="run-output">
      <div className="sqx-out">
        {out.length ? out.map((l) => <div key={l.n} className={`is-${l.severity}`}>{l.message}</div>) : <div className="sqx-empty">No output.</div>}
        <div ref={end} />
      </div>
    </div>
  );
}

/** The sequence analyzer (tools lane) fills this slot with registerAnalysisResults(Component). */
const useSlot = create<{ comp: ComponentType | null }>(() => ({ comp: null }));
export function registerAnalysisResults(comp: ComponentType): void { useSlot.setState({ comp }); }
export function AnalysisResultsPane() {
  const Comp = useSlot((s) => s.comp);
  return Comp ? <Comp /> : <div className="sqx-empty">No analysis results. Use Debug, Analyze File.</div>;
}
