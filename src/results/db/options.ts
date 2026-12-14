// Database Options (NI "Database Options Dialog Box": Logging Options, Data Link, Schemas tabs). Pure data,
// shared by the dialog in the renderer and the Database plug-in in main.
import { PREDEFINED_FILTERS } from '../filter';
import { DEFAULT_SCHEMA_NAME, defaultSchema, type DbSchema } from './schema-default';

export interface DatabaseOptions {
  // ---- Logging Options tab ----
  includeStepResults: boolean;
  includeExecutionTimes: boolean;
  includeMeasurements: boolean;
  includeTestLimits: boolean;
  /** 'all' | 'failed' | 'passed' or an expression over Result.* */
  resultFilter: string;
  onTheFly: boolean;
  // ---- Data Link tab ----
  /** Connection string: `Provider=SQLite;Data Source=C:\results.db`, `postgres://...`, `Provider=SQLOLEDB;...` */
  dataLink: string;
  /** Create the schema's tables when they are missing (the Database Viewer's Create Default Tables, automatically). */
  createTablesIfMissing: boolean;
  // ---- Schemas tab ----
  schemaName: string;
  /** Custom schemas. The built-in default schema is always available and never stored here. */
  schemas: DbSchema[];
}

export function defaultDatabaseOptions(): DatabaseOptions {
  return {
    includeStepResults: true, includeExecutionTimes: true, includeMeasurements: true, includeTestLimits: true,
    resultFilter: 'all', onTheFly: false, dataLink: '', createTablesIfMissing: true,
    schemaName: DEFAULT_SCHEMA_NAME, schemas: [],
  };
}

export function normalizeDatabaseOptions(o?: Partial<DatabaseOptions> | null): DatabaseOptions {
  return { ...defaultDatabaseOptions(), ...(o ?? {}) };
}

export function allSchemas(o: DatabaseOptions): DbSchema[] {
  return [defaultSchema(), ...o.schemas.filter((s) => s.name !== DEFAULT_SCHEMA_NAME)];
}

export function activeSchema(o: DatabaseOptions): DbSchema {
  return allSchemas(o).find((s) => s.name === o.schemaName) ?? defaultSchema();
}

export function dbFilterExpression(o: DatabaseOptions): string {
  return PREDEFINED_FILTERS[o.resultFilter as keyof typeof PREDEFINED_FILTERS] ?? o.resultFilter;
}

/** Copy a schema for editing (Schemas tab > Duplicate). */
export function copySchema(s: DbSchema, name: string): DbSchema {
  return { ...structuredClone(s), name, builtIn: false };
}

export function databaseOptionsSummary(o: DatabaseOptions): string {
  return [o.schemaName, o.onTheFly ? 'On-The-Fly' : ''].filter(Boolean).join(', ');
}
