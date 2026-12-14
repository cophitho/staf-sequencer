// Rules about files, code modules and sequence calls (tsa-rules-description: General and Best Practices).
import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
import { field } from '../../shared/model/property';
import { calledSequence, fileRefs, FILE_ADAPTERS, walkProps, type Location } from '../common/walk';
import { isAbsolutePath, pathFormatProblem, resolveFile } from '../common/paths';
import type { BuiltinRule, FileCtx } from './context';

export const RF = {
  filesFound: 'SQ_FilesMustExist',
  filesShould: 'SQ_FilesShouldExist',
  modulesLoad: 'SQ_ModulesLoad',
  modulesWarn: 'SQ_ModulesLoadWithoutWarnings',
  prototype: 'SQ_ModulePrototype',
  seqPrototype: 'SQ_SequenceCallPrototype',
  remote: 'SQ_RemoteComputer',
  pathExprs: 'SQ_PathExpressions',
  upToDate: 'SQ_ModulesUpToDate',
  propLoader: 'SQ_PropertyLoaderSource',
  unsupported: 'SQ_FeatureNotSupported',
  absolute: 'SQ_AvoidAbsolutePaths',
  pathFormat: 'SQ_PathFormat',
  labview71: 'SQ_LabVIEWOldPrototype',
  outArray: 'SQ_OutputArraySubelements',
} as const;

function resolveIn(c: FileCtx, p: string): string | undefined {
  return resolveFile(p, c.dir, c.searchDirs);
}

/** Python: finds `def entry(...)` at module level and returns its positional parameter names. */
export function pythonSignature(source: string, entry: string): { params: string[]; required: number; varargs: boolean } | undefined {
  const re = new RegExp(`^(?:async\\s+)?def\\s+${entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(([^)]*)\\)`, 'm');
  const m = re.exec(source);
  if (!m) return undefined;
  const parts = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  let required = 0;
  let varargs = false;
  const params: string[] = [];
  for (const part of parts) {
    if (part.startsWith('**')) { varargs = true; continue; }
    if (part.startsWith('*')) { varargs = true; continue; }
    if (part === '/' ) continue;
    const name = part.split(/[:=]/)[0].trim();
    params.push(name);
    if (!part.includes('=')) required++;
  }
  return { params, required, varargs };
}

const ADAPTER_PLATFORMS: Record<string, NodeJS.Platform[]> = {
  ActiveX: ['win32'], CVI: ['win32'], LabVIEWNXG: [], HTBasic: [],
};

function moduleSupported(adapter: string, path: string | undefined, platform: string): string | undefined {
  const only = ADAPTER_PLATFORMS[adapter];
  if (only && !only.includes(platform as NodeJS.Platform)) return only.length ? `the ${adapter} adapter runs only on Windows` : `the ${adapter} adapter is not supported`;
  if (adapter === 'DLL' && path) {
    const ext = extname(path.replace(/\\/g, '/')).toLowerCase();
    if (ext === '.dll' && platform !== 'win32') return 'Windows DLLs run only on Windows';
    if (ext === '.dylib' && platform !== 'darwin') return '.dylib libraries run only on macOS';
    if (ext === '.so' && platform !== 'linux') return '.so libraries run only on Linux';
  }
  return undefined;
}

const filesFound: BuiltinRule = {
  id: RF.filesFound, name: 'Files must be found on disk', category: 'General', severity: 'error',
  description: 'Code modules, called sequence files, substep modules and the process model must exist. Fix the path or create the file.',
  checkFile(c) {
    for (const r of fileRefs(c.doc)) {
      if (!r.required || r.dynamic) continue;
      if (pathFormatProblem(r.path)) continue;
      if (!resolveIn(c, r.path)) c.hit(`${label(r.kind)} "${r.path}" was not found.`, r.where);
    }
  },
};

const filesShould: BuiltinRule = {
  id: RF.filesShould, name: 'Files should be found on disk', category: 'General', severity: 'warning',
  description: 'Data files and source files a step names should exist. The engine does not stop on these, but the path is probably wrong.',
  checkFile(c) {
    for (const r of fileRefs(c.doc)) {
      if (r.required || r.dynamic || pathFormatProblem(r.path)) continue;
      if (c.places.length && r.where.stepId && !c.places.some((p) => p.step.id === r.where.stepId)) continue;
      if (!resolveIn(c, r.path)) c.hit(`${label(r.kind)} "${r.path}" was not found.`, r.where);
    }
  },
};

function label(kind: string): string {
  return ({ codeModule: 'Code module', sequenceFile: 'Sequence file', substep: 'Substep module', model: 'Process model file', dataFile: 'File', sourceFile: 'Source file' } as Record<string, string>)[kind] ?? 'File';
}

const NEEDS_ENTRY = new Set(['Python', 'DLL', 'CVI', 'DotNet']);

const modulesLoad: BuiltinRule = {
  id: RF.modulesLoad, name: 'Code modules must be able to load', category: 'General', severity: 'error',
  description: 'Every code module must load: the file, the function or class, and for sequence calls the called sequence.',
  async checkFile(c) {
    for (const p of c.places) {
      const { step, seq, group } = p;
      const m = step.module;
      const where: Location = { sequence: seq.name, group, stepId: step.id, stepName: step.name, property: 'Module' };
      const call = calledSequence(step);
      if (call) {
        if (call.dynamic) continue;
        if (!call.sequence) { c.hit(`"${step.name}" calls a sequence but names none.`, where); continue; }
        let target = c.doc;
        if (call.file) {
          const abs = resolveIn(c, call.file);
          if (!abs) continue; // reported by Files must be found on disk
          const other = await c.load(abs);
          if (!other) { c.hit(`"${step.name}" calls "${call.file}", which could not be opened.`, where); continue; }
          target = other;
        }
        if (!target.sequences.some((s) => s.name === call.sequence)) {
          c.hit(`"${step.name}" calls sequence "${call.sequence}", which is not in ${call.file ?? 'this file'}.`, where);
        }
        continue;
      }
      if (!m || !FILE_ADAPTERS.has(m.adapter)) continue;
      if (!m.path?.trim()) { c.hit(`"${step.name}" uses the ${m.adapter} adapter but names no module file.`, where); continue; }
      if (NEEDS_ENTRY.has(m.adapter) && !(m.entry || m.member || m.className)) { c.hit(`"${step.name}" names no function to call in ${m.path}.`, where); continue; }
      if (m.adapter === 'Python' && m.entry) {
        const abs = resolveIn(c, m.path);
        if (!abs) continue;
        let src = '';
        try { src = readFileSync(abs, 'utf8'); } catch (e) { c.hit(`Cannot read ${m.path}: ${(e as Error).message}`, where); continue; }
        const fn = m.entry.split('.').pop()!;
        if (!pythonSignature(src, fn)) c.hit(`Function "${fn}" is not defined in ${m.path}.`, where);
      }
    }
  },
};

const modulesWarn: BuiltinRule = {
  id: RF.modulesWarn, name: 'Code modules should load without warnings', category: 'General', severity: 'warning',
  description: 'Modules that load with warnings might misbehave: unload options that reload every call, or a module loaded dynamically that is never preloaded.',
  checkFile(c) {
    for (const p of c.places) {
      const m = p.step.module;
      if (!m || !FILE_ADAPTERS.has(m.adapter)) continue;
      const where: Location = { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module' };
      if (m.adapter === 'Python' && m.path && !/\.py$/i.test(m.path)) c.hit(`Python module "${m.path}" does not end in .py.`, where);
      if (m.adapter === 'LabVIEW' && m.path && !/\.(vi|vim|lvlibp)$/i.test(m.path.replace(/\\/g, '/').split('/').pop() ?? '') && !m.path.includes('.lvlibp')) c.hit(`LabVIEW module "${m.path}" is not a VI.`, where);
    }
  },
};

const prototype: BuiltinRule = {
  id: RF.prototype, name: 'Code modules must have expected prototype', category: 'General', severity: 'error',
  description: 'The parameters a step passes must match the code module. Python functions are checked by their def line.',
  checkFile(c) {
    for (const p of c.places) {
      const m = p.step.module;
      if (!m || m.adapter !== 'Python' || !m.entry || !m.path) continue;
      const abs = resolveIn(c, m.path);
      if (!abs) continue;
      let src = '';
      try { src = readFileSync(abs, 'utf8'); } catch { continue; }
      const sig = pythonSignature(src, m.entry.split('.').pop()!);
      if (!sig) continue;
      const passed = m.params.filter((x) => x.direction !== 'return').length;
      const where: Location = { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module.Params' };
      if (passed < sig.required) c.hit(`${m.entry}() needs ${sig.required} argument(s) but the step passes ${passed}.`, where);
      else if (!sig.varargs && passed > sig.params.length) c.hit(`${m.entry}() takes ${sig.params.length} argument(s) but the step passes ${passed}.`, where);
    }
  },
};

const seqPrototype: BuiltinRule = {
  id: RF.seqPrototype, name: 'Sequence calls should match the sequence prototype', category: 'General', severity: 'warning',
  description: 'The parameters a Sequence Call passes should match the parameters of the called sequence, by name and count.',
  async checkFile(c) {
    for (const p of c.places) {
      const call = calledSequence(p.step);
      if (!call || call.dynamic || !call.sequence) continue;
      let target = c.doc;
      if (call.file) {
        const abs = resolveIn(c, call.file);
        const other = abs ? await c.load(abs) : undefined;
        if (!other) continue;
        target = other;
      }
      const seq = target.sequences.find((s) => s.name === call.sequence);
      if (!seq) continue;
      const want = (seq.parameters.fields ?? []).map((f) => f.name);
      const got = (p.step.module?.params ?? []).map((x) => x.name);
      const where: Location = { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module.Params' };
      const missing = want.filter((n) => !got.some((g) => g.toLowerCase() === n.toLowerCase()));
      const extra = got.filter((n) => !want.some((w) => w.toLowerCase() === n.toLowerCase()));
      if (missing.length || extra.length) {
        const parts = [missing.length ? `missing ${missing.join(', ')}` : '', extra.length ? `not in the sequence: ${extra.join(', ')}` : ''].filter(Boolean);
        c.hit(`"${p.step.name}" does not match the parameters of ${call.sequence} (${parts.join('; ')}).`, where);
      }
    }
  },
};

const HOST = /^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const remote: BuiltinRule = {
  id: RF.remote, name: 'Remote computer must be on the network', category: 'General', severity: 'error',
  description: 'Sequence calls that run on a remote computer must name a valid computer by IP address or host name.',
  checkFile(c) {
    for (const p of c.places) {
      const sc = p.step.module?.seqCall;
      if (sc?.executionMode !== 'remote') continue;
      const host = (sc.remoteHost ?? '').trim();
      const where: Location = { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module.RemoteHost' };
      if (!host) { c.hit(`"${p.step.name}" runs remotely but names no computer.`, where); continue; }
      if (host.startsWith('"') || /[A-Za-z]+\./.test(host) && /Locals|Parameters|FileGlobals|StationGlobals/.test(host)) continue; // an expression
      const ip = IPV4.exec(host);
      if (ip ? ip.slice(1).some((x) => Number(x) > 255) : !HOST.test(host)) c.hit(`"${host}" is not a valid computer name or IP address.`, where);
    }
  },
};

const pathExprs: BuiltinRule = {
  id: RF.pathExprs, name: 'Find file paths that expressions specify', category: 'General', severity: 'info',
  description: 'Files chosen by expression are not analyzed or deployed automatically. Add them to the workspace yourself.',
  checkFile(c) {
    for (const r of fileRefs(c.doc)) if (r.dynamic) c.hit(`${label(r.kind)} is chosen at run time: ${r.path}`, r.where);
    for (const p of c.places) {
      const sc = p.step.module?.seqCall;
      if (sc?.sequenceExpr && !sc.fileExpr) c.hit(`The called sequence is chosen at run time: ${sc.sequenceExpr}`, { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module.SequenceExpression' });
    }
  },
};

function mtime(p: string): number | undefined {
  try { return statSync(p).mtimeMs; } catch { return undefined; }
}

const upToDate: BuiltinRule = {
  id: RF.upToDate, name: 'Code modules should be up-to-date', category: 'General', severity: 'warning',
  description: 'A built code module should be newer than the source, project and solution files its step lists.',
  checkFile(c) {
    for (const p of c.places) {
      const m = p.step.module;
      const sources = m?.extra?.sourceFiles;
      if (!m?.path || !Array.isArray(sources)) continue;
      const built = resolveIn(c, m.path);
      const bt = built ? mtime(built) : undefined;
      if (bt === undefined) continue;
      for (const s of sources) {
        if (typeof s !== 'string') continue;
        const sp = resolveIn(c, s);
        const st = sp ? mtime(sp) : undefined;
        if (st !== undefined && st > bt) c.hit(`${m.path} is older than its source ${s}. Rebuild it.`, { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module' });
      }
    }
  },
};

const LOADER_EXT = new Set(['.txt', '.csv', '.xls', '.xlsx', '.tsv', '.ini', '.xml', '.json']);

const propLoader: BuiltinRule = {
  id: RF.propLoader, name: 'Property Loader source should be proper', category: 'General', severity: 'error',
  description: 'A Property Loader step must name a source file that exists and is in a format it reads.',
  checkFile(c) {
    for (const p of c.places) {
      if (!/PropertyLoader/i.test(p.step.type)) continue;
      const where: Location = { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name };
      const paths: { path: string; prop: string }[] = [];
      walkProps(p.step.props, '', (x, path) => { if (x.kind === 'Path' && String(x.value ?? '').trim()) paths.push({ path: String(x.value), prop: path.replace(/^Step\.?/, '') }); });
      const db = field(p.step.props, 'DataSource') ?? field(p.step.props, 'Source');
      if (!paths.length && !(db && String(db.value ?? '').trim())) { c.hit(`"${p.step.name}" names no source.`, where); continue; }
      for (const x of paths) {
        const ext = extname(x.path.replace(/\\/g, '/')).toLowerCase();
        if (ext && !LOADER_EXT.has(ext)) c.hit(`"${x.path}" is not a format the Property Loader reads.`, { ...where, property: x.prop });
        else if (!resolveIn(c, x.path)) c.hit(`Property Loader source "${x.path}" was not found.`, { ...where, property: x.prop });
      }
    }
  },
};

const unsupported: BuiltinRule = {
  id: RF.unsupported, name: 'Feature is not supported', category: 'General', severity: 'error',
  description: 'The step uses an adapter or step type that cannot run on the target platform. It loads and saves unchanged, but fails at run time.',
  checkFile(c) {
    const platform = c.options.targetPlatform ?? process.platform;
    for (const p of c.places) {
      const { step } = p;
      const where: Location = { sequence: p.seq.name, group: p.group, stepId: step.id, stepName: step.name };
      const info = c.deps.stepType?.(step.type);
      if (info?.unsupported) c.hit(`Step type ${step.type} is not supported.`, where);
      const m = step.module;
      if (!m) continue;
      const why = moduleSupported(m.adapter, m.path, platform);
      if (why) c.hit(`Module not supported on this platform: ${why}.`, { ...where, property: 'Module' });
    }
  },
};

const absolute: BuiltinRule = {
  id: RF.absolute, name: 'Avoid using absolute paths', category: 'Best Practices', severity: 'warning',
  description: 'Absolute paths break when files move between test systems. Use paths relative to the sequence file or a search directory.',
  settings: [{ name: 'ignorePrefixes', type: 'string', default: '', label: 'Ignore paths starting with (comma separated)' }],
  checkFile(c) {
    const ignore = String(c.settings.ignorePrefixes ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const r of fileRefs(c.doc)) {
      if (r.dynamic || !isAbsolutePath(r.path)) continue;
      if (ignore.some((x) => r.path.toLowerCase().startsWith(x))) continue;
      c.hit(`${label(r.kind)} path "${r.path}" is absolute.`, r.where);
    }
  },
};

const pathFormat: BuiltinRule = {
  id: RF.pathFormat, name: 'All file paths must have a valid format', category: 'Best Practices', severity: 'error',
  description: 'File paths must have valid syntax. This checks the syntax only, not whether the file exists.',
  checkFile(c) {
    for (const r of fileRefs(c.doc)) {
      if (r.dynamic) continue;
      const why = pathFormatProblem(r.path);
      if (why) c.hit(`${label(r.kind)} path "${r.path}" ${why}.`, r.where);
    }
    walkProps(c.doc.fileGlobals, 'FileGlobals', (x, path) => {
      if (x.kind !== 'Path') return;
      const why = pathFormatProblem(String(x.value ?? ''));
      if (why) c.hit(`${path} "${x.value}" ${why}.`, { property: path });
    });
  },
};

const labview71: BuiltinRule = {
  id: RF.labview71, name: 'Steps that call LabVIEW modules configured with LabVIEW 7.1.1 or earlier should reload module prototypes', category: 'General', severity: 'warning',
  description: 'Prototype information from LabVIEW 7.1.1 or earlier might not match newer LabVIEW. Reload the prototype.',
  checkFile(c) {
    for (const p of c.places) {
      const m = p.step.module;
      const v = m?.extra?.labviewVersion;
      if (m?.adapter !== 'LabVIEW' || v === undefined) continue;
      const major = Number.parseFloat(String(v));
      if (Number.isFinite(major) && major < 8) c.hit(`"${p.step.name}" was configured with LabVIEW ${v}. Reload the prototype.`, { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: 'Module' });
    }
  },
};

const outArray: BuiltinRule = {
  id: RF.outArray, name: 'Delete subelements of an output array parameter if you intend to log the entire array', category: 'General', severity: 'warning',
  description: 'When an output array parameter with subelements is logged as an additional result, only the subelements are logged.',
  checkFile(c) {
    for (const p of c.places) {
      const m = p.step.module;
      if (!m || (m.adapter !== 'LabVIEW' && m.adapter !== 'DotNet')) continue;
      for (const x of m.params) {
        const subs = x.extra?.subelements;
        if (x.direction !== 'in' && Array.isArray(subs) && subs.length && x.extra?.logAsAdditionalResult) {
          c.hit(`Output parameter ${x.name} logs only its ${subs.length} subelement(s).`, { sequence: p.seq.name, group: p.group, stepId: p.step.id, stepName: p.step.name, property: `Module.Params.${x.name}` });
        }
      }
    }
  },
};

export const FILE_RULES: BuiltinRule[] = [filesFound, filesShould, modulesLoad, modulesWarn, prototype, seqPrototype, remote, pathExprs, propLoader, upToDate, unsupported, labview71, outArray, absolute, pathFormat];
