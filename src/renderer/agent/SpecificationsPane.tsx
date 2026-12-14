// The Specifications pane (Task 64): drop a spec (PDF, XLSX, CSV, DOCX), read its requirement rows, propose a test
// per row with the row's own limits, and show each proposed limit beside the spec value it must not exceed. Adding
// the tests makes one agent change: Keep or Undo all on the agent pane's card.
import { useState, type DragEvent } from 'react';
import type { ProposedTest, SpecDoc, SpecProposal, SpecRow } from '../../shared/ipc/agent';
import { addUser, setBusy, useAgent } from './store';
import './specs.css';

const n = (v: number | undefined) => (v === undefined ? '–' : String(v));

/** The spec value a proposed limit is held to, in the spec's words: "4.9 to 5.1 V", "max 0.05 A". */
export function specText(t: ProposedTest): string {
  const u = t.spec.units ? ` ${t.spec.units}` : '';
  if (t.spec.min !== undefined && t.spec.max !== undefined) return `${t.spec.min} to ${t.spec.max}${u}`;
  if (t.spec.max !== undefined) return `max ${t.spec.max}${u}`;
  return `min ${n(t.spec.min)}${u}`;
}

/** The limits a proposed test applies, as the change card writes them. */
export function limitText(t: ProposedTest): string {
  const u = t.units ? ` ${t.units}` : '';
  switch (t.comp) {
    case 'GELE': return `${t.low} <= x <= ${t.high}${u}`;
    case 'GE': return `x >= ${t.low}${u}`;
    case 'LE': return `x <= ${t.low}${u}`;
    default: return `${t.comp} ${t.low} ${t.high}${u}`;
  }
}

export function ProposalCard({ proposal, onAdd, note }: { proposal: SpecProposal; onAdd?: () => void; note?: string }) {
  const wider = proposal.tests.filter((t) => t.wider).length;
  return (
    <div className="card" data-proposal>
      <div className="hd">
        <span>Proposed tests</span>
        <span className="sp" />
        <small>{`${proposal.tests.length} ${proposal.tests.length === 1 ? 'test' : 'tests'}${wider ? ` · ${wider} wider than spec` : ''}`}</small>
      </div>
      {proposal.tests.map((t) => (
        <div className={`srow${t.wider ? ' wider' : ''}`} key={t.name}>
          <span className="sym add">+</span>
          <span className="sname">{t.name}</span>
          <span className="slimit">{limitText(t)}</span>
          <span className="sspec">{`spec ${specText(t)}`}</span>
          <span className="sreq">{t.requirements.join(', ')}</span>
          {t.wider && <span className="swhy">{t.wider}</span>}
        </div>
      ))}
      {proposal.skipped.map((s) => (
        <div className="srow skipped" key={`skip-${s.id}`}>
          <span className="sym">·</span>
          <span className="sname">{s.id}</span>
          <span className="swhy">{s.reason}</span>
        </div>
      ))}
      <div className="acts">
        {onAdd && <button className="btn ink" disabled={!proposal.tests.length || wider > 0} onClick={onAdd}>Add to sequence</button>}
        {note && <span className="fine">{note}</span>}
      </div>
    </div>
  );
}

export function SpecificationsPane() {
  const [spec, setSpec] = useState<SpecDoc | null>(null);
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [proposal, setProposal] = useState<SpecProposal | null>(null);
  const [note, setNote] = useState('');
  const busy = useAgent((s) => s.busy);

  const load = async (p: string) => {
    setError('');
    setProposal(null);
    setNote('');
    const r = await window.sq.agent.readSpec(p);
    if (!r.ok) { setError(r.message); return; }
    setSpec(r.spec);
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    const p = window.sq.shell.pathForFile(f);
    if (!p) { setError('Drop a file from disk.'); return; }
    void load(p);
  };
  const propose = async (rows: SpecRow[]) => setProposal(await window.sq.agent.propose(rows));
  const add = async () => {
    if (!proposal) return;
    const r = await window.sq.agent.applyProposal(proposal.tests);
    setNote(r.ok ? `Added as one change (${r.edits.length} edits). Keep or Undo all on the TestFlow Agent pane.` : r.message);
  };
  const ask = async () => {
    if (!spec || busy) return;
    const lines = spec.rows.map((r) => `${r.id}: ${r.parameter} min ${n(r.min)} typ ${n(r.typ)} max ${n(r.max)} ${r.units ?? ''}${r.conditions ? ` (${r.conditions})` : ''}`);
    const text = `Add a test for each of these requirements from ${spec.name} to the open sequence. Cite each row in the step's Requirements, and keep every limit within the spec.\n${lines.join('\n')}`;
    addUser(text);
    setBusy(true);
    const r = await window.sq.agent.send(text);
    if (!r.ok) setBusy(false);
  };

  return (
    <div className="tf-agent tf-specs">
      <div className={`drop${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
        {spec ? <span><b>{spec.name}</b>{` · ${spec.rows.length} requirement ${spec.rows.length === 1 ? 'row' : 'rows'}`}</span> : <span>Drop a specification here: PDF, Excel, CSV or Word.</span>}
      </div>
      {error && <div className="error">{error}</div>}
      {spec?.warnings.map((w) => <div className="fine" key={w}>{w}</div>)}
      {spec && spec.rows.length > 0 && (
        <>
          <table className="rows">
            <thead><tr><th>ID</th><th>Parameter</th><th>Min</th><th>Typ</th><th>Max</th><th>Units</th><th>Conditions</th><th>Source</th></tr></thead>
            <tbody>
              {spec.rows.map((r) => (
                <tr key={r.id + r.source}>
                  <td>{r.id}</td><td>{r.parameter}</td><td>{n(r.min)}</td><td>{n(r.typ)}</td><td>{n(r.max)}</td><td>{r.units ?? ''}</td><td>{r.conditions ?? ''}</td><td className="fine">{r.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="acts">
            <button className="btn ink" onClick={() => void propose(spec.rows)}>Propose tests</button>
            <button className="btn" disabled={busy} onClick={() => void ask()}>Ask the agent</button>
          </div>
        </>
      )}
      {proposal && <ProposalCard proposal={proposal} onAdd={() => void add()} note={note} />}
    </div>
  );
}
