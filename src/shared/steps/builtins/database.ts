// Database step types (Task 20): Open Database, Open SQL Statement, Close SQL Statement, Close Database and
// Data Operation. Property names follow NI docs: steps/{open-database,open-sql-statement,...}-step.txt.
// Handles are Number values, as in TestStand.
import { register } from '../catalog';
import { array, bool, container, num, str, type PropertyObject } from '../../model/property';
import { defineStepType, exprProp } from './custom';

export const RECORD = { New: 0, Current: 1, Next: 2, Previous: 3, Index: 4 } as const;
export const DATA_OP = { Fetch: 0, Set: 1, Get: 2, Put: 3, Delete: 4, SetAndPut: 5, Execute: 6, Close: 7 } as const;
export const PARAM_DIRECTION = { In: 0, Out: 1, InOut: 2, Return: 3 } as const;
export const PARAM_TYPE = { String: 0, Number: 1, Boolean: 2, DateTime: 3 } as const;

/** One DatabaseColumnValue: a column (name or one-based number) mapped to an expression or a location. */
export function columnValue(column: string, data: string, over: Partial<{ format: string; writeNull: boolean; direction: number; type: number; size: number }> = {}): PropertyObject {
  const c = container('[0]', [
    str('ColumnName', column), str('Data', data), str('FormatString', over.format ?? ''), bool('WriteNull', over.writeNull ?? false),
    num('Status', 0), num('Direction', over.direction ?? PARAM_DIRECTION.In), num('Type', over.type ?? PARAM_TYPE.String), num('Size', over.size ?? 0),
  ]);
  c.typeName = 'DatabaseColumnValue';
  return c;
}

export const OPEN_DATABASE = defineStepType({
  type: 'OpenDatabase', displayName: 'Open Database', category: 'Database', editTabs: ['Data Link'],
  description: 'Opens a database connection and stores its handle in a Number variable.',
  props: () => [exprProp('ConnectionString', '""'), exprProp('DatabaseHandle', '')],
});

export const OPEN_SQL_STATEMENT = defineStepType({
  type: 'OpenSQLStatement', displayName: 'Open SQL Statement', category: 'Database', editTabs: ['SQL Statement', 'Advanced'],
  description: 'Runs or prepares an SQL statement on an open database and stores the statement handle.',
  props: () => [
    num('PageSize', 0), num('CommandTimeout', 30), num('CacheSize', 1), num('MaxRecordsToSelect', 0),
    num('CursorType', 3), num('CursorLocation', 3), num('MarshalOptions', 0), num('LockType', 3), num('CommandType', 1),
    exprProp('DatabaseHandle', ''), exprProp('StatementHandle', ''), exprProp('SQLStatement', '""'),
    exprProp('NumberOfRecordsSelected', ''), bool('RequiresParameters', false),
  ],
});

export const CLOSE_SQL_STATEMENT = defineStepType({
  type: 'CloseSQLStatement', displayName: 'Close SQL Statement', category: 'Database', editTabs: ['Close SQL Statement'],
  description: 'Closes a statement handle from an Open SQL Statement step.',
  props: () => [exprProp('StatementHandle', '')],
});

export const CLOSE_DATABASE = defineStepType({
  type: 'CloseDatabase', displayName: 'Close Database', category: 'Database', editTabs: ['Close Database'],
  description: 'Closes a database handle from an Open Database step, and any statements still open on it.',
  props: () => [exprProp('DatabaseHandle', '')],
});

export const DATA_OPERATION = defineStepType({
  type: 'DataOperation', displayName: 'Data Operation', category: 'Database', editTabs: ['Record/Operation', 'Column/Parameter Values'],
  description: 'Fetches, reads, writes, inserts and deletes records of an open SQL statement, or executes it with parameters.',
  props: () => [
    exprProp('StatementHandle', ''), num('RecordToOperateOn', RECORD.Next), exprProp('RecordIndex', '0'), num('Operation', DATA_OP.Fetch),
    str('ColumnListSource', 'Step.ColumnList'), array('ColumnList', { kind: 'Container', typeName: 'DatabaseColumnValue' }, []), str('SQLStatement', ''),
  ],
});

export const DATABASE_TYPES = [OPEN_DATABASE, OPEN_SQL_STATEMENT, CLOSE_SQL_STATEMENT, CLOSE_DATABASE, DATA_OPERATION];
register(...DATABASE_TYPES);
