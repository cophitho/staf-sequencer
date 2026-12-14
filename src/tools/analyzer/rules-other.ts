// Usage, types, statistics, performance and analysis-error rules (tsa-rules-description).
import { STEP_GROUPS } from '../../shared/model/doc';
import type { SequenceFileDoc } from '../../shared/model/doc';
import { field, type PropertyObject } from '../../shared/model/property';
import { varRefs } from '../common/expr-scan';
import { calledSequence, fileExpressions, groupSteps, walkProps } from '../common/walk';
import { resolveFile } from '../common/paths';
import type { BuiltinRule } from './context';

export const RO = {
  varsUsed: 'SQ_VariablesUsed',
  seqsUsed: 'SQ_SequencesUsed',
  typeVersion: 'SQ_TypeVersions',
  enums: 'SQ_EnumValues',
  modelResults: 'SQ_ModelResultRecording',
  countSteps: 'SQ_CountSteps',
  countSeqs: 'SQ_CountSequences',
  countFiles: 'SQ_CountFiles',
  watch: 'SQ_WatchExpressions',
  internal: 'SQ_InternalError',
  openError: 'SQ_FileOpenError',
  locked: 'SQ_FileLocked',
} as const;

/** Callback and entry point sequences have their parameters fixed by the caller, so unused ones are fine. */
const FIXED_PARAMS = new Set(['Callback', 'ExecutionEntryPoint', 'ConfigurationEntryPoint']);

const varsUsed: BuiltinRule = {
  id: RO.varsUsed, name: 'Variables should be used', category: 'General', severity: 'warning',
  description: 'Delete variables and parameters you never use. Ignore this for variables code modules reach by lookup string.',
  settings: [
    { name: 'checkParameters', type: 'boolean', default: true, label: 'Check parameters' },
    { name: 'checkFileGlobals', type: 'boolean', default: true, label: 'Check file globals' },
    { name: 'ignoreNames', type: 'string', default: '', label: 'Ignore names (comma separated)' },
  ],
  checkFile(c) {
    const ignore = new Set(String(c.settings.ignoreNames ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    const exprs = fileExpressions(c.doc);
    const used = (scope: string, name: string, seq?: string): boolean => {
      const n = name.toLowerCase();
      return exprs.some((e) => (seq === undefined || e.where.sequence === seq)
        && (varRefs(e.source).some((v) => v.scope === scope && v.names[0]?.toLowerCase() === n)
          || e.source.toLowerCase().includes(`"${scope.toLowerCase()}.${n}`)));
    };
    for (const seq of c.doc.sequences) {
      for (const f of seq.locals.fields ?? []) {
        if (f.name === 'ResultList' || ignore.has(f.name.toLowerCase())) continue;
        if (!used('Locals', f.name, seq.name)) c.hit(`Locals.${f.name} is never used in ${seq.name}.`, { sequence: seq.name, property: `Locals.${f.name}` });
      }
      if (c.settings.checkParameters && !FIXED_PARAMS.has(seq.kind)) {
        for (const f of seq.parameters.fields ?? []) {
          if (ignore.has(f.name.toLowerCase())) continue;
          if (!used('Parameters', f.name, seq.name)) c.hit(`Parameters.${f.name} is never used in ${seq.name}.`, { sequence: seq.name, property: `Parameters.${f.name}` });
        }
      }
    }
    if (c.settings.checkFileGlobals) {
      for (const f of c.doc.fileGlobals.fields ?? []) {
        if (ignore.has(f.name.toLowerCase())) continue;
        if (!used('FileGlobals', f.name)) c.hit(`FileGlobals.${f.name} is never used.`, { property: `FileGlobals.${f.name}` });
      }
    }
  },
};

const seqsUsed: BuiltinRule = {
  id: RO.seqsUsed, name: 'Sequences should be used', category: 'General', severity: 'warning',
  description: 'Delete sequences nothing calls. Ignore this for sequences called by expression or from files you did not analyze.',
  settings: [{ name: 'ignoreNames', type: 'string', default: '', label: 'Ignore sequences (comma separated)' }],
  checkSystem(c) {
    const ignore = new Set(String(c.settings.ignoreNames ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    const called = new Set<string>(); // "<abs path>\0<sequence>"
    const k = (p: string, s: string) => `${p}\u0000${s.toLowerCase()}`;
    for (const f of c.files) {
      for (const seq of f.doc.sequences) {
        for (const g of STEP_GROUPS) {
          for (const s of groupSteps(seq, g)) {
            const call = calledSequence(s);
            if (call?.sequence) {
              const target = call.file ? resolveFile(call.file, f.dir, c.searchDirs) : f.path;
              if (target) called.add(k(target, call.sequence));
            }
            for (const a of [s.settings.onPass, s.settings.onFail]) if (a.kind === 'callback') called.add(k(f.path, a.sequence));
          }
        }
      }
    }
    for (const f of c.files) {
      for (const seq of f.doc.sequences) {
        if (seq.kind !== 'Normal' || seq.name === 'MainSequence' || ignore.has(seq.name.toLowerCase())) continue;
        if (!called.has(k(f.path, seq.name))) c.hit(f.path, `Sequence ${seq.name} is never called.`, { sequence: seq.name });
      }
    }
  },
};

function versionLess(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

const typeVersion: BuiltinRule = {
  id: RO.typeVersion, name: 'Types should have the correct version', category: 'General', severity: 'warning',
  description: 'Types must not carry versions that conflict with the defaults. CommonResults must be 3.1.0.100 or later.',
  checkFile(c) {
    for (const t of c.doc.types) {
      if (t.name === 'CommonResults' && versionLess(t.version, '3.1.0.100')) {
        c.hit(`CommonResults has version ${t.version}. Set it to 3.1.0.100, or higher if it has subproperties.`, { property: `Types.${t.name}` });
      }
      if (!/^\d+(\.\d+){0,3}$/.test(t.version)) c.hit(`Type ${t.name} has an invalid version "${t.version}".`, { property: `Types.${t.name}` });
    }
  },
};

const enums: BuiltinRule = {
  id: RO.enums, name: 'Enumeration values must be valid', category: 'General', severity: 'error',
  description: 'Each enumeration instance must hold a value its type defines.',
  checkFile(c) {
    const types = new Map(c.doc.types.filter((t) => t.enumValues?.length).map((t) => [t.name, t.enumValues!]));
    if (!types.size) return;
    const check = (p: PropertyObject, path: string, where: Parameters<typeof c.hit>[1]) => {
      if (p.kind !== 'Enum') return;
      const vals = types.get(p.enumType ?? p.typeName ?? '');
      if (!vals) return;
      const ok = vals.some((v) => v.value === Number(p.value) || v.name === p.value);
      if (!ok) c.hit(`${path} has value ${String(p.value)}, which ${p.enumType ?? p.typeName} does not define.`, where);
    };
    walkProps(c.doc.fileGlobals, 'FileGlobals', (p, path) => check(p, path, { property: path }));
    for (const seq of c.doc.sequences) {
      walkProps(seq.locals, 'Locals', (p, path) => check(p, path, { sequence: seq.name, property: path }));
      walkProps(seq.parameters, 'Parameters', (p, path) => check(p, path, { sequence: seq.name, property: path }));
    }
    for (const pl of c.places) walkProps(pl.step.props, 'Step', (p, path) => check(p, path, { sequence: pl.seq.name, group: pl.group, stepId: pl.step.id, stepName: pl.step.name, property: path }));
  },
};

function isModelFile(doc: SequenceFileDoc): boolean {
  const t = field(doc.props, 'Type') ?? field(doc.props, 'FileType');
  if (t && /model/i.test(String(t.value ?? ''))) return true;
  return doc.sequences.some((s) => s.kind === 'ExecutionEntryPoint' || s.kind === 'ConfigurationEntryPoint');
}

const modelResults: BuiltinRule = {
  id: RO.modelResults, name: 'Disable result recording for all process model sequences except the MainSequence callback', category: 'General', severity: 'warning',
  description: 'Result recording in process model sequences other than MainSequence can break on-the-fly reporting.',
  checkFile(c) {
    if (!isModelFile(c.doc)) return;
    for (const seq of c.doc.sequences) {
      if (seq.name === 'MainSequence') continue;
      const rr = field(seq.props, 'RecordResults');
      const on = rr ? Boolean(Number(rr.value) || rr.value === true) : false;
      if (on) c.hit(`Process model sequence ${seq.name} records results.`, { sequence: seq.name, property: 'RecordResults' });
    }
  },
};

const countSteps: BuiltinRule = {
  id: RO.countSteps, name: 'Count steps', category: 'Statistics', severity: 'info',
  description: 'Counts steps per sequence, per sequence file and for the whole analysis.',
  checkSystem(c) {
    let total = 0;
    for (const f of c.files) {
      let n = 0;
      for (const seq of f.doc.sequences) {
        const k = STEP_GROUPS.reduce((m, g) => m + groupSteps(seq, g).length, 0);
        n += k;
        c.hit(f.path, `${seq.name} has ${k} step${k === 1 ? '' : 's'}.`, { sequence: seq.name });
      }
      total += n;
      c.hit(f.path, `The file has ${n} step${n === 1 ? '' : 's'}.`);
    }
    c.hit('', `The analysis covered ${total} step${total === 1 ? '' : 's'}.`);
  },
};

const countSeqs: BuiltinRule = {
  id: RO.countSeqs, name: 'Count sequences', category: 'Statistics', severity: 'info',
  description: 'Counts sequences per sequence file and for the whole analysis.',
  checkSystem(c) {
    let total = 0;
    for (const f of c.files) { total += f.doc.sequences.length; c.hit(f.path, `The file has ${f.doc.sequences.length} sequence${f.doc.sequences.length === 1 ? '' : 's'}.`); }
    c.hit('', `The analysis covered ${total} sequence${total === 1 ? '' : 's'}.`);
  },
};

const countFiles: BuiltinRule = {
  id: RO.countFiles, name: 'Count sequence files', category: 'Statistics', severity: 'info',
  description: 'Counts the sequence files analyzed.',
  checkSystem(c) { c.hit('', `${c.files.length} sequence file${c.files.length === 1 ? ' was' : 's were'} analyzed.`); },
};

const watch: BuiltinRule = {
  id: RO.watch, name: 'Watch expressions are enabled', category: 'Performance', severity: 'warning',
  description: 'Watch expressions slow executions down. Remove the ones you no longer need.',
  checkSystem(c) {
    const w = c.deps.watchExpressions ?? [];
    if (w.length) c.hit('', `${w.length} watch expression${w.length === 1 ? ' is' : 's are'} enabled: ${w.join(', ')}`);
  },
};

const internal: BuiltinRule = {
  id: RO.internal, name: 'Internal Error', category: 'Analysis Errors', severity: 'error', locked: true,
  description: 'A rule or analysis module failed. The message names it.',
};
const openError: BuiltinRule = {
  id: RO.openError, name: 'File Open Error', category: 'Analysis Errors', severity: 'error', locked: true,
  description: 'A file could not be opened for analysis.',
};
const locked: BuiltinRule = {
  id: RO.locked, name: 'File Locked Error', category: 'Analysis Errors', severity: 'warning', locked: true,
  description: 'A file is locked for viewing and could not be analyzed.',
};

export const OTHER_RULES: BuiltinRule[] = [varsUsed, seqsUsed, typeVersion, enums, modelResults, countSteps, countSeqs, countFiles, watch, internal, openError, locked];
