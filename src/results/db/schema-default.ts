// TestStand's default database schema (NI "Default TestStand Table Schemas" and the eight per-table schema
// pages, saved in NI docs: results/). Same table and column names, so customer dashboards and queries
// keep working. The logging schema (statements and "Value to Log" per column) drives the writer; the
// Database Options schema editor edits a copy of it.
import { quoteId, type Dbms } from './dbms/types';

export type ColType = 'PrimaryKey' | 'ForeignKey' | 'String' | 'LongString' | 'Number' | 'DateTime' | 'Boolean' | 'Binary';

export interface ColumnDef {
  name: string;
  type: ColType;
  /** ForeignKey: the table whose ID it references. */
  references?: string;
  /** Value to Log: a Logging.* path (see writer.ts), a quoted literal, or '' for NULL. */
  value: string;
}

/** Which result element a statement logs (Schemas tab, "Apply To"). */
export type StatementKind = 'UUT' | 'Step' | 'SequenceCall' | 'Property' | 'NumericLimit' | 'Binary' | 'AnalogWaveform' | 'DigitalWaveform';

export interface StatementDef {
  name: string;
  table: string;
  kind: StatementKind;
  /** Optional result filter for step statements, over Result.* (same syntax as report filters). */
  precondition?: string;
  columns: ColumnDef[];
}

export interface DbSchema {
  name: string;
  /** Built-in schemas are read only in the editor; copy one to change it. */
  builtIn?: boolean;
  statements: StatementDef[];
}

const pk = (): ColumnDef => ({ name: 'ID', type: 'PrimaryKey', value: '' });
const fk = (name: string, references: string, value: string): ColumnDef => ({ name, type: 'ForeignKey', references, value });
const c = (name: string, type: ColType, value: string): ColumnDef => ({ name, type, value });

export const DEFAULT_SCHEMA_NAME = 'Generic Recordset (Test Sequencer)';

export function defaultSchema(): DbSchema {
  return {
    name: DEFAULT_SCHEMA_NAME,
    builtIn: true,
    statements: [
      {
        name: 'UUT_RESULT', table: 'UUT_RESULT', kind: 'UUT', columns: [
          pk(),
          c('STATION_ID', 'String', 'Logging.UUTResult.StationID'),
          c('BATCH_SERIAL_NUMBER', 'String', 'Logging.UUTResult.BatchSerialNumber'),
          c('TEST_SOCKET_INDEX', 'Number', 'Logging.UUTResult.TestSocketIndex'),
          c('UUT_SERIAL_NUMBER', 'String', 'Logging.UUTResult.UUT.SerialNumber'),
          c('USER_LOGIN_NAME', 'String', 'Logging.UUTResult.LoginName'),
          c('START_DATE_TIME', 'DateTime', 'Logging.UUTResult.StartDateTime'),
          c('EXECUTION_TIME', 'Number', 'Logging.UUTResult.ExecutionTime'),
          c('UUT_STATUS', 'String', 'Logging.UUTResult.Status'),
          c('UUT_ERROR_CODE', 'Number', 'Logging.UUTResult.Error.Code'),
          c('UUT_ERROR_MESSAGE', 'LongString', 'Logging.UUTResult.Error.Msg'),
          c('PART_NUMBER', 'String', 'Logging.UUTResult.UUT.PartNumber'),
          c('TSR_FILE_NAME', 'String', 'Logging.UUTResult.TSRFileName'),
          c('TSR_FILE_ID', 'String', 'Logging.UUTResult.TSRFileID'),
          c('TSR_FILE_CLOSED', 'Boolean', 'Logging.UUTResult.TSRFileClosed'),
        ],
      },
      {
        name: 'STEP_RESULT', table: 'STEP_RESULT', kind: 'Step', columns: [
          pk(),
          fk('UUT_RESULT', 'UUT_RESULT', 'Logging.Keys.UUT_RESULT'),
          fk('STEP_PARENT', 'STEP_RESULT', 'Logging.Keys.STEP_PARENT'),
          c('STEP_NAME', 'String', 'Logging.StepResult.TS.StepName'),
          c('STEP_TYPE', 'String', 'Logging.StepResult.TS.StepType'),
          c('STEP_GROUP', 'String', 'Logging.StepResult.TS.StepGroup'),
          c('STEP_INDEX', 'Number', 'Logging.StepResult.TS.Index'),
          c('STEP_ID', 'String', 'Logging.StepResult.TS.StepId'),
          c('STATUS', 'String', 'Logging.StepResult.Status'),
          c('REPORT_TEXT', 'LongString', 'Logging.StepResult.ReportText'),
          c('ERROR_CODE', 'Number', 'Logging.StepResult.Error.Code'),
          c('ERROR_MESSAGE', 'LongString', 'Logging.StepResult.Error.Msg'),
          c('CAUSED_SEQFAIL', 'Boolean', 'Logging.StepResult.TS.StepCausedSequenceFailure'),
          c('MODULE_TIME', 'Number', 'Logging.StepResult.TS.ModuleTime'),
          c('TOTAL_TIME', 'Number', 'Logging.StepResult.TS.TotalTime'),
          c('NUM_LOOPS', 'Number', 'Logging.StepResult.TS.NumLoops'),
          c('NUM_PASSED', 'Number', 'Logging.StepResult.TS.NumPassed'),
          c('NUM_FAILED', 'Number', 'Logging.StepResult.TS.NumFailed'),
          c('ENDING_LOOP_INDEX', 'Number', 'Logging.StepResult.TS.EndingLoopIndex'),
          c('LOOP_INDEX', 'Number', 'Logging.StepResult.TS.LoopIndex'),
          c('INTERACTIVE_EXENUM', 'Number', 'Logging.StepResult.TS.InteractiveExeNum'),
          c('ORDER_NUMBER', 'Number', 'Logging.StepResult.OrderNumber'),
        ],
      },
      {
        name: 'STEP_SEQCALL', table: 'STEP_SEQCALL', kind: 'SequenceCall', columns: [
          pk(),
          fk('STEP_RESULT', 'STEP_RESULT', 'Logging.Keys.STEP_RESULT'),
          c('SEQUENCE_NAME', 'String', 'Logging.StepResult.TS.SequenceCall.Sequence'),
          c('SEQUENCE_FILE_PATH', 'LongString', 'Logging.StepResult.TS.SequenceCall.SequenceFile'),
        ],
      },
      {
        name: 'PROP_RESULT', table: 'PROP_RESULT', kind: 'Property', columns: [
          pk(),
          fk('STEP_RESULT', 'STEP_RESULT', 'Logging.Keys.STEP_RESULT'),
          fk('PROP_PARENT', 'PROP_RESULT', 'Logging.Keys.PROP_PARENT'),
          c('ORDER_NUMBER', 'Number', 'Logging.PropertyResult.OrderNumber'),
          c('NAME', 'String', 'Logging.PropertyResult.Name'),
          c('PATH', 'LongString', 'Logging.PropertyResult.Path'),
          c('CATEGORY', 'Number', 'Logging.PropertyResult.Category'),
          c('TYPE_VALUE', 'Number', 'Logging.PropertyResult.Type.ValueType'),
          c('TYPE_NAME', 'String', 'Logging.PropertyResult.Type.DisplayString'),
          c('DISPLAY_FORMAT', 'String', 'Logging.PropertyResult.DisplayFormat'),
          c('DATA', 'LongString', 'Logging.PropertyResult.Data'),
        ],
      },
      {
        name: 'PROP_BINARY', table: 'PROP_BINARY', kind: 'Binary', columns: [
          pk(),
          fk('PROP_RESULT', 'PROP_RESULT', 'Logging.Keys.PROP_RESULT'),
          c('UPPER_BOUNDS', 'String', 'Logging.PropertyResult.UpperBounds'),
          c('LOWER_BOUNDS', 'String', 'Logging.PropertyResult.LowerBounds'),
          // NI's page prints this column as "DATA FORMAT"; every other table spells it DATA_FORMAT.
          c('DATA_FORMAT', 'String', 'Logging.PropertyResult.DataFormat'),
          c('DATA', 'Binary', 'Logging.PropertyResult.Binary'),
        ],
      },
      {
        name: 'PROP_ANALOGWAVEFORM', table: 'PROP_ANALOGWAVEFORM', kind: 'AnalogWaveform', columns: [
          pk(),
          fk('PROP_RESULT', 'PROP_RESULT', 'Logging.Keys.PROP_RESULT'),
          c('INITIAL_T', 'DateTime', 'Logging.PropertyResult.Waveform.InitialT'),
          c('DELTA_T', 'Number', 'Logging.PropertyResult.Waveform.DeltaT'),
          c('INITIAL_X', 'Number', 'Logging.PropertyResult.Waveform.InitialX'),
          c('DELTA_X', 'Number', 'Logging.PropertyResult.Waveform.DeltaX'),
          c('UPPER_BOUNDS', 'String', 'Logging.PropertyResult.UpperBounds'),
          c('LOWER_BOUNDS', 'String', 'Logging.PropertyResult.LowerBounds'),
          c('DATA_FORMAT', 'String', 'Logging.PropertyResult.DataFormat'),
          c('DATA', 'Binary', 'Logging.PropertyResult.Binary'),
          c('ATTRIBUTES', 'LongString', 'Logging.PropertyResult.Waveform.Attributes'),
        ],
      },
      {
        name: 'PROP_DIGITALWAVEFORM', table: 'PROP_DIGITALWAVEFORM', kind: 'DigitalWaveform', columns: [
          pk(),
          fk('PROP_RESULT', 'PROP_RESULT', 'Logging.Keys.PROP_RESULT'),
          c('INITIAL_T', 'DateTime', 'Logging.PropertyResult.Waveform.InitialT'),
          c('DELTA_T', 'Number', 'Logging.PropertyResult.Waveform.DeltaT'),
          c('UPPER_BOUNDS', 'String', 'Logging.PropertyResult.UpperBounds'),
          c('LOWER_BOUNDS', 'String', 'Logging.PropertyResult.LowerBounds'),
          c('TRANSITIONS', 'Binary', 'Logging.PropertyResult.Waveform.Transitions'),
          c('DATA', 'Binary', 'Logging.PropertyResult.Binary'),
          c('ATTRIBUTES', 'LongString', 'Logging.PropertyResult.Waveform.Attributes'),
        ],
      },
      {
        name: 'PROP_NUMERICLIMIT', table: 'PROP_NUMERICLIMIT', kind: 'NumericLimit', columns: [
          pk(),
          fk('PROP_RESULT', 'PROP_RESULT', 'Logging.Keys.PROP_RESULT'),
          c('COMP_OPERATOR', 'String', 'Logging.PropertyResult.Limit.Comp'),
          c('THRESHOLD_TYPE', 'String', 'Logging.PropertyResult.Limit.ThresholdType'),
          c('NOMINAL_VALUE', 'String', 'Logging.PropertyResult.Limit.Nominal'),
          c('UPPER_THRESHOLD', 'String', 'Logging.PropertyResult.Limit.UpperThreshold'),
          c('LOWER_THRESHOLD', 'String', 'Logging.PropertyResult.Limit.LowerThreshold'),
          c('HIGH_LIMIT', 'String', 'Logging.PropertyResult.Limit.High'),
          c('LOW_LIMIT', 'String', 'Logging.PropertyResult.Limit.Low'),
          c('UNITS', 'String', 'Logging.PropertyResult.Limit.Units'),
          c('STATUS', 'String', 'Logging.PropertyResult.Limit.Status'),
        ],
      },
    ],
  };
}

export const DEFAULT_TABLES = defaultSchema().statements.map((s) => s.table);

function sqlType(dbms: Dbms, t: ColType): string {
  const m: Record<Dbms, Record<ColType, string>> = {
    sqlite: { PrimaryKey: 'INTEGER PRIMARY KEY AUTOINCREMENT', ForeignKey: 'INTEGER', String: 'TEXT', LongString: 'TEXT', Number: 'REAL', DateTime: 'TEXT', Boolean: 'INTEGER', Binary: 'BLOB' },
    postgres: { PrimaryKey: 'INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY', ForeignKey: 'INTEGER', String: 'VARCHAR(255)', LongString: 'TEXT', Number: 'DOUBLE PRECISION', DateTime: 'TIMESTAMP', Boolean: 'BOOLEAN', Binary: 'BYTEA' },
    mssql: { PrimaryKey: 'INT IDENTITY(1,1) PRIMARY KEY', ForeignKey: 'INT', String: 'NVARCHAR(255)', LongString: 'NVARCHAR(MAX)', Number: 'FLOAT', DateTime: 'DATETIME2', Boolean: 'BIT', Binary: 'VARBINARY(MAX)' },
    mysql: { PrimaryKey: 'INT AUTO_INCREMENT PRIMARY KEY', ForeignKey: 'INT', String: 'VARCHAR(255)', LongString: 'LONGTEXT', Number: 'DOUBLE', DateTime: 'DATETIME(3)', Boolean: 'TINYINT(1)', Binary: 'LONGBLOB' },
    oracle: { PrimaryKey: 'NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY', ForeignKey: 'NUMBER', String: 'VARCHAR2(255)', LongString: 'CLOB', Number: 'NUMBER', DateTime: 'TIMESTAMP', Boolean: 'NUMBER(1)', Binary: 'BLOB' },
    odbc: { PrimaryKey: 'INTEGER PRIMARY KEY', ForeignKey: 'INTEGER', String: 'VARCHAR(255)', LongString: 'VARCHAR(4000)', Number: 'FLOAT', DateTime: 'TIMESTAMP', Boolean: 'SMALLINT', Binary: 'VARBINARY(8000)' },
  };
  return m[dbms][t];
}

/** CREATE TABLE statements for a schema, parents first so foreign keys resolve. */
export function createStatements(dbms: Dbms, schema: DbSchema = defaultSchema()): string[] {
  const q = (s: string) => quoteId(dbms, s);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const st of schema.statements) {
    if (seen.has(st.table)) continue;
    seen.add(st.table);
    const cols = st.columns.map((col) => `  ${q(col.name)} ${sqlType(dbms, col.type)}`);
    // Self references (STEP_PARENT, PROP_PARENT) are left unconstrained: on-the-fly logging inserts a
    // child before TestStand would have its parent's key in some orders (NI "On-the-Fly Database Logging").
    const fks = st.columns.filter((col) => col.type === 'ForeignKey' && col.references && col.references !== st.table)
      .map((col) => `  FOREIGN KEY (${q(col.name)}) REFERENCES ${q(col.references!)}(${q('ID')})`);
    out.push(`CREATE TABLE ${q(st.table)} (\n${[...cols, ...fks].join(',\n')}\n)`);
  }
  return out;
}

export function dropStatements(dbms: Dbms, schema: DbSchema = defaultSchema()): string[] {
  return [...new Set(schema.statements.map((s) => s.table))].reverse().map((t) => `DROP TABLE ${quoteId(dbms, t)}`);
}

/** The primary key column of a statement, if it has one. */
export const pkOf = (st: StatementDef) => st.columns.find((col) => col.type === 'PrimaryKey')?.name;
