// Data Link Properties & Build SQL Select Statement Builder: constructs validated connection strings
// (SQLite, PostgreSQL, SQL Server, MySQL) and TestStand-schema SELECT queries with live connection test.
import { useState } from 'react';
import { DialogFrame, openDialog } from './host';
import { Button, Field, Tabs } from './ui';

export interface DataLinkDraft {
  dbms: 'sqlite' | 'postgres' | 'mssql' | 'mysql';
  filePath?: string;
  host?: string;
  port?: string;
  database?: string;
  user?: string;
  password?: string;
}

export interface SqlDraft {
  table: string;
  columns: string;
  whereClause?: string;
  orderBy?: string;
  limit?: number;
}

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function buildDataLinkString(cfg: DataLinkDraft): string {
  switch (cfg.dbms) {
    case 'sqlite':
      return `Provider=SQLite;Data Source=${(cfg.filePath || 'results.db').trim()}`;
    case 'postgres': {
      const host = (cfg.host || 'localhost').trim();
      const port = (cfg.port || '5432').trim();
      const db = (cfg.database || 'teststand').trim();
      const auth = cfg.user ? `${encodeURIComponent(cfg.user)}${cfg.password ? `:${encodeURIComponent(cfg.password)}` : ''}@` : '';
      return `postgres://${auth}${host}:${port}/${db}`;
    }
    case 'mssql':
      return `Provider=SQLOLEDB;Data Source=${(cfg.host || 'localhost').trim()};Initial Catalog=${(cfg.database || 'TestStandResults').trim()};User ID=${(cfg.user || 'sa').trim()};Password=${cfg.password ?? ''}`;
    case 'mysql':
      return `mysql://${cfg.user ? `${encodeURIComponent(cfg.user)}${cfg.password ? `:${encodeURIComponent(cfg.password)}` : ''}@` : ''}${(cfg.host || 'localhost').trim()}:${(cfg.port || '3306').trim()}/${(cfg.database || 'teststand').trim()}`;
  }
}

export function buildSelectSql(cfg: SqlDraft): string {
  const table = IDENT_RE.test(cfg.table.trim()) ? cfg.table.trim() : 'UUT_RESULT';
  const rawCols = cfg.columns
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c === '*' || IDENT_RE.test(c));
  const cols = rawCols.length ? rawCols.join(', ') : '*';
  const parts = [`SELECT ${cols}`, `FROM ${table}`];
  if (cfg.whereClause?.trim()) parts.push(`WHERE ${cfg.whereClause.trim()}`);
  if (cfg.orderBy?.trim() && IDENT_RE.test(cfg.orderBy.trim().replace(/\s+(ASC|DESC)$/i, ''))) {
    parts.push(`ORDER BY ${cfg.orderBy.trim()}`);
  }
  const lim = typeof cfg.limit === 'number' && cfg.limit > 0 ? Math.min(10_000, Math.floor(cfg.limit)) : 100;
  parts.push(`LIMIT ${lim}`);
  return `${parts.join(' ')};`;
}

const TS_TABLES: Record<string, string> = {
  UUT_RESULT: 'ID, STATION_ID, BATCH_SERIAL_NUMBER, TEST_SOCKET_INDEX, UUT_SERIAL_NUMBER, USER_LOGIN_NAME, START_DATE_TIME, EXECUTION_TIME, UUT_STATUS',
  STEP_RESULT: 'ID, UUT_RESULT, STEP_NAME, STEP_TYPE, STATUS, EXECUTION_TIME, ORDER_NUMBER',
  PROP_RESULT: 'ID, STEP_RESULT, NAME, DATA, STATUS',
  PROP_NUMERICLIMIT: 'ID, PROP_RESULT, COMP_OPERATOR, HIGH_LIMIT, LOW_LIMIT, UNITS, STATUS',
};

function DataLinkSqlBody({ initialLink, close }: { initialLink?: string; close(link?: string): void }) {
  const [tab, setTab] = useState('link');
  const [dl, setDl] = useState<DataLinkDraft>(() => ({
    dbms: initialLink?.startsWith('postgres://') ? 'postgres' : initialLink?.includes('SQLOLEDB') ? 'mssql' : initialLink?.startsWith('mysql://') ? 'mysql' : 'sqlite',
    filePath: initialLink?.startsWith('Provider=SQLite;Data Source=') ? initialLink.slice('Provider=SQLite;Data Source='.length) : 'C:\\Results\\results.db',
    host: 'localhost',
    port: '5432',
    database: 'teststand',
    user: '',
    password: '',
  }));
  const [sql, setSql] = useState<SqlDraft>({
    table: 'UUT_RESULT',
    columns: TS_TABLES.UUT_RESULT,
    whereClause: "UUT_STATUS = 'Failed'",
    orderBy: 'START_DATE_TIME DESC',
    limit: 100,
  });
  const [testMsg, setTestMsg] = useState<string>('');

  const linkStr = buildDataLinkString(dl);
  const sqlText = buildSelectSql(sql);

  const testConn = async () => {
    const r = await window.sq?.results?.dbTest?.(linkStr);
    if (!r) return;
    setTestMsg(r.ok ? 'Connection succeeded.' : `Connection failed: ${r.error ?? 'Unknown error'}`);
  };

  return (
    <DialogFrame
      title="Data Link Properties & SQL Select Builder"
      subtitle="Build TestStand database connection strings and SQL queries."
      wide
      testId="datalink-sql-dialog"
      onOk={() => close(linkStr)}
      okLabel="Use Data Link"
      onCancel={() => close()}
    >
      <Tabs
        tabs={[
          { id: 'link', label: 'Data Link Properties' },
          { id: 'sql', label: 'Build SQL Select Statement' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'link' ? (
        <div className="sqe-form" style={{ marginTop: 8 }}>
          <Field label="Database Engine">
            <select className="sqe-select" value={dl.dbms} onChange={(e) => setDl({ ...dl, dbms: e.target.value as DataLinkDraft['dbms'] })}>
              <option value="sqlite">SQLite (Embedded)</option>
              <option value="postgres">PostgreSQL</option>
              <option value="mssql">SQL Server (SQLOLEDB)</option>
              <option value="mysql">MySQL</option>
            </select>
          </Field>
          {dl.dbms === 'sqlite' ? (
            <Field label="SQLite File Path">
              <input className="sqe-input" value={dl.filePath ?? ''} onChange={(e) => setDl({ ...dl, filePath: e.target.value })} />
            </Field>
          ) : (
            <>
              <Field label="Host"><input className="sqe-input" value={dl.host ?? ''} onChange={(e) => setDl({ ...dl, host: e.target.value })} /></Field>
              <Field label="Port"><input className="sqe-input is-num" value={dl.port ?? ''} onChange={(e) => setDl({ ...dl, port: e.target.value })} /></Field>
              <Field label="Database"><input className="sqe-input" value={dl.database ?? ''} onChange={(e) => setDl({ ...dl, database: e.target.value })} /></Field>
              <Field label="User ID"><input className="sqe-input" value={dl.user ?? ''} onChange={(e) => setDl({ ...dl, user: e.target.value })} /></Field>
              <Field label="Password"><input type="password" className="sqe-input" value={dl.password ?? ''} onChange={(e) => setDl({ ...dl, password: e.target.value })} /></Field>
            </>
          )}
          <Field label="Generated Data Link">
            <div className="sqe-preview">{linkStr}</div>
          </Field>
          <div className="sqe-inline">
            <Button onClick={() => void testConn()}>Test Connection</Button>
            {testMsg && <span className="sqe-muted">{testMsg}</span>}
          </div>
        </div>
      ) : (
        <div className="sqe-form" style={{ marginTop: 8 }}>
          <Field label="TestStand Schema Table">
            <select
              className="sqe-select"
              value={sql.table}
              onChange={(e) => setSql({ ...sql, table: e.target.value, columns: TS_TABLES[e.target.value] ?? '*' })}
            >
              {Object.keys(TS_TABLES).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Columns">
            <input className="sqe-input is-mono" value={sql.columns} onChange={(e) => setSql({ ...sql, columns: e.target.value })} />
          </Field>
          <Field label="WHERE Clause">
            <input className="sqe-input is-mono" value={sql.whereClause ?? ''} onChange={(e) => setSql({ ...sql, whereClause: e.target.value })} />
          </Field>
          <Field label="ORDER BY / LIMIT">
            <div className="sqe-inline">
              <input className="sqe-input is-mono" value={sql.orderBy ?? ''} onChange={(e) => setSql({ ...sql, orderBy: e.target.value })} />
              <input type="number" className="sqe-input is-num" min={1} max={10000} value={sql.limit ?? 100} onChange={(e) => setSql({ ...sql, limit: Number(e.target.value) })} />
            </div>
          </Field>
          <Field label="Generated SQL">
            <textarea readOnly rows={3} className="sqe-input is-mono" value={sqlText} />
          </Field>
          <div className="sqe-inline">
            <Button onClick={() => void window.sq?.editor?.copyText?.(sqlText)}>Copy SQL</Button>
          </div>
        </div>
      )}
    </DialogFrame>
  );
}

export function openDataLinkSqlBuilder(initialLink?: string): Promise<string | undefined> {
  return openDialog<string | undefined>((api) => <DataLinkSqlBody initialLink={initialLink} close={(v) => api.close(v)} />);
}
