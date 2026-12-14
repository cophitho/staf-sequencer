// Database Viewer (Tools > Database Viewer, Task 50): connect with a data link, create the default
// tables, browse a table, run SQL, export to CSV.
import { useState } from 'react';
import type { TableView } from '../../shared/ipc/results';
import { notify } from '../shell/store';
import { activeConfig } from '../../results/plugins';
import { loadResultsSettings } from './settings';
import './report.css';

const PAGE = 200;

async function defaultLink(): Promise<string> {
  const v = await loadResultsSettings();
  const db = v ? activeConfig(v.processing).instances.find((i) => i.kind === 'database') : undefined;
  return ((db?.options ?? {}) as { dataLink?: string }).dataLink ?? '';
}

export function DatabaseViewer() {
  const [link, setLink] = useState('');
  const [tables, setTables] = useState<string[]>([]);
  const [table, setTable] = useState<string | null>(null);
  const [grid, setGrid] = useState<TableView | null>(null);
  const [offset, setOffset] = useState(0);
  const [sql, setSql] = useState('SELECT * FROM UUT_RESULT');
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  const fail = (e: string) => setMsg({ text: e, error: true });

  const refresh = async (l = link) => {
    const r = await window.sq.results.dbTables(l);
    if ('error' in r) { fail(r.error); return; }
    setTables(r);
    setMsg({ text: `${r.length} tables.`, error: false });
  };
  const browse = async (t: string, off = 0) => {
    const r = await window.sq.results.dbBrowse(link, t, PAGE, off);
    if ('error' in r) { fail(r.error); return; }
    setTable(t); setOffset(off); setGrid(r);
    setMsg({ text: `Rows ${r.rows.length ? off + 1 : 0} to ${off + r.rows.length} of ${r.total ?? r.rows.length}.`, error: false });
  };
  const run = async () => {
    const r = await window.sq.results.dbSql(link, sql);
    if ('error' in r) { fail(r.error); return; }
    setTable(null); setGrid(r);
    setMsg({ text: r.columns.length ? `${r.rows.length} rows.` : `${r.changes ?? 0} rows changed.`, error: false });
  };
  const create = async () => {
    const r = await window.sq.results.dbCreate(link);
    if ('error' in r) { fail(r.error); return; }
    setMsg({ text: r.created.length ? `Created ${r.created.join(', ')}.` : 'The default tables already exist.', error: false });
    await refresh();
  };
  const csv = async () => {
    const r = await window.sq.results.dbCsv(link, table ? { table } : { sql });
    if (r && 'error' in r) fail(r.error);
    else if (r) notify(`Exported ${r.path}`);
  };

  return (
    <div className="sqr-window" data-testid="db-viewer">
      <div className="sqr-window-bar">
        <input className="sq-input" placeholder="Data link, e.g. Provider=SQLite;Data Source=C:\Results\results.db" value={link} onChange={(e) => setLink(e.target.value)} data-testid="dbv-link" />
        <button type="button" className="sq-btn" onClick={() => void defaultLink().then((l) => { setLink(l); if (l) void refresh(l); })}>Use Logging Link</button>
        <button type="button" className="sq-btn is-primary" disabled={!link} onClick={() => void refresh()} data-testid="dbv-connect">Connect</button>
        <button type="button" className="sq-btn" disabled={!link} onClick={() => void create()} data-testid="dbv-create">Create Default Tables</button>
        <button type="button" className="sq-btn" disabled={!grid} onClick={() => void csv()}>Export to CSV...</button>
      </div>
      <div className="sqr-window-body">
        <div className="sqr-side">
          <table className="sqr-table"><thead><tr><th>Tables</th></tr></thead>
            <tbody>{tables.map((t) => <tr key={t} className={t === table ? 'is-selected' : ''} onClick={() => void browse(t)}><td>{t}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="sqr-main">
          <div className="sqr-row">
            <textarea className="sq-input sqr-sql" value={sql} onChange={(e) => setSql(e.target.value)} aria-label="SQL" data-testid="dbv-sql" />
            <button type="button" className="sq-btn" disabled={!link || !sql.trim()} onClick={() => void run()} data-testid="dbv-run">Execute</button>
          </div>
          {msg ? <div className={`sqr-msg${msg.error ? ' is-error' : ''}`} data-testid="dbv-msg">{msg.text}</div> : null}
          {table && grid ? <div className="sqr-row">
            <button type="button" className="sq-btn" disabled={offset === 0} onClick={() => void browse(table, Math.max(0, offset - PAGE))}>Previous</button>
            <button type="button" className="sq-btn" disabled={offset + PAGE >= (grid.total ?? 0)} onClick={() => void browse(table, offset + PAGE)}>Next</button>
          </div> : null}
          <div className="sqr-scroll">
            {grid && grid.columns.length ? (
              <table className="sqr-table" data-testid="dbv-grid">
                <thead><tr>{grid.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>{grid.rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v === null ? '' : String(v)}</td>)}</tr>)}</tbody>
              </table>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
