// Property Loader, Legacy Property Loader, and the Import/Export Properties tool core (Task 17).
// The core works on a LoadTarget (station globals, file globals, sequences with locals, parameters and
// steps), so the step applies values to the run-time copies and the tool applies them to an open file.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { SequenceFileDoc, StepDoc } from '../../shared/model/doc';
import { field, resolve, setField, str, num, bool, assign, type PropertyObject } from '../../shared/model/property';
import type { StepBehavior, StepExec } from '../contracts';
import { openConnection } from '../db/drivers';
import type { DbValue } from '../db/types';
import {
  formatOf, groupsToRows, parseGroups, textToRows, parseLegacyBlock, readAliasFile, readRows, splitFullLookup, writeAliasFile, writeRows,
  type PlEntry, type PlGroup, type PlValue,
} from './plformat';
import { dbHandles } from './database';
import { StepRuntimeError, evalBool, evalStr, plainScalar, setStepValue, stepBool, stepNum, stepProp, stepStr } from './util';

// ---- targets ------------------------------------------------------------------------------------

export interface TargetSequence { name: string; locals?: PropertyObject; parameters?: PropertyObject; steps: StepDoc[]; attributes?: PropertyObject }
export interface LoadTarget {
  stationGlobals: PropertyObject;
  fileGlobals?: PropertyObject;
  fileAttributes?: PropertyObject;
  sequences: TargetSequence[];
  /** Sequence that `<Current Sequence>` and blank sequence names mean for Locals and Parameters. */
  current?: string;
  fileName?: string;
}

const allSteps = (s: { setup: StepDoc[]; main: StepDoc[]; cleanup: StepDoc[] }) => [...s.setup, ...s.main, ...s.cleanup];

/** A target over a sequence file document (the Import/Export tool, or a step targeting another file). */
export function targetOfFile(file: SequenceFileDoc, stationGlobals: PropertyObject, current?: string): LoadTarget {
  return {
    stationGlobals,
    fileGlobals: file.fileGlobals,
    fileAttributes: file.props,
    sequences: file.sequences.map((s) => ({ name: s.name, locals: s.locals, parameters: s.parameters, steps: allSteps(s), attributes: s.props })),
    current,
    fileName: file.path ? path.basename(file.path) : undefined,
  };
}

/** The running step's target: run-time copies, with the current sequence's live Locals and Parameters. */
export function targetOfExec(sx: StepExec): LoadTarget {
  const stationGlobals = field(sx.ctx, 'StationGlobals') ?? sx.services.station.stationGlobals;
  const current = sx.services.currentSequence;
  const file = sx.services.currentFile;
  const t = file ? targetOfFile(file, stationGlobals, current) : { stationGlobals, sequences: [] as TargetSequence[], current };
  t.fileGlobals = field(sx.ctx, 'FileGlobals') ?? t.fileGlobals;
  const name = current ?? t.sequences[0]?.name ?? 'MainSequence';
  t.current = name;
  let cur = t.sequences.find((s) => s.name === name);
  if (!cur) { cur = { name, steps: sx.flow?.steps ?? [] }; t.sequences.push(cur); }
  cur.locals = field(sx.ctx, 'Locals') ?? cur.locals;
  cur.parameters = field(sx.ctx, 'Parameters') ?? cur.parameters;
  if (!cur.steps.length && sx.flow) cur.steps = sx.flow.steps;
  return t;
}

// ---- applying values ----------------------------------------------------------------------------

export interface ImportOptions {
  /** '<Current Sequence>', '<All Sequences>', or a sequence name. */
  targetSequence?: string;
  whenNotInDestination?: 'Ignore' | 'Error' | 'Create';
  /** Step identifier expression: Step.Name (default), Step.TS.Id, Step.Name + " (" + Step.TS.Id + ")", "Step" + Step.TS.Id, Trim(Step.Name). */
  stepIdentifier?: string;
  decimalPoint?: string;
  aliases?: Map<string, string>;
}
export interface ImportReport { read: number; applied: number; log: string[] }

/** Identifier of a step under a step identifier expression (the common forms; others fall back to Name). */
export function stepIdentifier(step: StepDoc, expr = 'Step.Name'): string {
  const e = expr.replace(/\s+/g, ' ').trim();
  switch (e) {
    case 'Step.TS.Id': return step.id;
    case 'Step.Name + " (" + Step.TS.Id + ")"': return `${step.name} (${step.id})`;
    case 'Trim(Step.Name)': return step.name.trim();
    case '"Step" + Step.TS.Id': return `Step${step.id}`;
    default: return step.name;
  }
}

function parseScalarText(p: PropertyObject, text: string, decimal: string): string | number | boolean | bigint {
  const t = text.trim();
  if (p.kind === 'Number') {
    const norm = decimal !== '.' ? t.split(decimal).join('.') : t;
    if (p.numRep && p.numRep !== 'Double') return norm;
    if (/^[+-]?inf(inity)?$/i.test(norm)) return norm.startsWith('-') ? -Infinity : Infinity;
    if (/^nan$/i.test(norm)) return NaN;
    const n = Number(norm);
    if (norm === '' || Number.isNaN(n)) throw new Error(`"${text}" is not a number`);
    return n;
  }
  if (p.kind === 'Boolean') {
    if (/^(true|1|yes)$/i.test(t)) return true;
    if (/^(false|0|no|)$/i.test(t)) return false;
    throw new Error(`"${text}" is not a Boolean`);
  }
  // Strings may be written quoted, as TestStand exports them.
  return /^".*"$/s.test(t) ? t.slice(1, -1).replace(/""/g, '"') : text;
}

function guessProp(name: string, text: string, typeInfo?: string): PropertyObject {
  const t = (typeInfo ?? '').toLowerCase();
  if (t.startsWith('number') || (!t && /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text.trim()))) return num(name, Number(text));
  if (t.startsWith('boolean') || (!t && /^(true|false)$/i.test(text.trim()))) return bool(name, /^true$/i.test(text.trim()));
  return str(name, /^".*"$/s.test(text.trim()) ? text.trim().slice(1, -1) : text);
}

class Applier {
  report: ImportReport = { read: 0, applied: 0, log: [] };
  constructor(readonly target: LoadTarget, readonly opts: ImportOptions) {}

  private sequences(name: string): TargetSequence[] {
    const sel = this.opts.targetSequence ?? '<Current Sequence>';
    let list = sel === '<All Sequences>' ? this.target.sequences
      : this.target.sequences.filter((s) => s.name === (sel === '<Current Sequence>' ? this.target.current : sel));
    if (name) list = list.filter((s) => s.name === name);
    return list;
  }

  /** The containers an entry's category points at. */
  roots(e: { sequence: string; category: string }): { root: PropertyObject; where: string }[] {
    const c = e.category.trim();
    switch (c.toLowerCase()) {
      case '{stationglobals}': return [{ root: this.target.stationGlobals, where: 'StationGlobals' }];
      case '{fileglobals}': return this.target.fileGlobals ? [{ root: this.target.fileGlobals, where: 'FileGlobals' }] : [];
      case '{locals}': return this.sequences(e.sequence).filter((s) => s.locals).map((s) => ({ root: s.locals!, where: `${s.name}.Locals` }));
      case '{parameters}': return this.sequences(e.sequence).filter((s) => s.parameters).map((s) => ({ root: s.parameters!, where: `${s.name}.Parameters` }));
      case '{attributes}': return this.sequences(e.sequence).filter((s) => s.attributes).map((s) => ({ root: s.attributes!, where: `${s.name} attributes` }));
    }
    const out: { root: PropertyObject; where: string }[] = [];
    for (const s of this.sequences(e.sequence)) {
      const hits = s.steps.filter((st) => stepIdentifier(st, this.opts.stepIdentifier) === c || st.id === c);
      if (hits.length > 1 && hits.every((h) => h.id !== c)) throw new StepRuntimeError(`More than one step in ${s.name} is identified as "${c}". Choose a step identifier that is unique.`);
      for (const h of hits) out.push({ root: h.props, where: `${s.name}.${h.name}` });
    }
    return out;
  }

  private missing(where: string, lookup: string, root: PropertyObject, text: string | undefined, typeInfo?: string): void {
    const mode = this.opts.whenNotInDestination ?? 'Ignore';
    if (mode === 'Error') throw new StepRuntimeError(`The property ${where}.${lookup} does not exist.`, -17306);
    if (mode === 'Create' && text !== undefined) {
      setField(root, lookup, guessProp(lookup, text, typeInfo));
      this.report.applied++;
      this.report.log.push(`Created ${where}.${lookup} = ${text}`);
      return;
    }
    this.report.log.push(`Not applied: ${where}.${lookup} does not exist`);
  }

  private setScalar(root: PropertyObject, where: string, lookup: string, text: string, typeInfo?: string): void {
    this.report.read++;
    let p: PropertyObject | undefined;
    try { p = resolve(root, lookup); } catch { p = undefined; }
    if (!p) { this.missing(where, lookup, root, text, typeInfo); return; }
    if (p.kind === 'Container' || p.kind === 'Array') { this.report.log.push(`Not applied: ${where}.${lookup} is a ${p.kind}`); return; }
    try {
      assign(p, parseScalarText(p, text, this.opts.decimalPoint ?? '.') as never);
      this.report.applied++;
      this.report.log.push(`${where}.${lookup} = ${text}`);
    } catch (e) {
      throw new StepRuntimeError(`Cannot load ${where}.${lookup}: ${(e as Error).message}.`);
    }
  }

  private setArray(root: PropertyObject, where: string, lookup: string, v: Extract<PlValue, { kind: 'array' }>): void {
    let arr: PropertyObject | undefined;
    try { arr = resolve(root, lookup); } catch { arr = undefined; }
    if (!arr || arr.kind !== 'Array') {
      this.report.read += v.elements.length;
      this.missing(where, lookup, root, undefined);
      return;
    }
    const dims = (arr.lowerBounds ?? [0]).length;
    if (dims === 1) {
      // One-dimensional arrays take the size of the source.
      const idx = v.elements.map((e) => Number(/^\[(-?\d+)\]$/.exec(e.index.trim())?.[1] ?? NaN));
      const lo = arr.lowerBounds?.[0] ?? 0;
      const hi = Math.max(lo - 1, ...idx.filter((i) => Number.isFinite(i)));
      const kind = arr.elementType?.kind ?? 'String';
      const els = arr.elements ?? [];
      for (let i = lo; i <= hi; i++) {
        if (!els[i - lo]) els[i - lo] = kind === 'Number' ? num(`[${i}]`, 0, arr.elementType?.numRep) : kind === 'Boolean' ? bool(`[${i}]`) : str(`[${i}]`);
      }
      els.length = hi - lo + 1;
      arr.elements = els;
      arr.upperBounds = [hi];
    }
    for (const e of v.elements) this.setScalar(arr, `${where}.${lookup}`, e.index.trim(), e.text);
  }

  apply(e: PlEntry): void {
    let entry = e;
    if (e.alias !== undefined) {
      const full = this.opts.aliases?.get(e.alias);
      const parts = full ? splitFullLookup(full) : undefined;
      if (!parts) { this.report.read++; this.report.log.push(`Not applied: alias "${e.alias}" is not defined in the alias file`); return; }
      entry = { ...e, ...parts, alias: undefined };
    }
    const lookup = entry.lookup ?? '';
    const roots = this.roots(entry);
    if (!roots.length) {
      this.report.read += entry.value.kind === 'scalar' ? 1 : entry.value.kind === 'container' ? entry.value.fields.length : entry.value.elements.length;
      this.report.log.push(`Not applied: no target for ${entry.sequence ? `${entry.sequence} ` : ''}${entry.category} ${lookup}`);
      return;
    }
    for (const { root, where } of roots) {
      if (entry.value.kind === 'scalar') this.setScalar(root, where, lookup, entry.value.text, entry.typeInfo);
      else if (entry.value.kind === 'container') {
        const v = entry.value;
        let base: PropertyObject | undefined;
        try { base = resolve(root, lookup); } catch { base = undefined; }
        if (!base && this.opts.whenNotInDestination === 'Create') { setField(root, lookup, { name: lookup, kind: 'Container', fields: [], flags: 0 }); base = resolve(root, lookup); }
        if (!base) { this.report.read += v.fields.length; this.missing(where, lookup, root, undefined); continue; }
        v.fields.forEach((f, i) => this.setScalar(base!, `${where}.${lookup}`, f, v.values[i] ?? ''));
      } else this.setArray(root, where, lookup, entry.value);
    }
  }
}

/** Applies parsed groups to a target. Later entries win, so a later source overrides an earlier one. */
export function applyGroups(target: LoadTarget, groups: PlGroup[], opts: ImportOptions = {}): ImportReport {
  const a = new Applier(target, opts);
  for (const g of groups) for (const e of g.entries) a.apply(e);
  return a.report;
}

// ---- sources ------------------------------------------------------------------------------------

export interface PlSourceSpec {
  type: 'File' | 'Database';
  /** File path, or a connection string for a database source. */
  location: string;
  sheet?: string;
  /** .pla file, or the alias table name for a database source. */
  aliasLocation?: string;
  importAll?: boolean;
  groups?: string[];
  /** Keeps a group when it returns true; gets the group name and id. */
  groupFilter?: (name: string, id: string) => boolean;
}

/** Reads the groups of a database source (GROUP_DESC, PROPERTIES and optionally ALIAS tables). */
export async function readDatabaseGroups(connectionString: string, aliasTable?: string, fileName?: string): Promise<{ groups: PlGroup[]; aliases: Map<string, string> }> {
  const conn = await openConnection(connectionString, { timeoutMs: 15000 });
  try {
    const groupsRs = await conn.query('SELECT GROUP_ID, NAME, DESCRIPTION FROM GROUP_DESC');
    const propsRs = await conn.query('SELECT ID, GROUP_ID, SEQUENCE_FILE_NAME, SEQUENCE_NAME, CATEGORY, PROPERTY_LOOKUP, VALUE FROM PROPERTIES ORDER BY ID');
    const s = (v: DbValue | undefined) => (v === null || v === undefined ? '' : String(v));
    const groups = new Map<string, PlGroup>();
    for (const r of groupsRs.rows) groups.set(s(r[0]), { id: s(r[0]), name: s(r[1]), description: s(r[2]), entries: [] });
    for (const r of propsRs.rows) {
      const fileCol = s(r[2]);
      if (fileName && fileCol && fileCol.toLowerCase() !== fileName.toLowerCase()) continue;
      const g = groups.get(s(r[1]));
      if (!g) continue;
      const key = s(r[5]);
      const alias = /^<.*>$/.test(key.trim()) ? key.trim().slice(1, -1) : undefined;
      g.entries.push({ sequence: s(r[3]), category: s(r[4]), lookup: alias ? undefined : key, alias, value: { kind: 'scalar', text: s(r[6]) } });
    }
    const aliases = new Map<string, string>();
    if (aliasTable) {
      if (!/^[\w.$]+$/.test(aliasTable)) throw new StepRuntimeError(`"${aliasTable}" is not a valid alias table name.`);
      const al = await conn.query(`SELECT ALIAS_NAME, PROPERTY_LOOKUP FROM ${aliasTable}`);
      for (const r of al.rows) aliases.set(s(r[0]), s(r[1]));
    }
    return { groups: [...groups.values()], aliases };
  } finally {
    await conn.close();
  }
}

/** Imports from sources in order (later sources override earlier ones): the step and the tool share this. */
export async function importFromSources(target: LoadTarget, sources: PlSourceSpec[], opts: ImportOptions = {}): Promise<ImportReport> {
  const total: ImportReport = { read: 0, applied: 0, log: [] };
  for (const src of sources) {
    let groups: PlGroup[];
    let aliases = opts.aliases ?? new Map<string, string>();
    if (src.type === 'Database') {
      const db = await readDatabaseGroups(src.location, src.aliasLocation || undefined, target.fileName);
      groups = db.groups;
      if (db.aliases.size) aliases = db.aliases;
    } else {
      groups = parseGroups(await readRows(src.location, src.sheet || undefined));
      if (src.aliasLocation) aliases = readAliasFile(src.aliasLocation);
    }
    if (src.importAll === false && src.groups?.length) groups = groups.filter((g) => src.groups!.some((n) => n.toLowerCase() === g.name.toLowerCase()));
    if (src.groupFilter) groups = groups.filter((g) => src.groupFilter!(g.name, g.id));
    const r = applyGroups(target, groups, { ...opts, aliases });
    total.read += r.read; total.applied += r.applied; total.log.push(...r.log);
  }
  return total;
}

// ---- export (Import/Export Properties tool) -----------------------------------------------------

export interface ExportPick { sequence: string; category: string; lookup: string; alias?: string }

function scalarText(p: PropertyObject): string {
  const v = plainScalar(p);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  return v === null || v === undefined ? '' : String(v);
}
function typeName(p: PropertyObject): string {
  if (p.kind === 'Array') return `Array:${p.elementType?.kind ?? 'String'}[${(p.lowerBounds ?? [0]).map((lo, i) => `${lo}..${(p.upperBounds ?? [-1])[i]}`).join('][')}]`;
  return p.kind;
}

/** Builds a property group from picked properties (each container field and array element becomes data). */
export function exportGroup(target: LoadTarget, name: string, picks: ExportPick[], opts: { id?: string; description?: string; stepIdentifier?: string } = {}): PlGroup {
  const g: PlGroup = { name, id: opts.id ?? '', description: opts.description ?? '', entries: [] };
  const a = new Applier(target, { targetSequence: '<All Sequences>', stepIdentifier: opts.stepIdentifier });
  const push = (pick: ExportPick, lookup: string, p: PropertyObject) => {
    const base = { sequence: pick.sequence, category: pick.category, lookup, alias: pick.alias && lookup === pick.lookup ? pick.alias : undefined, typeInfo: typeName(p) };
    if (p.kind === 'Container') {
      const scalars = (p.fields ?? []).filter((f) => f.kind !== 'Container' && f.kind !== 'Array');
      g.entries.push({ ...base, typeInfo: 'Container', value: { kind: 'container', fields: scalars.map((f) => f.name), values: scalars.map(scalarText) } });
      for (const f of p.fields ?? []) if (f.kind === 'Container' || f.kind === 'Array') push(pick, `${lookup}.${f.name}`, f);
    } else if (p.kind === 'Array') {
      const lo = p.lowerBounds?.[0] ?? 0;
      g.entries.push({ ...base, value: { kind: 'array', elementType: p.elementType?.kind, elements: (p.elements ?? []).map((e, i) => ({ index: `[${i + lo}]`, text: scalarText(e) })) } });
    } else g.entries.push({ ...base, value: { kind: 'scalar', text: scalarText(p) } });
  };
  for (const pick of picks) {
    const roots = a.roots(pick);
    const p = roots.length ? resolve(roots[0].root, pick.lookup) : undefined;
    if (!p) throw new StepRuntimeError(`Cannot export ${pick.category} ${pick.lookup}: the property does not exist.`);
    push(pick, pick.lookup, p);
  }
  return g;
}

/** Writes groups to a .csv, .txt or .xlsx file, and a .pla alias file when any pick has an alias. */
export async function exportToFile(file: string, groups: PlGroup[], opts: { typeInfo?: boolean; aliasFile?: string } = {}): Promise<void> {
  const aliases = new Map<string, string>();
  for (const g of groups) for (const e of g.entries) {
    if (!e.alias) continue;
    const scope = /^\{(\w+)\}$/.exec(e.category);
    const head = e.sequence ? `Sequence[${e.sequence}].` : '';
    aliases.set(e.alias, scope ? (scope[1] === 'StationGlobals' || scope[1] === 'FileGlobals' ? `${scope[1]}.${e.lookup}` : `${head}${scope[1]}.${e.lookup}`) : `${head}Step[${e.category}].${e.lookup}`);
  }
  await writeRows(file, groupsToRows(groups, { typeInfo: opts.typeInfo, aliases: aliases.size > 0 }), 'Properties');
  if (aliases.size) writeAliasFile(opts.aliasFile ?? file.replace(/\.[^.]+$/, '.pla'), aliases);
}

// ---- Property Loader step -----------------------------------------------------------------------

function resolvePath(sx: StepExec, p: string): string {
  const base = sx.services.currentFile?.path ? path.dirname(sx.services.currentFile.path) : process.cwd();
  return path.resolve(base, p);
}

const propertyLoader: StepBehavior = {
  type: 'NI_PropertyLoader',
  async run(sx) {
    const target = targetOfExec(sx);
    const tf = stepStr(sx, 'TargetFile');
    if (tf.trim() && evalStr(sx, tf)) {
      sx.services.output(`${sx.step.name}: importing into another sequence file needs the editor; values go to the running file instead.`, 'warning');
    }
    const sources: PlSourceSpec[] = (stepProp(sx, 'Sources')?.elements ?? [])
      .filter((s) => plainScalar(field(s, 'Enabled')) !== false)
      .map((s) => {
        const get = (n: string) => String(plainScalar(field(s, n)) ?? '');
        const type = get('Type') === 'Database' ? 'Database' : 'File';
        const loc = evalStr(sx, get('Location'));
        const alias = get('AliasLocation').trim() ? evalStr(sx, get('AliasLocation')) : '';
        const pre = get('GroupPrecondition').trim();
        return {
          type, location: type === 'File' ? resolvePath(sx, loc) : loc, sheet: get('Sheet'),
          aliasLocation: alias && type === 'File' ? resolvePath(sx, alias) : alias,
          importAll: plainScalar(field(s, 'ImportAll')) !== false,
          groups: get('Groups').split(',').map((x) => x.trim()).filter(Boolean),
          groupFilter: pre ? (name: string, id: string) => evalBool(sx, pre.replace(/\$\(GroupName\)/g, name).replace(/\$\(GroupId\)/g, id)) : undefined,
        } satisfies PlSourceSpec;
      });
    if (!sources.length) throw new StepRuntimeError('The Property Loader step has no enabled source.');
    for (const s of sources) if (s.type === 'File' && !['csv', 'txt', 'xlsx'].includes(formatOf(s.location))) throw new StepRuntimeError(`Unsupported source file type: ${s.location}`);
    let r: ImportReport;
    try {
      r = await importFromSources(target, sources, {
        targetSequence: stepStr(sx, 'TargetSequence', '<Current Sequence>') || '<Current Sequence>',
        whenNotInDestination: (stepStr(sx, 'WhenNotInDestination', 'Ignore') || 'Ignore') as ImportOptions['whenNotInDestination'],
        stepIdentifier: stepStr(sx, 'StepIdentifier', 'Step.Name') || 'Step.Name',
        decimalPoint: stepStr(sx, 'DecimalPoint', '.') || '.',
      });
    } catch (e) {
      if (e instanceof StepRuntimeError) throw e;
      throw new StepRuntimeError(`Property Loader: ${(e as Error).message}`);
    }
    setStepValue(sx, 'Result.NumPropertiesRead', r.read);
    setStepValue(sx, 'Result.NumPropertiesApplied', r.applied);
    const log = stepStr(sx, 'LogData', 'Summary');
    if (log === 'All') r.log.forEach((l) => sx.services.output(`${sx.step.name}: ${l}`));
    else if (log === 'Summary') sx.services.output(`${sx.step.name}: read ${r.read} values, applied ${r.applied}.`);
    sx.setStatus('Done');
  },
};

// ---- Legacy Property Loader (load only) ---------------------------------------------------------

function markers(sx: StepExec, expr: string, target: LoadTarget): string {
  if (!expr.trim()) return '';
  return evalStr(sx, expr).replace(/<FILE>/g, target.fileName ?? '').replace(/<SEQUENCE>/g, target.current ?? '');
}

const legacyPropertyLoader: StepBehavior = {
  type: 'PropertyLoader',
  async run(sx) {
    const target = targetOfExec(sx);
    const a = new Applier(target, { targetSequence: stepBool(sx, 'UseCurrentSequence', true) ? '<Current Sequence>' : stepStr(sx, 'Sequence') || '<All Sequences>', decimalPoint: stepStr(sx, 'File.DecimalPoint', '.') || '.' });
    if (stepNum(sx, 'DataSourceType', 2) === 3) await legacyDatabase(sx, a);
    else {
      const file = resolvePath(sx, stepBool(sx, 'File.UseExpr') ? evalStr(sx, stepStr(sx, 'File.FileExpr')) : stepStr(sx, 'File.Path'));
      const fmt = stepStr(sx, 'File.Format', 'Tab');
      const rows = fmt === 'Excel' || formatOf(file) === 'xlsx' ? await readRows(file) : textToRows(readFileSync(file, 'utf8'), fmt === 'Comma' ? ',' : '\t');
      const start = markers(sx, stepStr(sx, 'File.StartMarkerExpr'), target);
      const block = parseLegacyBlock(rows, {
        start, end: markers(sx, stepStr(sx, 'File.EndMarkerExpr'), target), skipPrefix: stepStr(sx, 'File.Skip') || undefined,
        columns: stepBool(sx, 'File.MapColumnsUsingFirstRow', true) ? undefined : stepStr(sx, 'File.ColumnMapping').split(',').map((c) => c.trim()).filter(Boolean),
      });
      if (!block) {
        if (stepNum(sx, 'StartMarkerMissingAction', 1) === 1) throw new StepRuntimeError(`The start marker "${start}" was not found in ${file}.`);
      } else {
        for (const s of block.steps) for (const [lookup, text] of s.values) a.apply({ sequence: '', category: s.step, lookup, value: { kind: 'scalar', text } });
        for (const v of block.variables) a.apply({ sequence: '', category: `{${v.scope}}`, lookup: v.name, value: { kind: 'scalar', text: v.text } });
      }
    }
    setStepValue(sx, 'Result.NumPropertiesRead', a.report.read);
    setStepValue(sx, 'Result.NumPropertiesApplied', a.report.applied);
    sx.setStatus('Done');
  },
};

const LEGACY_SCOPE = ['', '{Locals}', '{FileGlobals}', '{StationGlobals}'];

async function legacyDatabase(sx: StepExec, a: Applier): Promise<void> {
  const h = Math.trunc(Number(sx.evaluate(stepStr(sx, 'Database.SQLStatementHandle') || '0')));
  const st = dbHandles(sx).stmts.get(h);
  if (!st) throw new StepRuntimeError(`SQL statement handle ${h} is not open. Use an Open SQL Statement step before the Legacy Property Loader.`, -17503);
  const cols = st.rs.columns.map((c) => c.toLowerCase());
  const col = (name: string) => {
    const i = /^\d+$/.test(name) ? Number(name) - 1 : cols.indexOf(name.toLowerCase());
    if (i < 0 || i >= cols.length) throw new StepRuntimeError(`The statement has no column "${name}".`);
    return i;
  };
  const filters = (stepProp(sx, 'ColumnList')?.elements ?? []).map((f) => ({ c: col(String(plainScalar(field(f, 'ColumnName')) ?? '')), v: sx.evaluate(String(plainScalar(field(f, 'Data')) ?? '""')) }));
  const maps = (stepProp(sx, 'PropertiesList')?.elements ?? []).map((m) => ({
    name: String(plainScalar(field(m, 'PropertyName')) ?? ''), scope: Number(plainScalar(field(m, 'PropertyType')) ?? 0), c: col(String(plainScalar(field(m, 'ColumnName')) ?? '')),
  }));
  const stepCol = col(stepStr(sx, 'Database.StepNameColumn', 'STEP_NAME') || 'STEP_NAME');
  for (const row of st.rs.rows) {
    if (filters.some((f) => String(row[f.c] ?? '') !== String(f.v ?? ''))) continue;
    for (const m of maps) {
      const v = row[m.c];
      if (v === null || v === undefined) continue;
      const category = m.scope === 0 ? String(row[stepCol] ?? '') : LEGACY_SCOPE[m.scope];
      a.apply({ sequence: '', category, lookup: m.name, value: { kind: 'scalar', text: v instanceof Date ? v.toISOString() : String(v) } });
    }
  }
}

export const propertyLoaderBehaviors: StepBehavior[] = [propertyLoader, legacyPropertyLoader];
export { parseGroups, readRows, writeRows, readAliasFile, writeAliasFile };
