// Pure Node module introspection service for the Step Settings Module tab (.NET GAC/Runtime,
// .NET class & member reflection, native DLL PE export table + C header parsing).
// Intentionally free of Electron imports so unit/integration tests run directly under Vitest.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve as resolvePath } from 'node:path';
import { cTypeName, parseHeader, peExports, peImageInfo } from '../adapters/c-proto';
import { assemblyTargetFramework, dotnetAdapter, type TargetFramework } from '../adapters/dotnet';
import type {
  DllFunctionInfo,
  DllInspectResult,
  DllParamInfo,
  DotNetInspectResult,
  DotNetTypeInfo,
  GacAssemblyEntry,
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

/** Inspects a .NET assembly (file path or runtime/GAC name) via the matching x86/x64 .NET host. */
export async function inspectDotNet(
  req: { path?: string; assemblyName?: string; baseDir?: string | null; className?: string },
  station?: StationDoc,
): Promise<DotNetInspectResult> {
  try {
    const rawPath = (req.path ?? '').trim();
    const rawName = (req.assemblyName ?? '').trim();
    const resolvedPath = rawPath ? resolvePathAgainst(rawPath, req.baseDir, station) : null;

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
    const resolvedPath = rawPath ? resolvePathAgainst(rawPath, req.baseDir, station) : null;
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

/** Inspects a native C/C++ DLL using its PE export directory and optional/auto-detected C header file. */
export function inspectDll(
  req: { path: string; header?: string; baseDir?: string | null },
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
    } else {
      headerPath = findAutoHeader(resolvedPath);
    }

    const functions: DllFunctionInfo[] = [];
    const seen = new Set<string>();

    if (headerPath && existsSync(headerPath)) {
      const parsed = parseHeader(readFileSync(headerPath, 'utf8'));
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
        functions.push({
          name: fn.name,
          convention: fn.convention,
          returnType: cTypeName(fn.ret),
          params,
          fromHeader: true,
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
