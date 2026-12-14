// One test per NI Property Loader example (NI docs: steps/um/pl-step-type-*.txt,
// property-loader-step-type-loading-limits-db.txt) plus the legacy block format and the export tool.
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SequenceFileDoc, StepDoc } from '../../shared/model/doc';
import { array, bool, container, num, resolve, setValue, str, type PropertyObject } from '../../shared/model/property';
import { LEGACY_PROPERTY_LOADER, PROPERTY_LOADER, plSource, propertyMapping } from '../../shared/steps/builtins/propertyloader';
import { NUMERIC_LIMIT_TEST, STRING_VALUE_TEST } from '../../shared/steps/builtins/tests';
import { OPEN_DATABASE, OPEN_SQL_STATEMENT } from '../../shared/steps/builtins/database';
import { databaseBehaviors } from './database';
import { openConnection } from '../db/drivers';
import { groupsToRows, parseGroups, rowsToText, writeRows } from './plformat';
import { applyGroups, exportGroup, exportToFile, importFromSources, propertyLoaderBehaviors, targetOfFile } from './propertyloader';
import { fakeExec, runBehavior } from './testing';

/** An expression string literal for `s`. Windows paths have backslashes, which the expression language reads as escapes. */
const lit = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const B = (t: string) => propertyLoaderBehaviors.find((b) => b.type === t)!;
const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'sq-pl-'));

function bench() {
  const voltage = NUMERIC_LIMIT_TEST.create('Voltage Test');
  const temp = NUMERIC_LIMIT_TEST.create('Temperature Test');
  const self = STRING_VALUE_TEST.create('Self Test Output');
  const file = {
    path: '/bench/Limits.seq', format: 'new', fileGlobals: container('FileGlobals', [num('Count'), str('Lot', '')]),
    sequences: [
      { name: 'MainSequence', kind: 'Normal', parameters: container('Parameters'), locals: container('Locals', [num('Count'), str('LimitFileToLoad')]), setup: [], main: [voltage, temp, self], cleanup: [], props: container('Props') },
      { name: 'Other', kind: 'Normal', parameters: container('Parameters'), locals: container('Locals', [num('Count')]), setup: [], main: [NUMERIC_LIMIT_TEST.create('Voltage Test')], cleanup: [], props: container('Props') },
    ],
    types: [], modelOption: {}, props: container('File'),
  } as unknown as SequenceFileDoc;
  const station = container('StationGlobals', [bool('Power_On', true)]);
  return { voltage, temp, self, file, station };
}
const lim = (s: StepDoc) => [resolve(s.props, 'Limits.Low')!.value, resolve(s.props, 'Limits.High')!.value];

function loaderStep(sources: PropertyObject[], values: Record<string, string | number | boolean> = {}): StepDoc {
  const s = PROPERTY_LOADER.create();
  const arr = resolve(s.props, 'Sources')!;
  arr.elements = sources.map((x, i) => ({ ...x, name: `[${i}]` }));
  arr.upperBounds = [sources.length - 1];
  for (const [k, v] of Object.entries(values)) setValue(s.props, k, v);
  return s;
}
function exec(step: StepDoc, b: ReturnType<typeof bench>, locals: PropertyObject[] = []) {
  const main = b.file.sequences[0];
  main.locals.fields!.push(...locals);
  return fakeExec(step, {
    locals: main.locals.fields, fileGlobals: b.file.fileGlobals.fields, stationGlobals: b.station.fields,
    services: { currentFile: b.file, currentSequence: 'MainSequence' },
  });
}

const limitsFile = (low: number, high: number) => rowsToText([
  ['Exported limits'],
  ['<PropertyGroup Name="Limits" ID="1" Description="Revision limits">'],
  ['<Sequence>', '<Category>', '<PropertyLookup>', '<Value>'],
  ['MainSequence', 'Voltage Test', 'Limits.Low', String(low)],
  ['MainSequence', 'Voltage Test', 'Limits.High', String(high)],
  ['', 'Self Test Output', 'Limits.String', '"SYS OK"'],
  ['MainSequence', '{Locals}', 'Count', '3'],
  ['', '{FileGlobals}', 'Count', '7'],
  ['', '{StationGlobals}', 'Power_On', 'False'],
  ['</PropertyGroup>'],
], '\t');

describe('Property Loader', () => {
  it('loading limits from two different text files (chosen at run time)', async () => {
    const dir = tmp();
    writeFileSync(path.join(dir, 'RevisionALimits.txt'), limitsFile(4.5, 5.5));
    writeFileSync(path.join(dir, 'RevisionBLimits.txt'), limitsFile(4.9, 5.1));
    for (const [file, want] of [['RevisionALimits.txt', [4.5, 5.5]], ['RevisionBLimits.txt', [4.9, 5.1]]] as const) {
      const b = bench();
      const sx = exec(loaderStep([plSource('Locals.LimitFileToLoad')]), b);
      resolve(sx.ctx, 'Locals.LimitFileToLoad')!.value = path.join(dir, file);
      await runBehavior(B('NI_PropertyLoader'), sx);
      expect(lim(b.voltage)).toEqual(want);
      expect(resolve(b.self.props, 'Limits.String')!.value).toBe('SYS OK');
      expect(resolve(sx.ctx, 'Locals.Count')!.value).toBe(3);
      expect(resolve(sx.ctx, 'FileGlobals.Count')!.value).toBe(7);
      expect(resolve(sx.ctx, 'StationGlobals.Power_On')!.value).toBe(false);
      expect(resolve(sx.stepProps, 'Result.NumPropertiesRead')!.value).toBe(6);
      expect(resolve(sx.stepProps, 'Result.NumPropertiesApplied')!.value).toBe(6);
      // <Current Sequence>: the Other sequence's step of the same name is untouched.
      expect(lim(b.file.sequences[1].main[0])).toEqual(lim(NUMERIC_LIMIT_TEST.create()));
    }
  });

  it('loading limits from an Excel workbook', async () => {
    const dir = tmp();
    const f = path.join(dir, 'Limits.xlsx');
    await writeRows(f, [
      ['<PropertyGroup Name="Limits">'], ['<Sequence>', '<Category>', '<PropertyLookup>', '<Value>'],
      ['MainSequence', 'Temperature Test', 'Limits.Low', '20'], ['MainSequence', 'Temperature Test', 'Limits.High', '85'], ['</PropertyGroup>'],
    ]);
    const b = bench();
    await runBehavior(B('NI_PropertyLoader'), exec(loaderStep([plSource(lit(`${f}`))]), b));
    expect(lim(b.temp)).toEqual([20, 85]);
  });

  it('loading limits from a file containing aliases', async () => {
    const dir = tmp();
    writeFileSync(path.join(dir, 'AliasNames.pla'), `<?xml version="1.0" encoding="utf-8"?>
<AliasItems xmlns:ts="www.ni.com/TestStand ">
<AliasItem AliasName="Supply Low" PropertyLookup="Sequence[MainSequence].Step[Voltage Test].Limits.Low" />
<AliasItem AliasName="Supply High" PropertyLookup="Sequence[MainSequence].Step[Voltage Test].Limits.High" />
<AliasItem AliasName="Lot" PropertyLookup="FileGlobals.Lot" />
</AliasItems>`);
    writeFileSync(path.join(dir, 'Aliased.csv'), rowsToText([
      ['<PropertyGroup Name="Limits">'], ['<Sequence>', '<Category>', '<AliasName>', '<Value>'],
      ['', '', 'Supply Low', '3.1'], ['', '', 'Supply High', '3.5'], ['', '', 'Lot', 'L-42'], ['', '', 'Unknown Alias', '1'], ['</PropertyGroup>'],
    ], ','));
    const b = bench();
    const sx = exec(loaderStep([plSource(lit(`${path.join(dir, 'Aliased.csv')}`), { alias: lit(`${path.join(dir, 'AliasNames.pla')}`) })]), b);
    await runBehavior(B('NI_PropertyLoader'), sx);
    expect(lim(b.voltage)).toEqual([3.1, 3.5]);
    expect(resolve(sx.ctx, 'FileGlobals.Lot')!.value).toBe('L-42');
    expect([resolve(sx.stepProps, 'Result.NumPropertiesRead')!.value, resolve(sx.stepProps, 'Result.NumPropertiesApplied')!.value]).toEqual([4, 3]);
  });

  it('loading limits from multiple sources: the last source wins; group selection', async () => {
    const dir = tmp();
    const generic = path.join(dir, 'GenericLimits.txt');
    const special = path.join(dir, 'SpecializedLimits.txt');
    writeFileSync(generic, rowsToText([
      ['<PropertyGroup Name="Generic">'], ['<Category>', '<PropertyLookup>', '<Value>'],
      ['Voltage Test', 'Limits.Low', '1'], ['Voltage Test', 'Limits.High', '9'], ['Temperature Test', 'Limits.High', '70'], ['</PropertyGroup>'],
    ], '\t'));
    writeFileSync(special, rowsToText([
      ['<PropertyGroup Name="Special">'], ['<Category>', '<PropertyLookup>', '<Value>'], ['Voltage Test', 'Limits.High', '6'], ['</PropertyGroup>'],
      ['<PropertyGroup Name="Ignored">'], ['<Category>', '<PropertyLookup>', '<Value>'], ['Voltage Test', 'Limits.Low', '100'], ['</PropertyGroup>'],
    ], '\t'));
    const b = bench();
    await runBehavior(B('NI_PropertyLoader'), exec(loaderStep([plSource(lit(`${generic}`)), plSource(lit(`${special}`), { importAll: false, groups: 'Special' })]), b));
    expect(lim(b.voltage)).toEqual([1, 6]);
    expect(resolve(b.temp.props, 'Limits.High')!.value).toBe(70);
  });

  it('loading limits from a database (GROUP_DESC and PROPERTIES tables)', async () => {
    const dbFile = path.join(tmp(), 'limits.db');
    const conn = await openConnection(`sqlite:${dbFile}`);
    await conn.query('CREATE TABLE GROUP_DESC (GROUP_ID TEXT, NAME TEXT, DESCRIPTION TEXT)');
    await conn.query('CREATE TABLE PROPERTIES (ID INTEGER, GROUP_ID TEXT, SEQUENCE_FILE_NAME TEXT, SEQUENCE_NAME TEXT, CATEGORY TEXT, PROPERTY_LOOKUP TEXT, VALUE TEXT)');
    await conn.query("INSERT INTO GROUP_DESC VALUES ('g1', 'Limits', '')");
    const rows = [[1, 'Limits.Low', '2.2', 'Voltage Test'], [2, 'Limits.High', '2.8', 'Voltage Test'], [3, 'Count', '11', '{Locals}'], [4, 'Limits.Low', '-99', 'Voltage Test']];
    for (const [id, lookup, value, cat] of rows) {
      await conn.query('INSERT INTO PROPERTIES VALUES (?, ?, ?, ?, ?, ?, ?)', [id, 'g1', id === 4 ? 'OtherFile.seq' : 'Limits.seq', 'MainSequence', cat, lookup, value]);
    }
    await conn.close();
    const b = bench();
    const sx = exec(loaderStep([plSource(lit(`sqlite:${dbFile}`), { type: 'Database' })]), b);
    await runBehavior(B('NI_PropertyLoader'), sx);
    expect(lim(b.voltage)).toEqual([2.2, 2.8]); // the row for another sequence file is not loaded
    expect(resolve(sx.ctx, 'Locals.Count')!.value).toBe(11);
  });

  it('missing destination properties: ignored, an error, or created', async () => {
    const dir = tmp();
    const f = path.join(dir, 'x.csv');
    writeFileSync(f, rowsToText([['<PropertyGroup Name="G">'], ['<Category>', '<PropertyLookup>', '<Value>'], ['{Locals}', 'NewLimit', '1.25'], ['</PropertyGroup>']], ','));
    const b1 = bench();
    const sx1 = exec(loaderStep([plSource(lit(`${f}`))], { WhenNotInDestination: 'Error' }), b1);
    await expect(runBehavior(B('NI_PropertyLoader'), sx1)).rejects.toThrow(/does not exist/);
    const b2 = bench();
    const sx2 = exec(loaderStep([plSource(lit(`${f}`))], { WhenNotInDestination: 'Create' }), b2);
    await runBehavior(B('NI_PropertyLoader'), sx2);
    expect(resolve(sx2.ctx, 'Locals.NewLimit')!.value).toBe(1.25);
  });
});

describe('Import/Export Properties tool core', () => {
  it('export then import round-trips scalars, containers, nested containers and arrays', async () => {
    const b = bench();
    const main = b.file.sequences[0];
    main.locals.fields!.push(
      container('Point', [num('X', 1.5), str('Name', 'a, "b"'), container('Sub', [bool('On', true)])]),
      array('Arr', { kind: 'Number' }, [num('[0]', 1), num('[1]', 2), num('[2]', 3)]),
    );
    setValue(b.voltage.props, 'Limits.Low', 4.25);
    const target = targetOfFile(b.file, b.station, 'MainSequence');
    const g = exportGroup(target, 'Everything', [
      { sequence: 'MainSequence', category: 'Voltage Test', lookup: 'Limits.Low', alias: 'VLow' },
      { sequence: 'MainSequence', category: '{Locals}', lookup: 'Point' },
      { sequence: 'MainSequence', category: '{Locals}', lookup: 'Arr' },
    ]);
    const dir = tmp();
    for (const ext of ['csv', 'txt', 'xlsx']) {
      const f = path.join(dir, `export.${ext}`);
      await exportToFile(f, [g], { typeInfo: true });
      const fresh = bench();
      fresh.file.sequences[0].locals.fields!.push(
        container('Point', [num('X'), str('Name'), container('Sub', [bool('On')])]),
        array('Arr', { kind: 'Number' }, []),
      );
      const r = await importFromSources(targetOfFile(fresh.file, fresh.station, 'MainSequence'), [{ type: 'File', location: f, aliasLocation: path.join(dir, `export.pla`) }]);
      const L = fresh.file.sequences[0].locals;
      expect(lim(fresh.voltage)[0]).toBe(4.25);
      expect(resolve(L, 'Point.X')!.value).toBe(1.5);
      expect(resolve(L, 'Point.Name')!.value).toBe('a, "b"');
      expect(resolve(L, 'Point.Sub.On')!.value).toBe(true);
      expect(resolve(L, 'Arr')!.elements!.map((e) => e.value)).toEqual([1, 2, 3]);
      expect(r.applied).toBe(r.read);
    }
    // Parsing the written rows gives back the same entries.
    expect(parseGroups(groupsToRows([g])).flatMap((x) => x.entries.map((e) => e.value.kind))).toEqual(['scalar', 'container', 'container', 'array']);
  });

  it('step identifiers by id and "Name (Id)"', () => {
    const b = bench();
    const target = targetOfFile(b.file, b.station, 'MainSequence');
    const groups = parseGroups([
      ['<PropertyGroup Name="G">'], ['<Category>', '<PropertyLookup>', '<Value>'],
      [`Voltage Test (${b.voltage.id})`, 'Limits.High', '12'], ['</PropertyGroup>'],
    ]);
    const r = applyGroups(target, groups, { stepIdentifier: 'Step.Name + " (" + Step.TS.Id + ")"' });
    expect(r.applied).toBe(1);
    expect(lim(b.voltage)[1]).toBe(12);
  });
});

describe('Legacy Property Loader', () => {
  it('loads the documented legacy block (steps, Locals, FileGlobals, StationGlobals between markers)', async () => {
    const dir = tmp();
    const f = path.join(dir, 'limits.txt');
    writeFileSync(f, rowsToText([
      ['ignored before the marker'],
      ['Start Marker', '', '', ''], ['', '', '', ''],
      ['<Step Name>', 'Limits.Low', 'Limits.High', 'Limits.String'],
      ['Voltage Test', '9.0', '11.0', ''], ['Temperature Test', '8.5', '9.5', ''], ['Self Test Output', '', '', '"SYS OK"'],
      ['', '', '', ''], ['<Locals>', '', 'Variable Value', ''], ['Count', '', '100', ''],
      ['', '', '', ''], ['<FileGlobals>', '', 'Variable Value', ''], ['Count', '', '99', ''],
      ['', '', '', ''], ['<StationGlobals>', '', 'Variable Value', ''], ['Power_On', '', 'False', ''],
      ['', '', '', ''], ['End Marker', '', '', ''], ['Voltage Test', '0', '0', ''],
    ], '\t'));
    const b = bench();
    const s = LEGACY_PROPERTY_LOADER.create();
    setValue(s.props, 'File.Path', f);
    const sx = exec(s, b);
    await runBehavior(B('PropertyLoader'), sx);
    expect(lim(b.voltage)).toEqual([9, 11]);
    expect(lim(b.temp)).toEqual([8.5, 9.5]);
    expect(resolve(b.self.props, 'Limits.String')!.value).toBe('SYS OK');
    expect(resolve(sx.ctx, 'Locals.Count')!.value).toBe(100);
    expect(resolve(sx.ctx, 'FileGlobals.Count')!.value).toBe(99);
    expect(resolve(sx.ctx, 'StationGlobals.Power_On')!.value).toBe(false);
    expect(resolve(sx.stepProps, 'Result.NumPropertiesApplied')!.value).toBe(8);

    const missing = LEGACY_PROPERTY_LOADER.create();
    setValue(missing.props, 'File.Path', f);
    setValue(missing.props, 'File.StartMarkerExpr', '"<SEQUENCE> limits"');
    await expect(runBehavior(B('PropertyLoader'), exec(missing, bench()))).rejects.toThrow(/MainSequence limits/);
  });

  it('loads from a database statement with property mappings and a column filter', async () => {
    const dbFile = path.join(tmp(), 'legacy.db');
    const conn = await openConnection(`sqlite:${dbFile}`);
    await conn.query('CREATE TABLE LIMITS (STEP_NAME TEXT, PRODUCT TEXT, LOW REAL, HIGH REAL)');
    await conn.query("INSERT INTO LIMITS VALUES ('Voltage Test', 'A', 1, 2), ('Voltage Test', 'B', 3, 4), ('Temperature Test', 'B', 5, 6)");
    await conn.close();
    const b = bench();
    const sessions = new Map<string, unknown>();
    const locals = [num('Db'), num('Stmt')];
    b.file.sequences[0].locals.fields!.push(...locals);
    const base = { sessions, locals: b.file.sequences[0].locals.fields, services: { currentFile: b.file, currentSequence: 'MainSequence' } };
    const D = (t: string) => databaseBehaviors.find((x) => x.type === t)!;
    const od = OPEN_DATABASE.create(); setValue(od.props, 'ConnectionString', lit(`sqlite:${dbFile}`)); setValue(od.props, 'DatabaseHandle', 'Locals.Db');
    await runBehavior(D('OpenDatabase'), fakeExec(od, base));
    const os_ = OPEN_SQL_STATEMENT.create(); setValue(os_.props, 'DatabaseHandle', 'Locals.Db'); setValue(os_.props, 'StatementHandle', 'Locals.Stmt'); setValue(os_.props, 'SQLStatement', '"SELECT * FROM LIMITS"');
    await runBehavior(D('OpenSQLStatement'), fakeExec(os_, base));

    const s = LEGACY_PROPERTY_LOADER.create();
    setValue(s.props, 'DataSourceType', 3);
    setValue(s.props, 'Database.SQLStatementHandle', 'Locals.Stmt');
    const pl = resolve(s.props, 'PropertiesList')!;
    pl.elements = [propertyMapping('Limits.Low', 'LOW'), propertyMapping('Limits.High', 'HIGH')].map((e, i) => ({ ...e, name: `[${i}]` }));
    const cl = resolve(s.props, 'ColumnList')!;
    cl.elements = [container('[0]', [str('ColumnName', 'PRODUCT'), str('Data', '"B"')])];
    const sx = fakeExec(s, base);
    await runBehavior(B('PropertyLoader'), sx);
    expect(lim(b.voltage)).toEqual([3, 4]);
    expect(lim(b.temp)).toEqual([5, 6]);
    expect(resolve(sx.stepProps, 'Result.NumPropertiesRead')!.value).toBe(4);
  });
});
