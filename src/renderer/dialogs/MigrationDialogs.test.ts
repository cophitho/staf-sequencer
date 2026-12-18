import { describe, expect, it } from 'vitest';
import { bool, num, str } from '../../shared/model/property';
import { containerType } from '../../shared/model/types';
import { parseEnumSource } from './CreateEnumTypeDialog';
import { buildDataLinkString, buildSelectSql } from './DataLinkSqlDialog';
import { diffModulePrototype } from './PrototypeDiffDialog';
import { detectTypeConflicts } from './TypeConflictDialog';

describe('TestStand migration & DB builder helpers', () => {
  it('detects version, field, and local modification conflicts in file types', () => {
    const fileTypes = [
      containerType('LimitStruct', [num('Low'), num('High')], { version: '1.0.0.0', sourceFile: 'client.seq' }),
      { ...containerType('LocalMod', [str('Tag')], { version: '1.0.0.0', sourceFile: 'client.seq' }), modifiedSinceLastVersion: true },
    ];
    const paletteTypes = [
      containerType('LimitStruct', [num('Low'), num('High'), bool('Enabled')], { version: '2.0.0.0', sourceFile: 'palette.ini' }),
    ];

    const conflicts = detectTypeConflicts(fileTypes, paletteTypes);
    expect(conflicts).toHaveLength(2);
    expect(conflicts[0]?.name).toBe('LimitStruct');
    expect(conflicts[0]?.reason).toBe('versionMismatch');
    expect(conflicts[1]?.name).toBe('LocalMod');
    expect(conflicts[1]?.reason).toBe('modifiedLocally');
  });

  it('diffs Sequence Call parameters against target sequence declaration', () => {
    const rows = diffModulePrototype(
      [
        { name: 'Voltage', valueExpr: '5.0', direction: 'in' },
        { name: 'ObsoleteParam', valueExpr: '1', direction: 'in' },
      ],
      [num('Voltage', 5), str('SerialNumber', '')],
    );

    expect(rows.find((r) => r.name === 'Voltage')?.state).toBe('unchanged');
    expect(rows.find((r) => r.name === 'SerialNumber')?.state).toBe('added');
    expect(rows.find((r) => r.name === 'ObsoleteParam')?.state).toBe('removed');
  });

  it('builds validated Data Link connection strings and SQL queries', () => {
    expect(buildDataLinkString({ dbms: 'sqlite', filePath: 'C:\\data\\prod.db' })).toBe('Provider=SQLite;Data Source=C:\\data\\prod.db');
    expect(buildDataLinkString({ dbms: 'postgres', host: 'db.local', port: '5432', database: 'qa', user: 'op', password: 'pw' })).toBe('postgres://op:pw@db.local:5432/qa');

    const sql = buildSelectSql({
      table: 'UUT_RESULT',
      columns: 'ID, UUT_SERIAL_NUMBER, BAD COL!; DROP',
      whereClause: "UUT_STATUS = 'Failed'",
      orderBy: 'START_DATE_TIME DESC',
      limit: 50,
    });
    expect(sql).toBe("SELECT ID, UUT_SERIAL_NUMBER FROM UUT_RESULT WHERE UUT_STATUS = 'Failed' ORDER BY START_DATE_TIME DESC LIMIT 50;");
  });

  it('parses C#, C/C++ typedef enum, and Python Enum source code', () => {
    expect(parseEnumSource('enum Mode { Idle = 0, Run, Error = 9 }')).toEqual({
      name: 'Mode',
      members: [{ name: 'Idle', value: 0 }, { name: 'Run', value: 1 }, { name: 'Error', value: 9 }],
    });
    expect(parseEnumSource('typedef enum { OFF = 0, ON = 1 } PowerState;')).toEqual({
      name: 'PowerState',
      members: [{ name: 'OFF', value: 0 }, { name: 'ON', value: 1 }],
    });
    expect(parseEnumSource('class Status(Enum):\n    PASS = 1\n    FAIL = 2\n')).toEqual({
      name: 'Status',
      members: [{ name: 'PASS', value: 1 }, { name: 'FAIL', value: 2 }],
    });
  });
});
