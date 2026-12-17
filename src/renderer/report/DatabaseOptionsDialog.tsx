// Database Options dialog (Task 50): Logging Options, Data Link and Schemas tabs for one Database
// plug-in instance. The schema editor edits a copy of a schema; the built-in default stays read only.
import { useState } from 'react';
import { DBMS_LABELS, parseDataLink } from '../../results/db/dbms/types';
import { allSchemas, copySchema, normalizeDatabaseOptions, type DatabaseOptions } from '../../results/db/options';
import { DEFAULT_SCHEMA_NAME, type DbSchema } from '../../results/db/schema-default';
import { Dialog, showModal } from '../shell/overlays';
import { Check, Field, Select, Tabs, Text } from './ui';
import './report.css';

function Logging({ o, set }: { o: DatabaseOptions; set(p: Partial<DatabaseOptions>): void }) {
  return (
    <div className="sqr-form">
      <Check label="Include Execution Times" value={o.includeExecutionTimes} onChange={(includeExecutionTimes) => set({ includeExecutionTimes })} />
      <Check label="Include Step Results" value={o.includeStepResults} onChange={(includeStepResults) => set({ includeStepResults })} />
      <Check label="Include Measurements" value={o.includeMeasurements} onChange={(includeMeasurements) => set({ includeMeasurements })} />
      <Check label="Include Test Limits" value={o.includeTestLimits} onChange={(includeTestLimits) => set({ includeTestLimits })} />
      <Field label="Result Filtering Expression"><Text value={o.resultFilter} onChange={(resultFilter) => set({ resultFilter })} placeholder="all, failed, passed, or an expression" /></Field>
      <Check label="Enable On-The-Fly Logging" value={o.onTheFly} onChange={(onTheFly) => set({ onTheFly })} testId="dbo-otf" />
    </div>
  );
}

function DataLink({ o, set }: { o: DatabaseOptions; set(p: Partial<DatabaseOptions>): void }) {
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);
  let dbms = '';
  try { dbms = o.dataLink ? DBMS_LABELS[parseDataLink(o.dataLink).dbms] : ''; } catch (e) { dbms = (e as Error).message; }
  const test = async () => { const r = await window.sq.results.dbTest(o.dataLink); setMsg(r.ok ? { text: 'Connection succeeded.', error: false } : { text: r.error ?? 'Connection failed.', error: true }); };
  const sqlite = async () => { const p = await window.sq.results.browse('saveFile', 'SQLite Database', ['db', 'sqlite']); if (p) set({ dataLink: `Provider=SQLite;Data Source=${p}` }); };
  return (
    <div className="sqr-form">
      <Field label="Connection String"><Text value={o.dataLink} onChange={(dataLink) => set({ dataLink })} testId="dbo-link" placeholder="Provider=SQLite;Data Source=C:\Results\results.db" /></Field>
      <Field label="Database"><span className="sq-muted">{dbms || 'Not set'}</span></Field>
      <Field label=""><div className="sqr-row">
        <button type="button" className="sq-btn" onClick={() => void sqlite()}>SQLite File...</button>
        <button type="button" className="sq-btn" onClick={() => void import('../dialogs/DataLinkSqlDialog').then((m) => m.openDataLinkSqlBuilder(o.dataLink)).then((v) => { if (v) set({ dataLink: v }); })}>Data Link Builder...</button>
        <button type="button" className="sq-btn" disabled={!o.dataLink} onClick={() => void test()}>Test Connection</button>
      </div></Field>
      <Check label="Create the schema's tables when they are missing" value={o.createTablesIfMissing} onChange={(createTablesIfMissing) => set({ createTablesIfMissing })} />
      {msg ? <div className={msg.error ? 'sqr-err-msg' : 'sqr-ok-msg'}>{msg.text}</div> : null}
      <div className="sqr-msg">SQLite, PostgreSQL, SQL Server and MySQL connect directly. Oracle and ODBC are not supported yet.</div>
    </div>
  );
}

function Schemas({ o, set }: { o: DatabaseOptions; set(p: Partial<DatabaseOptions>): void }) {
  const schemas = allSchemas(o);
  const [sel, setSel] = useState(o.schemaName);
  const [stmt, setStmt] = useState(0);
  const s = schemas.find((x) => x.name === sel) ?? schemas[0];
  const st = s.statements[Math.min(stmt, s.statements.length - 1)];
  const custom = !s.builtIn && s.name !== DEFAULT_SCHEMA_NAME;
  const put = (next: DbSchema) => set({ schemas: o.schemas.map((x) => (x.name === next.name ? next : x)) });
  const duplicate = () => {
    let name = `${s.name} Copy`;
    for (let i = 2; schemas.some((x) => x.name === name); i++) name = `${s.name} Copy ${i}`;
    set({ schemas: [...o.schemas, copySchema(s, name)], schemaName: name });
    setSel(name);
  };
  const remove = () => { set({ schemas: o.schemas.filter((x) => x.name !== s.name), schemaName: o.schemaName === s.name ? DEFAULT_SCHEMA_NAME : o.schemaName }); setSel(DEFAULT_SCHEMA_NAME); };
  return (
    <div>
      <div className="sqr-row">
        <Select value={sel} options={schemas.map((x) => ({ id: x.name, label: x.name + (x.name === o.schemaName ? ' (active)' : '') }))} onChange={(v) => { setSel(v); setStmt(0); }} />
        <button type="button" className="sq-btn" disabled={sel === o.schemaName} onClick={() => set({ schemaName: sel })}>Use This Schema</button>
        <button type="button" className="sq-btn" onClick={duplicate}>Duplicate</button>
        <button type="button" className="sq-btn" disabled={!custom} onClick={remove}>Delete</button>
      </div>
      <div className="sqr-row">
        <Select value={String(Math.min(stmt, s.statements.length - 1))} options={s.statements.map((x, i) => ({ id: String(i), label: `${x.name} (${x.table})` }))} onChange={(v) => setStmt(Number(v))} />
        <span className="sq-muted">{custom ? 'Edit the values to log.' : 'Read only. Duplicate the schema to change it.'}</span>
      </div>
      {st ? <div className="sqr-scroll">
        <table className="sqr-table">
          <thead><tr><th>Column</th><th>Type</th><th>Value to Log</th></tr></thead>
          <tbody>{st.columns.map((c, ci) => (
            <tr key={c.name}><td>{c.name}</td><td>{c.type}{c.references ? ` > ${c.references}` : ''}</td>
              <td>{custom ? <input className="sq-input" value={c.value} onChange={(e) => put({ ...s, statements: s.statements.map((x, i) => (i !== stmt ? x : { ...x, columns: x.columns.map((y, j) => (j === ci ? { ...y, value: e.target.value } : y)) })) })} /> : c.value}</td></tr>
          ))}</tbody>
        </table>
      </div> : null}
    </div>
  );
}

function Body({ initial, close }: { initial: Partial<DatabaseOptions>; close(v?: DatabaseOptions): void }) {
  const [o, setO] = useState(normalizeDatabaseOptions(initial));
  const [tab, setTab] = useState<'logging' | 'link' | 'schemas'>('logging');
  const set = (p: Partial<DatabaseOptions>) => setO({ ...o, ...p });
  return (
    <Dialog title="Database Options" subtitle="Configure database logging, connection string, and schema" icon="stepDb" wide onCancel={() => close()} testId="database-options"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(o)} data-testid="dbo-ok">OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <Tabs tabs={[{ id: 'logging', label: 'Logging Options' }, { id: 'link', label: 'Data Link' }, { id: 'schemas', label: 'Schemas' }]} value={tab} onChange={setTab} />
      {tab === 'logging' ? <Logging o={o} set={set} /> : tab === 'link' ? <DataLink o={o} set={set} /> : <Schemas o={o} set={set} />}
    </Dialog>
  );
}

export function editDatabaseOptions(initial: Partial<DatabaseOptions>): Promise<DatabaseOptions | undefined> {
  return showModal<DatabaseOptions>((close) => <Body initial={initial} close={close} />);
}
