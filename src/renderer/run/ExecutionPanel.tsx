// The Execution window (Task 48): execution toolbar, one tile per test socket (parallel and batch models),
// each with Steps / Report sub-tabs. The Steps grid shows the sequence that is running, STATUS cells in the
// A6 colours, and the current-step arrow. Statuses come only from step results the engine sent.
import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { SequenceDoc, StepDoc } from '../../shared/model/doc';
import { ReportView } from '../report/ReportView';
import { Icon, type IconName } from '../shell/icons';
import { dock } from '../shell/dock';
import { notify, useShell } from '../shell/store';
import { useDocs } from '../store/docs';
import { cellKey, reportUuts, seqKeyOf, tilesOf, type ExecView } from './model';
import { lastStartFor, restart, runSelected } from './commands';
import { control, useRun } from './store';
import './run.css';

const statusClass = (s: string) => `sqx-cell is-${s.toLowerCase()}`;

interface Row { stepId: string; name: string; desc: string; group?: string; isGroup?: boolean }

function rowsFromDoc(seq: SequenceDoc): Row[] {
  const out: Row[] = [];
  const add = (g: string, steps: StepDoc[]) => {
    out.push({ stepId: `group:${g}`, name: g, desc: '', isGroup: true });
    for (const s of steps) out.push({ stepId: s.id, name: s.name, desc: describe(s), group: g });
    out.push({ stepId: `end:${g}`, name: '<End Group>', desc: '', isGroup: true });
  };
  add('Setup', seq.setup);
  add('Main', seq.main);
  add('Cleanup', seq.cleanup);
  return out;
}

function describe(s: StepDoc): string {
  const m = s.module;
  if (!m || s.adapter === 'None') return s.type;
  return [s.type, m.path, m.entry].filter(Boolean).join(', ');
}

function useRows(e: ExecView, seqKey: string | undefined): { rows: Row[]; sequence: string; file: string } {
  const docs = useDocs((s) => s.docs);
  const infos = useDocs((s) => s.infos);
  return useMemo(() => {
    if (!seqKey) return { rows: [], sequence: '', file: '' };
    const [file, sequence] = seqKey.split('::');
    // An untitled file has no path; the engine then names it '' (or null, which the key spells 'null').
    const want = file === 'null' || file === 'undefined' ? '' : file;
    const docId = Object.keys(infos).find((id) => (infos[id]?.path ?? '') === want);
    const seq = docId ? docs[docId]?.sequences.find((q) => q.name === sequence) : undefined;
    if (seq) return { rows: rowsFromDoc(seq), sequence, file };
    const rows = (e.seqRows[seqKey] ?? []).map((id) => ({ stepId: id, name: e.steps[id]?.name ?? id, desc: e.steps[id]?.type ?? '' }));
    return { rows, sequence, file };
  }, [docs, infos, e.seqRows, e.steps, seqKey]);
}

function StepsGrid({ e, selected, onSelect }: { e: ExecView; selected: string[]; onSelect(ids: string[]): void }) {
  const viewKey = useRun((s) => s.view[e.id]) ?? e.current?.seqKey ?? Object.keys(e.seqRows).at(-1);
  const { rows, sequence, file } = useRows(e, viewKey);
  if (!viewKey) return <div className="sqx-empty">Waiting for the first step.</div>;
  return (
    <>
      <div className="sqx-seqname" data-testid="run-seqname">{sequence}<span className="sqx-sn"> ({file.replace(/^.*[\\/]/, '') || 'Untitled'})</span></div>
      <table className="sqx-grid" data-testid="run-grid">
        <thead><tr><th className="sqx-arrow" aria-label="Current step" /><th>Step</th><th className="sqx-col-desc">Description</th><th className="sqx-col-status" data-parity="statusColumn">Status</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            if (r.isGroup) return <tr key={r.stepId} className="is-group"><td /><td colSpan={3}>{r.name}</td></tr>;
            const cell = e.cells[cellKey(viewKey, r.stepId)];
            const isCur = e.current?.seqKey === viewKey && e.current.stepId === r.stepId && e.state !== 'Completed';
            const cls = [isCur ? 'is-current' : '', selected.includes(r.stepId) ? 'is-selected' : ''].filter(Boolean).join(' ');
            return (
              <tr key={r.stepId} className={cls} data-step-id={r.stepId} data-current={isCur ? 'true' : undefined} data-parity="gridRow"
                onClick={(ev) => onSelect(ev.metaKey || ev.ctrlKey ? (selected.includes(r.stepId) ? selected.filter((x) => x !== r.stepId) : [...selected, r.stepId]) : [r.stepId])}>
                <td className="sqx-arrow">{isCur ? <span className="sqx-arrow-icon" data-parity="currentStepArrow"><Icon name="currentStep" size={14} title="Current step" /></span> : null}</td>
                <td>{r.name}</td>
                <td>{r.desc}</td>
                <td data-testid="run-status" className="sqx-status">
                  {cell ? <span className={statusClass(cell.status)} data-status={cell.status}>{cell.status}{cell.result.simulated ? <span className="sqx-sim">Simulated</span> : null}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function Tile({ e, root }: { e: ExecView; root: string }) {
  const tab = useRun((s) => s.tab[e.id]) ?? 'steps';
  const [selected, setSelected] = useState<string[]>([]);
  const execs = useRun((s) => s.execs);
  const order = useRun((s) => s.order);
  const uuts = useMemo(() => (e.id === root ? reportUuts({ ...useRun.getState(), execs, order }, root) : e.uuts), [execs, order, e, root]);
  const setTab = (t: 'steps' | 'report') => useRun.setState((s) => ({ tab: { ...s.tab, [e.id]: t } }));
  const last = e.uuts.at(-1);
  const varsDocked = useShell((s) => !s.closed[s.mode].includes('editor.variables') && !s.hidden[s.mode].some((h) => h.id === 'editor.variables'));
  return (
    <div className="sqx-tile" data-testid="run-tile" data-execution-id={e.id} data-selected-steps={selected.join(',')}>
     <div className="sqx-tile-main" data-parity="executionTile">
      <div className="sqx-tile-head">
        <span>{e.socket !== undefined ? `Test Socket ${e.socket}` : e.name}</span>
        {e.serialNumber ? <span className="sqx-sn">UUT {e.serialNumber}</span> : null}
        {last ? <span className={statusClass(last.status)}>{last.status}</span> : null}
      </div>
      <div className="sqx-body">
        {tab === 'steps' ? <StepsGrid e={e} selected={selected} onSelect={setSelected} /> : <ReportView uuts={uuts} reports={e.reports} executionDone={e.state === 'Completed'} />}
      </div>
      {/* Steps / Report sit under the grid, as in the Sequence Editor's execution window. */}
      <div className="sqx-tabs" role="tablist" data-parity="subTabs">
        <button type="button" role="tab" className={`sqx-tab${tab === 'steps' ? ' is-active' : ''}`} aria-selected={tab === 'steps'} onClick={() => setTab('steps')} data-testid="run-tab-steps">Steps</button>
        <button type="button" role="tab" className={`sqx-tab${tab === 'report' ? ' is-active' : ''}`} aria-selected={tab === 'report'} onClick={() => setTab('report')} data-testid="run-tab-report">Report</button>
      </div>
     </div>
      {varsDocked ? null : (
        // With the Variables pane closed or hidden, each execution offers it at its edge, as the Sequence
        // Editor's execution windows do (e2e/parity frame 07).
        <div className="sqx-tile-side">
          <button type="button" className="sq-sidetab" title="Variables" data-testid="run-tile-variables" onClick={() => dock.openPanel('editor.variables')}>
            <Icon name="paneVariables" size={14} /><span>Variables</span>
          </button>
        </div>
      )}
    </div>
  );
}

function Tool({ icon, label, onClick, disabled, testId }: { icon: IconName; label: string; onClick(): void; disabled?: boolean; testId: string }) {
  return (
    <button type="button" className="sq-tool" title={label} aria-label={label} aria-disabled={disabled ? 'true' : undefined} data-testid={testId}
      onClick={() => { if (!disabled) onClick(); }}>
      <Icon name={icon} />
    </button>
  );
}

export function ExecutionPanel() {
  const active = useRun((s) => s.active);
  const tiles = useRun(useShallow((s) => (s.active ? tilesOf(s, s.active) : [])));
  const root = tiles[0];
  if (!root) return <div className="sqx"><div className="sqx-empty" data-testid="run-none">No execution. Run a sequence to see it here.</div></div>;
  const socketTiles = tiles.length > 1 ? tiles.slice(1) : tiles;
  const paused = tiles.find((t) => t.state === 'Paused');
  const running = root.state !== 'Completed';
  const target = paused ?? root;
  const pausedThread = paused ? Object.values(paused.threads).find((t) => t.paused)?.id : undefined;
  const act = (a: Parameters<typeof control>[0]) => () => void control(a, target.id, pausedThread).then((e) => { if (e) notify(e); });
  const selectedTile = () => document.querySelector<HTMLElement>(`[data-execution-id="${target.id}"]`)?.dataset.selectedSteps?.split(',').filter(Boolean) ?? [];
  const n = socketTiles.length;
  return (
    <div className="sqx" data-testid="run-execution" data-execution-id={active ?? ''}>
      <div className="sqx-bar">
        <Tool icon="run" label="Run (restart this execution)" testId="run-restart" disabled={running || !lastStartFor(root.id)} onClick={() => void restart(root.id)} />
        <Tool icon="pause" label="Break" testId="run-break" disabled={!running || !!paused} onClick={act('break')} />
        <Tool icon="runDrop" label="Resume" testId="run-resume" disabled={!paused} onClick={act('resume')} />
        <Tool icon="stop" label="Terminate" testId="run-terminate" disabled={!running} onClick={act('terminate')} />
        <Tool icon="close" label="Abort (no cleanup)" testId="run-abort" disabled={!running} onClick={act('abort')} />
        <span className="sq-toolbar-sep" />
        <Tool icon="stepOver" label="Step Over" testId="run-step-over" disabled={!paused} onClick={act('stepOver')} />
        <Tool icon="stepInto" label="Step Into" testId="run-step-into" disabled={!paused} onClick={act('stepInto')} />
        <Tool icon="stepOut" label="Step Out" testId="run-step-out" disabled={!paused} onClick={act('stepOut')} />
        <span className="sq-toolbar-sep" />
        <Tool icon="stepList" label="Run Selected Steps" testId="run-selected" disabled={running} onClick={() => void runSelected(root.id, selectedTile(), 0)} />
        <Tool icon="stepLoop" label="Loop On Selected Steps" testId="run-loop-selected" disabled={running} onClick={() => void runSelected(root.id, selectedTile(), 10)} />
        <span className="sqx-title">{root.name}</span>
        <span className="sqx-state" data-testid="run-state">
          {root.state === 'Completed' ? <span className={statusClass(root.result ?? 'Done')}>{root.result}</span> : paused ? 'Paused' : 'Running'}
        </span>
      </div>
      {root.pluginWarnings?.length ? (
        <div className="sqx-plugin-banner" role="alert" data-testid="plugin-warning-banner">
          <div className="sqx-plugin-banner-text">
            <strong>Plug-in Warning:</strong> {root.pluginWarnings.at(-1)!.message}
            {root.pluginWarnings.length > 1 ? ` (+${root.pluginWarnings.length - 1} more)` : ''}
          </div>
          <button
            type="button"
            className="sq-btn"
            onClick={() => useRun.setState((s) => {
              const cur = s.execs[root.id];
              return cur ? { execs: { ...s.execs, [root.id]: { ...cur, pluginWarnings: [] } } } : {};
            })}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      {/* Tiled like Window > Tile: a near-square grid (four sockets are two by two). */}
      <div className={`sqx-tiles ${n <= 1 ? 'is-1' : 'is-many'}`} style={n > 1 ? { gridTemplateColumns: `repeat(${Math.ceil(Math.sqrt(n))}, minmax(0, 1fr))` } : undefined}>
        {socketTiles.map((t) => <Tile key={t.id} e={t} root={root.id} />)}
      </div>
    </div>
  );
}
