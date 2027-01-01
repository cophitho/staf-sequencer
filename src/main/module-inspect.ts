// Pure Node module introspection service for the Step Settings Module tab (.NET GAC/Runtime,
// .NET class & member reflection, native DLL PE export table + C header parsing).
// Intentionally free of Electron imports so unit/integration tests run directly under Vitest.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve as resolvePath } from 'node:path';
import { cTypeName, parseHeader, peExports, peImageInfo } from '../adapters/c-proto';
import { comAdapter } from '../adapters/com';
import { assemblyTargetFramework, dotnetAdapter, type TargetFramework } from '../adapters/dotnet';
import { detectLabviewInstall } from '../adapters/labview-direct';
import { resolveModulePath, stationSearchDirectories } from '../adapters/search-dirs';
import type {
  ComInspectResult,
  ComServerEntry,
  ComTypeInfo,
  DllFunctionInfo,
  DllInspectResult,
  DllParamInfo,
  DotNetInspectResult,
  DotNetTypeInfo,
  GacAssemblyEntry,
  LabViewInspectResult,
  LabViewProjectItem,
  LabViewTerminalInfo,
  PythonClassInfo,
  PythonInspectResult,
  PythonMemberInfo,
  PythonParamInfo,
} from '../shared/ipc/editor';
import type { StationDoc } from '../shared/model/doc';

function resolvePathAgainst(p: string, baseDir: string | null | undefined, station?: StationDoc): string | null {
  if (!p) return null;
  if (isAbsolute(p)) return existsSync(p) ? p : null;
  const candidates: string[] = [];
  if (baseDir) candidates.push(resolvePath(baseDir, p));
  for (const d of station?.searchDirectories ?? []) {
    if (d.enabled) candidates.push(resolvePath(d.path, p));
  }
  return candidates.find((c) => existsSync(c)) ?? null;
}

function formatFramework(tf: TargetFramework): string {
  if (tf.kind === 'framework') return `.NET Framework ${tf.version ?? ''}`.trim();
  if (tf.kind === 'core') return `.NET ${tf.version ?? '8+'}`.trim();
  if (tf.kind === 'standard') return `.NET Standard ${tf.version ?? ''}`.trim();
  return 'Unknown runtime';
}

function readHead(path: string, limit = 4096): Uint8Array {
  let fd = -1;
  try {
    fd = openSync(path, 'r');
    const buf = Buffer.allocUnsafe(limit);
    const n = readSync(fd, buf, 0, limit, 0);
    return new Uint8Array(buf.buffer, buf.byteOffset, n);
  } catch {
    return new Uint8Array();
  } finally {
    if (fd >= 0) { try { closeSync(fd); } catch { /* ignore */ } }
  }
}

let gacCache: GacAssemblyEntry[] | null = null;

function scanGacRoot(rootDir: string, scope: 'GAC_MSIL' | 'GAC_32' | 'GAC_64', out: GacAssemblyEntry[]): void {
  if (!existsSync(rootDir)) return;
  let asmDirs: string[];
  try {
    asmDirs = readdirSync(rootDir);
  } catch {
    return;
  }
  const bitness = scope === 'GAC_32' ? 'x86' : scope === 'GAC_64' ? 'x64' : 'AnyCPU';
  for (const asmName of asmDirs) {
    const asmDir = join(rootDir, asmName);
    let verDirs: string[];
    try {
      verDirs = readdirSync(asmDir);
    } catch {
      continue;
    }
    for (const verFolder of verDirs) {
      const dllPath = join(asmDir, verFolder, `${asmName}.dll`);
      if (!existsSync(dllPath)) continue;
      // Folder format: v4.0_10.0.0.0__31bf3856ad364e35
      const m = /^(?:v[0-9.]+_)?([0-9.]+)__([0-9a-fA-F]+)$/.exec(verFolder);
      const version = m ? m[1] : verFolder;
      const token = m ? m[2] : '';
      const fullName = token ? `${asmName}, Version=${version}, Culture=neutral, PublicKeyToken=${token}` : `${asmName}, Version=${version}`;
      out.push({ name: asmName, version, fullName, path: dllPath, scope, bitness });
    }
  }
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function scanSharedRuntime(baseDir: string, out: GacAssemblyEntry[]): void {
  if (!existsSync(baseDir)) return;
  let versions: string[];
  try {
    versions = readdirSync(baseDir).filter((v) => /^\d+\.\d+/.test(v)).sort(compareSemver);
  } catch {
    return;
  }
  const best = versions[0];
  if (!best) return;
  const verDir = join(baseDir, best);
  let files: string[];
  try {
    files = readdirSync(verDir);
  } catch {
    return;
  }
  for (const f of files) {
    if (!f.toLowerCase().endsWith('.dll')) continue;
    const p = join(verDir, f);
    const info = peImageInfo(readHead(p));
    if (!info?.isManaged) continue;
    const name = basename(f, extname(f));
    out.push({
      name,
      version: best,
      fullName: `${name}, Version=${best} (${basename(baseDir)})`,
      path: p,
      scope: 'Runtime',
      bitness: info.bitness === 'anycpu' ? 'AnyCPU' : info.bitness,
    });
  }
}

/** Lists installed .NET GAC (Windows) and shared .NET runtime assemblies for the Module tab GAC picker. */
export function listGacAssemblies(refresh = false): GacAssemblyEntry[] {
  if (gacCache && !refresh) return gacCache;
  const found: GacAssemblyEntry[] = [];

  if (process.platform === 'win32') {
    const windir = process.env.WINDIR || 'C:\\Windows';
    scanGacRoot(join(windir, 'Microsoft.NET', 'assembly', 'GAC_MSIL'), 'GAC_MSIL', found);
    scanGacRoot(join(windir, 'Microsoft.NET', 'assembly', 'GAC_32'), 'GAC_32', found);
    scanGacRoot(join(windir, 'Microsoft.NET', 'assembly', 'GAC_64'), 'GAC_64', found);
    scanGacRoot(join(windir, 'assembly', 'GAC_MSIL'), 'GAC_MSIL', found);

    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    scanSharedRuntime(join(pf, 'dotnet', 'shared', 'Microsoft.NETCore.App'), found);
    scanSharedRuntime(join(pf, 'dotnet', 'shared', 'Microsoft.WindowsDesktop.App'), found);
  } else {
    scanSharedRuntime('/usr/local/share/dotnet/shared/Microsoft.NETCore.App', found);
    scanSharedRuntime('/usr/share/dotnet/shared/Microsoft.NETCore.App', found);
  }

  const seen = new Set<string>();
  const deduped: GacAssemblyEntry[] = [];
  for (const e of found) {
    const key = `${e.scope}|${e.name.toLowerCase()}|${e.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(e);
  }
  deduped.sort((a, b) => a.name.localeCompare(b.name) || compareSemver(a.version, b.version));
  gacCache = deduped;
  return deduped;
}

// ---- C# XML documentation parser (e.g. ComLIB.xml next to ComLIB.dll) ---------------------------

export interface XmlDocMember {
  summary?: string;
  returns?: string;
  params: Record<string, string>;
}

export type XmlDocMap = Map<string, XmlDocMember>;

function cleanXmlDocText(raw: string): string {
  return raw
    .replace(/<see\s+cref="([^"]+)"\s*\/>/gi, (_m, cref: string) => {
      const stripped = cref.replace(/^[A-Z]:/, '');
      const idx = stripped.lastIndexOf('.');
      return idx >= 0 ? stripped.slice(idx + 1) : stripped;
    })
    .replace(/<paramref\s+name="([^"]+)"\s*\/>/gi, '$1')
    .replace(/<c>([\s\S]*?)<\/c>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parses a C# compiler-generated XML documentation string into a lookup keyed by member id (e.g. "T:Ns.Type", "M:Ns.Type.Method(System.String)"). */
export function parseXmlDoc(xml: string): XmlDocMap {
  const map: XmlDocMap = new Map();
  const memberRe = /<member\s+name="([^"]+)">([\s\S]*?)<\/member>/gi;
  let m: RegExpExecArray | null;
  while ((m = memberRe.exec(xml))) {
    const id = m[1];
    const body = m[2];
    const sumMatch = /<summary>([\s\S]*?)<\/summary>/i.exec(body);
    const retMatch = /<returns>([\s\S]*?)<\/returns>/i.exec(body);
    const params: Record<string, string> = {};
    const paramRe = /<param\s+name="([^"]+)">([\s\S]*?)<\/param>/gi;
    let pm: RegExpExecArray | null;
    while ((pm = paramRe.exec(body))) {
      const text = cleanXmlDocText(pm[2]);
      if (text) params[pm[1]] = text;
    }
    const entry: XmlDocMember = { params };
    if (sumMatch) {
      const s = cleanXmlDocText(sumMatch[1]);
      if (s) entry.summary = s;
    }
    if (retMatch) {
      const r = cleanXmlDocText(retMatch[1]);
      if (r) entry.returns = r;
    }
    if (entry.summary || entry.returns || Object.keys(params).length > 0) {
      map.set(id, entry);
      // Also store fallback method key without parameter list when unique, for overload/inherited matching.
      if (id.startsWith('M:')) {
        const paren = id.indexOf('(');
        if (paren > 0) {
          const shortKey = id.slice(0, paren);
          if (!map.has(shortKey)) map.set(shortKey, entry);
        }
      }
    }
  }
  return map;
}

const xmlDocCache = new Map<string, XmlDocMap>();

function loadSiblingXmlDoc(dllPath: string | null | undefined): XmlDocMap | null {
  if (!dllPath) return null;
  const stem = basename(dllPath, extname(dllPath));
  const xmlPath = join(dirname(dllPath), `${stem}.xml`);
  if (!existsSync(xmlPath)) return null;
  const cached = xmlDocCache.get(xmlPath);
  if (cached) return cached;
  try {
    const parsed = parseXmlDoc(readFileSync(xmlPath, 'utf8'));
    xmlDocCache.set(xmlPath, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function attachXmlDocsToType(t: DotNetTypeInfo, docs: XmlDocMap | null): DotNetTypeInfo {
  if (!docs) return t;
  const normType = t.name.replace(/\+/g, '.');
  const typeDoc = docs.get(`T:${normType}`);
  const members = t.members.map((m) => {
    let entry: XmlDocMember | undefined;
    if (m.kind === 'property') {
      entry = docs.get(`P:${normType}.${m.name}`);
    } else if (m.kind === 'field') {
      entry = docs.get(`F:${normType}.${m.name}`);
    } else if (m.kind === 'constructor') {
      const sig = (m.params ?? []).map((p) => p.type).join(',');
      entry = (sig ? docs.get(`M:${normType}.#ctor(${sig})`) : docs.get(`M:${normType}.#ctor`))
        ?? docs.get(`M:${normType}.#ctor`);
    } else {
      const sig = (m.params ?? []).map((p) => p.type).join(',');
      entry = (sig ? docs.get(`M:${normType}.${m.name}(${sig})`) : docs.get(`M:${normType}.${m.name}`))
        ?? docs.get(`M:${normType}.${m.name}`);
    }
    if (!entry) return m;
    const params = m.params?.map((p) => (entry!.params[p.name] ? { ...p, doc: entry!.params[p.name] } : p));
    return {
      ...m,
      ...(entry.summary ? { doc: entry.summary } : {}),
      ...(entry.returns ? { returnDoc: entry.returns } : {}),
      ...(params ? { params } : {}),
    };
  });
  return {
    ...t,
    ...(typeDoc?.summary ? { doc: typeDoc.summary } : {}),
    members,
  };
}

const resolvedAssemblyCache = new Map<string, string>();

function resolveDotNetPath(rawPath: string, baseDir: string | null | undefined, station?: StationDoc): string | null {
  if (!rawPath) return null;
  const direct = resolvePathAgainst(rawPath, baseDir, station);
  if (direct) return direct;
  const viaSearch = resolveModulePath(
    rawPath,
    stationSearchDirectories(station),
    { sequenceFilePath: baseDir ? join(baseDir, '_seq') : null },
  )?.path ?? null;
  if (viaSearch) return viaSearch;
  return resolvedAssemblyCache.get(rawPath) ?? resolvedAssemblyCache.get(basename(rawPath)) ?? null;
}

/** Inspects a .NET assembly (file path or runtime/GAC name) via the matching x86/x64 .NET host. */
export async function inspectDotNet(
  req: { path?: string; assemblyName?: string; baseDir?: string | null; className?: string },
  station?: StationDoc,
): Promise<DotNetInspectResult> {
  try {
    const rawPath = (req.path ?? '').trim();
    const rawName = (req.assemblyName ?? '').trim();
    const resolvedPath = rawPath ? resolveDotNetPath(rawPath, req.baseDir, station) : null;
    if (resolvedPath) {
      resolvedAssemblyCache.set(rawPath, resolvedPath);
      resolvedAssemblyCache.set(basename(resolvedPath), resolvedPath);
    }

    if (!resolvedPath && !rawName) {
      return {
        ok: false,
        resolvedPath: null,
        types: [],
        error: rawPath ? `Assembly not found: ${rawPath}` : 'Select an assembly file or choose one from the GAC.',
      };
    }

    let bitness: string | undefined;
    let targetFramework: string | undefined;
    if (resolvedPath) {
      const bytes = readFileSync(resolvedPath);
      const pe = peImageInfo(bytes);
      const tf = assemblyTargetFramework(bytes);
      if (pe && !pe.isManaged) {
        return {
          ok: false,
          resolvedPath,
          bitness: pe.bitness,
          types: [],
          error: `${basename(resolvedPath)} is a native (${pe.bitness}) DLL, not a .NET assembly. Use the C/C++ DLL adapter.`,
        };
      }
      bitness = pe?.bitness;
      targetFramework = formatFramework(tf);
    }

    const raw = (await dotnetAdapter.describe(
      resolvedPath ?? undefined,
      req.className || undefined,
      resolvedPath ? undefined : rawName,
    )) as {
      assembly?: string;
      assemblyFullName?: string;
      arch?: string;
      pointerSize?: number;
      types?: DotNetTypeInfo[];
    };

    const docs = loadSiblingXmlDoc(resolvedPath);
    const types = (Array.isArray(raw.types) ? raw.types : []).map((t) => attachXmlDocsToType(t, docs));

    return {
      ok: true,
      assembly: raw.assembly,
      assemblyFullName: raw.assemblyFullName,
      resolvedPath,
      bitness: bitness ?? (raw.pointerSize === 4 ? 'x86' : raw.pointerSize === 8 ? 'x64' : raw.arch),
      targetFramework,
      types,
    };
  } catch (e) {
    return {
      ok: false,
      types: [],
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** Inspects a specific CLR type (including inherited & cross-assembly referenced types) for chained .NET invocations. */
export async function inspectDotNetType(
  req: { path?: string; assemblyName?: string; baseDir?: string | null; typeName: string },
  station?: StationDoc,
): Promise<{ ok: boolean; type?: DotNetTypeInfo; error?: string }> {
  try {
    const rawPath = (req.path ?? '').trim();
    const rawName = (req.assemblyName ?? '').trim();
    const resolvedPath = rawPath ? resolveDotNetPath(rawPath, req.baseDir, station) : null;
    if (rawPath && !resolvedPath && !rawName) {
      return { ok: false, error: `Assembly not found: ${rawPath}` };
    }
    const typeInfo = (await dotnetAdapter.describeType(
      req.typeName,
      resolvedPath ?? undefined,
      resolvedPath ? undefined : rawName || undefined,
    )) as DotNetTypeInfo;
    const docs = loadSiblingXmlDoc(resolvedPath);
    return { ok: true, type: attachXmlDocsToType(typeInfo, docs) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

function findAutoHeader(dllPath: string): string | null {
  const dir = dirname(dllPath);
  const stem = basename(dllPath, extname(dllPath));
  const exact = join(dir, `${stem}.h`);
  if (existsSync(exact)) return exact;
  try {
    const headers = readdirSync(dir).filter((f) => /\.h$/i.test(f));
    if (headers.length === 1) return join(dir, headers[0]);
  } catch { /* ignore */ }
  return null;
}

/** Extracts C doc comments (`/** ... *\/`, `/* ... *\/`, or `/// ...`) immediately preceding each function name. */
function extractCDocs(text: string): Map<string, string> {
  const docs = new Map<string, string>();
  const lines = text.split(/\r?\n/);
  let pending: string[] = [];
  let inBlock = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (inBlock) {
      const end = line.indexOf('*/');
      if (end >= 0) {
        const piece = line.slice(0, end).replace(/^\*+\s?/, '').trim();
        if (piece) pending.push(piece);
        inBlock = false;
      } else {
        const piece = line.replace(/^\*+\s?/, '').trim();
        if (piece) pending.push(piece);
      }
      continue;
    }
    if (line.startsWith('/*')) {
      pending = [];
      const end = line.indexOf('*/', 2);
      if (end >= 0) {
        const piece = line.slice(2, end).replace(/^\*+\s?/, '').trim();
        if (piece) pending.push(piece);
      } else {
        const piece = line.slice(2).replace(/^\*+\s?/, '').trim();
        if (piece) pending.push(piece);
        inBlock = true;
      }
      continue;
    }
    if (line.startsWith('///') || line.startsWith('//')) {
      const piece = line.replace(/^\/{2,3}\s?/, '').trim();
      if (piece) pending.push(piece);
      continue;
    }
    const fnMatch = /\b([A-Za-z_]\w*)\s*\(/.exec(line);
    if (fnMatch && pending.length > 0 && !line.startsWith('#') && !/^typedef\b/.test(line)) {
      docs.set(fnMatch[1], pending.join(' ').trim());
      pending = [];
    } else if (!line.startsWith('#')) {
      pending = [];
    }
  }
  return docs;
}

/** Inspects a native C/C++ DLL (or CVI `.c` source) using its PE export directory and C header/source file. */
export function inspectDll(
  req: { path: string; header?: string; sourceFile?: string; baseDir?: string | null },
  station?: StationDoc,
): DllInspectResult {
  try {
    const resolvedPath = resolvePathAgainst((req.path ?? '').trim(), req.baseDir, station);
    if (!resolvedPath) {
      return { ok: false, resolvedPath: null, functions: [], error: `Library not found: ${req.path}` };
    }

    const bytes = readFileSync(resolvedPath);
    const pe = peImageInfo(bytes);
    const exportedNames = peExports(bytes);

    let headerPath: string | null = null;
    if (req.header && req.header.trim()) {
      headerPath = resolvePathAgainst(req.header.trim(), dirname(resolvedPath), station)
        ?? resolvePathAgainst(req.header.trim(), req.baseDir, station);
    } else if (req.sourceFile && req.sourceFile.trim()) {
      headerPath = resolvePathAgainst(req.sourceFile.trim(), dirname(resolvedPath), station)
        ?? resolvePathAgainst(req.sourceFile.trim(), req.baseDir, station);
    } else {
      headerPath = findAutoHeader(resolvedPath);
    }

    const functions: DllFunctionInfo[] = [];
    const seen = new Set<string>();

    if (headerPath && existsSync(headerPath)) {
      const headerText = readFileSync(headerPath, 'utf8');
      const docs = extractCDocs(headerText);
      const parsed = parseHeader(headerText);
      for (const fn of Object.values(parsed.functions)) {
        const params: DllParamInfo[] = fn.params.map((p) => {
          const isWritablePtr = p.type.k === 'ptr' && !p.type.isConst;
          const isStringBuffer = p.type.k === 'ptr' && !p.type.isConst && p.type.to.k === 'prim' && (p.type.to.t === 'char' || p.type.to.t === 'uint16');
          return {
            name: p.name,
            type: cTypeName(p.type),
            direction: isWritablePtr ? 'out' : 'in',
            ...(isStringBuffer ? { isStringBuffer: true } : {}),
          };
        });
        if (fn.ret.k !== 'void') {
          params.push({ name: 'return', type: cTypeName(fn.ret), direction: 'return' });
        }
        const doc = docs.get(fn.name);
        functions.push({
          name: fn.name,
          convention: fn.convention,
          returnType: cTypeName(fn.ret),
          params,
          fromHeader: true,
          ...(doc ? { doc } : {}),
        });
        seen.add(fn.name);
      }
    }

    for (const name of exportedNames) {
      if (seen.has(name)) continue;
      seen.add(name);
      functions.push({
        name,
        convention: 'cdecl',
        returnType: 'int32',
        params: [],
        fromHeader: false,
      });
    }

    return {
      ok: true,
      resolvedPath,
      bitness: pe?.bitness ?? undefined,
      isManaged: pe?.isManaged ?? false,
      headerPath,
      functions,
    };
  } catch (e) {
    return { ok: false, functions: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ---- Python static source inspector (zero subprocess overhead, works on every OS) ---------------

function splitTopLevelCommas(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < src.length) { cur += src[++i]; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; cur += ch; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { depth = Math.max(0, depth - 1); cur += ch; continue; }
    if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parsePythonParams(raw: string, skipFirst: boolean): PythonParamInfo[] {
  const parts = splitTopLevelCommas(raw);
  const out: PythonParamInfo[] = [];
  parts.forEach((p, idx) => {
    let s = p.trim();
    if (!s || s === '/' || s === '*') return;
    if (skipFirst && idx === 0 && (s === 'self' || s === 'cls' || s.startsWith('self:') || s.startsWith('cls:'))) return;
    let kind: PythonParamInfo['kind'] = 'positional';
    if (s.startsWith('**')) { kind = 'kwarg'; s = s.slice(2).trim(); }
    else if (s.startsWith('*')) { kind = 'vararg'; s = s.slice(1).trim(); }

    let defaultValue: string | undefined;
    let hasDefault = false;
    let depth = 0;
    let eqIdx = -1;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') depth = Math.max(0, depth - 1);
      else if (c === '=' && depth === 0) { eqIdx = i; break; }
    }
    if (eqIdx >= 0) {
      defaultValue = s.slice(eqIdx + 1).trim();
      hasDefault = true;
      s = s.slice(0, eqIdx).trim();
    }

    let type: string | undefined;
    const colonIdx = s.indexOf(':');
    if (colonIdx >= 0) {
      type = s.slice(colonIdx + 1).trim();
      s = s.slice(0, colonIdx).trim();
    }
    if (!s) return;
    out.push({
      name: s,
      ...(type ? { type } : {}),
      ...(hasDefault ? { hasDefault: true, defaultValue } : {}),
      kind,
    });
  });
  return out;
}

function readDocstring(lines: string[], startIdx: number): string | undefined {
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 4); i++) {
    const t = lines[i].trim();
    if (!t || t.startsWith('#')) continue;
    const q = t.startsWith('"""') ? '"""' : t.startsWith("'''") ? "'''" : null;
    if (!q) return undefined;
    const afterOpen = t.slice(3);
    const closeSame = afterOpen.indexOf(q);
    if (closeSame >= 0) return afterOpen.slice(0, closeSame).trim() || undefined;
    const collected: string[] = afterOpen.trim() ? [afterOpen.trim()] : [];
    for (let j = i + 1; j < Math.min(lines.length, i + 25); j++) {
      const lj = lines[j].trim();
      const close = lj.indexOf(q);
      if (close >= 0) {
        const piece = lj.slice(0, close).trim();
        if (piece) collected.push(piece);
        return collected.join(' ').trim() || undefined;
      }
      if (lj) collected.push(lj);
    }
    return collected.join(' ').trim() || undefined;
  }
  return undefined;
}

/** Parses Python source statically to extract module docstring, functions, classes, methods, properties, and type hints. */
export function parsePythonSource(source: string): Omit<PythonInspectResult, 'resolvedPath'> {
  const lines = source.split(/\r?\n/);
  const moduleDoc = readDocstring(lines, 0);
  const functions: PythonMemberInfo[] = [];
  const classes: PythonClassInfo[] = [];

  let currentClass: PythonClassInfo | null = null;
  let classIndent = -1;
  let decorators: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.search(/\S/);

    if (currentClass && indent <= classIndent) {
      currentClass = null;
      classIndent = -1;
      decorators = [];
    }

    if (trimmed.startsWith('@')) {
      decorators.push(trimmed.slice(1).trim());
      continue;
    }

    const clsMatch = /^class\s+([A-Za-z_]\w*)\b/.exec(trimmed);
    if (clsMatch && indent === 0) {
      currentClass = {
        name: clsMatch[1],
        doc: readDocstring(lines, i + 1),
        members: [],
      };
      classes.push(currentClass);
      classIndent = indent;
      decorators = [];
      continue;
    }

    const defMatch = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([\s\S]*)/.exec(trimmed);
    if (defMatch && (!currentClass ? indent === 0 : indent > classIndent)) {
      const fnName = defMatch[1];
      let header = defMatch[2];
      let depth = 1;
      let paramStr = '';
      let rest = '';
      let lineIdx = i;
      while (depth > 0) {
        let found = false;
        for (let k = 0; k < header.length; k++) {
          const ch = header[k];
          if (ch === '(') depth++;
          else if (ch === ')') {
            depth--;
            if (depth === 0) {
              paramStr += header.slice(0, k);
              rest = header.slice(k + 1);
              found = true;
              break;
            }
          }
        }
        if (found) break;
        paramStr += `${header} `;
        lineIdx++;
        if (lineIdx >= lines.length) break;
        header = lines[lineIdx];
      }
      // Continue until ':' for multiline return annotations.
      while (!rest.includes(':') && lineIdx + 1 < lines.length && lineIdx - i < 5) {
        lineIdx++;
        rest += ` ${lines[lineIdx].trim()}`;
      }
      const retMatch = /->\s*([^:]+):/.exec(rest);
      const returnType = retMatch ? retMatch[1].trim() : undefined;
      const doc = readDocstring(lines, lineIdx + 1);

      const isStatic = decorators.some((d) => d === 'staticmethod');
      const isClassMethod = decorators.some((d) => d === 'classmethod');
      const isProperty = decorators.some((d) => d === 'property');
      const setterMatch = decorators.find((d) => d.endsWith('.setter'));
      decorators = [];

      if (!currentClass) {
        if (!fnName.startsWith('_')) {
          functions.push({
            kind: 'function',
            name: fnName,
            params: parsePythonParams(paramStr, false),
            ...(returnType ? { returnType } : {}),
            ...(doc ? { doc } : {}),
          });
        }
      } else {
        if (setterMatch) {
          const propName = setterMatch.replace(/\.setter$/, '');
          const existing = currentClass.members.find((m) => m.kind === 'property' && m.name === propName);
          if (existing) existing.canWrite = true;
          else {
            currentClass.members.push({
              kind: 'property',
              name: propName,
              params: parsePythonParams(paramStr, true),
              canWrite: true,
              ...(doc ? { doc } : {}),
            });
          }
        } else if (isProperty) {
          currentClass.members.push({
            kind: 'property',
            name: fnName,
            params: [],
            canWrite: false,
            ...(returnType ? { returnType } : {}),
            ...(doc ? { doc } : {}),
          });
        } else if (fnName === '__init__') {
          currentClass.members.unshift({
            kind: 'constructor',
            name: '__init__',
            params: parsePythonParams(paramStr, true),
            ...(doc ? { doc } : {}),
          });
        } else if (!fnName.startsWith('_')) {
          currentClass.members.push({
            kind: isStatic ? 'staticmethod' : isClassMethod ? 'classmethod' : 'method',
            name: fnName,
            params: parsePythonParams(paramStr, !isStatic),
            ...(returnType ? { returnType } : {}),
            ...(doc ? { doc } : {}),
          });
        }
      }
      i = lineIdx;
      continue;
    }

    // Simple typed class attribute inside class body (e.g. `baud_rate: int = 500000`).
    if (currentClass && indent === classIndent + 4) {
      const attrMatch = /^([A-Za-z_]\w*)\s*:\s*([^=]+?)(?:\s*=.*)?$/.exec(trimmed);
      if (attrMatch && !attrMatch[1].startsWith('_')) {
        currentClass.members.push({
          kind: 'attribute',
          name: attrMatch[1],
          params: [],
          returnType: attrMatch[2].trim(),
          canWrite: true,
        });
      }
    }
    decorators = [];
  }

  return { ok: true, moduleDoc, functions, classes };
}

export function inspectPython(
  req: { path: string; baseDir?: string | null },
  station?: StationDoc,
): PythonInspectResult {
  try {
    const resolvedPath = resolvePathAgainst((req.path ?? '').trim(), req.baseDir, station);
    if (!resolvedPath) {
      return { ok: false, resolvedPath: null, functions: [], classes: [], error: `Python module not found: ${req.path}` };
    }
    const source = readFileSync(resolvedPath, 'utf8');
    return { ...parsePythonSource(source), resolvedPath };
  } catch (e) {
    return { ok: false, functions: [], classes: [], error: e instanceof Error ? e.message : String(e) };
  }
}

// ---- LabVIEW (.lvproj, .vi, .dll) inspector -----------------------------------------------------

/** Parses a LabVIEW project (`.lvproj`) XML file and returns its `.vi` and `.lvclass` items. */
export function parseLvprojXml(xml: string, projectDir: string): LabViewProjectItem[] {
  const out: LabViewProjectItem[] = [];
  const seen = new Set<string>();
  const re = /<Item\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const tag = m[0];
    const nameM = /\bName="([^"]+)"/i.exec(tag);
    const typeM = /\bType="([^"]+)"/i.exec(tag);
    const urlM = /\bURL="([^"]+)"/i.exec(tag);
    if (!nameM || !typeM || !urlM) continue;
    const itemType = typeM[1];
    if (itemType !== 'VI' && itemType !== 'LVClass') continue;
    const rawUrl = urlM[1];
    const resolved = isAbsolute(rawUrl) ? rawUrl : resolvePath(projectDir, rawUrl);
    const key = `${itemType}|${resolved.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name: nameM[1], kind: itemType, path: resolved });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** Checks LabVIEW binary `RSRC` header magic and returns standard connector-pane starter terminals. */
export function inspectViBytes(bytes: Uint8Array): { isRsrc: boolean; terminals: LabViewTerminalInfo[] } {
  const isRsrc = bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x53 && bytes[2] === 0x52 && bytes[3] === 0x43; // "RSRC"
  const terminals: LabViewTerminalInfo[] = [
    { name: 'error in (no error)', type: 'Container', direction: 'in', required: 'optional', doc: 'Standard LabVIEW error cluster input.' },
    { name: 'error out', type: 'Container', direction: 'out', required: 'recommended', doc: 'Standard LabVIEW error cluster output.' },
  ];
  return { isRsrc, terminals };
}

export function inspectLabView(
  req: { path?: string; projectPath?: string; baseDir?: string | null },
  station?: StationDoc,
): LabViewInspectResult {
  try {
    const install = detectLabviewInstall();
    const labviewInstalled = install.found ? (install.versionDir ?? 'LabVIEW') : undefined;
    const rawPath = (req.path ?? '').trim();
    const rawProj = (req.projectPath ?? '').trim();

    if (rawProj || rawPath.toLowerCase().endsWith('.lvproj')) {
      const projPath = resolvePathAgainst(rawProj || rawPath, req.baseDir, station);
      if (projPath && existsSync(projPath)) {
        const items = parseLvprojXml(readFileSync(projPath, 'utf8'), dirname(projPath));
        if (!rawPath || rawPath.toLowerCase().endsWith('.lvproj')) {
          return { ok: true, resolvedPath: projPath, kind: 'lvproj', labviewInstalled, projectItems: items };
        }
        const viPath = resolvePathAgainst(rawPath, dirname(projPath), station) ?? resolvePathAgainst(rawPath, req.baseDir, station);
        if (viPath && viPath.toLowerCase().endsWith('.dll')) {
          const dllInfo = inspectDll({ path: viPath, baseDir: dirname(projPath) }, station);
          return { ok: dllInfo.ok, resolvedPath: viPath, kind: 'dll', labviewInstalled, projectItems: items, dllInfo, error: dllInfo.error };
        }
        if (viPath && existsSync(viPath)) {
          const { terminals } = inspectViBytes(readHead(viPath, 64));
          return { ok: true, resolvedPath: viPath, kind: 'vi', labviewInstalled, projectItems: items, terminals };
        }
        return { ok: true, resolvedPath: projPath, kind: 'lvproj', labviewInstalled, projectItems: items };
      }
    }

    if (!rawPath) {
      return { ok: false, labviewInstalled, error: 'Select a LabVIEW VI, project (.lvproj), or shared library (.dll).' };
    }
    const resolvedPath = resolvePathAgainst(rawPath, req.baseDir, station);
    if (!resolvedPath) {
      return { ok: false, resolvedPath: null, labviewInstalled, error: `LabVIEW file not found: ${rawPath}` };
    }
    const ext = extname(resolvedPath).toLowerCase();
    if (ext === '.dll' || ext === '.so' || ext === '.dylib') {
      const dllInfo = inspectDll({ path: resolvedPath, baseDir: req.baseDir }, station);
      return { ok: dllInfo.ok, resolvedPath, kind: 'dll', labviewInstalled, dllInfo, error: dllInfo.error };
    }
    const { isRsrc, terminals } = inspectViBytes(readHead(resolvedPath, 64));
    return {
      ok: true,
      resolvedPath,
      kind: 'vi',
      labviewInstalled,
      terminals,
      ...(!isRsrc ? { error: 'Note: file does not begin with a standard LabVIEW RSRC header.' } : {}),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---- ActiveX / COM server browser & TypeLib / IDispatch inspector -------------------------------

const COMMON_COM_SERVERS: ComServerEntry[] = [
  { progId: 'Scripting.Dictionary', description: 'Key/value dictionary object (Windows Script Runtime)' },
  { progId: 'Scripting.FileSystemObject', description: 'File system automation (Windows Script Runtime)' },
  { progId: 'WScript.Shell', description: 'Windows shell, registry, and environment automation' },
  { progId: 'Excel.Application', description: 'Microsoft Excel Automation Server' },
  { progId: 'Word.Application', description: 'Microsoft Word Automation Server' },
  { progId: 'ADODB.Connection', description: 'ActiveX Data Objects database connection' },
  { progId: 'ADODB.Recordset', description: 'ActiveX Data Objects recordset' },
  { progId: 'MSXML2.DOMDocument.6.0', description: 'Microsoft XML DOM Document v6.0' },
  { progId: 'LabVIEW.Application', description: 'LabVIEW VI Server Automation interface' },
  { progId: 'SAPI.SpVoice', description: 'Windows Speech API voice synthesizer' },
  { progId: 'Shell.Application', description: 'Windows Shell folder/explorer automation' },
  { progId: 'WinHttp.WinHttpRequest.5.1', description: 'Windows HTTP Request COM client' },
];

export function listComServers(_refresh = false): ComServerEntry[] {
  if (process.platform !== 'win32') return [];
  return [...COMMON_COM_SERVERS].sort((a, b) => a.progId.localeCompare(b.progId));
}

export async function inspectCom(
  req: { path?: string; progId?: string; clsid?: string; baseDir?: string | null },
  station?: StationDoc,
): Promise<ComInspectResult> {
  if (process.platform !== 'win32') {
    return { ok: false, types: [], error: 'ActiveX/COM introspection is available on Windows only.' };
  }
  try {
    const resolvedPath = req.path ? resolvePathAgainst(req.path.trim(), req.baseDir, station) : undefined;
    const raw = (await comAdapter.describeCom({
      path: resolvedPath ?? undefined,
      progId: req.progId?.trim() || undefined,
      clsid: req.clsid?.trim() || undefined,
    })) as { ok?: boolean; server?: string; types?: ComTypeInfo[] };
    return {
      ok: Boolean(raw.ok ?? true),
      server: raw.server ?? req.progId ?? req.path,
      types: Array.isArray(raw.types) ? raw.types : [],
    };
  } catch (e) {
    return { ok: false, types: [], error: e instanceof Error ? e.message : String(e) };
  }
}
