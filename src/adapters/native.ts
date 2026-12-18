// C/C++ DLL and LabWindows/CVI adapters (Task 35). Calls go through koffi in hosts/native-host (a separate Node
// process), so a crash or a hang in a DLL costs a host restart, never the engine. On macOS and Linux the adapter runs
// .dylib and .so libraries; a Windows DLL raises the plan A4 error. On Windows, 32-bit DLLs go to an x86 host.
//
// ModuleCall fields this adapter reads:
//   path                 library (Foo.dll also finds Foo.dylib / libFoo.dylib / Foo.so / libFoo.so off Windows)
//   member | entry       function name
//   extra.header         C header to read the prototype and structs from (relative to the library or search dirs)
//   extra.structs        { Name: { fields: [{ name, type }], pack? } } when there is no header
//   extra.callingConvention  'cdecl' | 'stdcall' | 'fastcall' | 'thiscall'
//   params[].type        C type ("double", "const char *", "int32_t *", "Point *", "char[64]") when there is no header
//   params[].extra       { arrayLength?, bufferSize? }
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join } from 'node:path';
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { isPropertyObject } from './wire';
import { adapterSettings } from './config';
import {
  CParseError, isUnixLibrary, parseCType, parseHeader, peMachine, type CFunction, type CHeader, type CType, type CallingConvention,
} from './c-proto';
import { moduleContext, ModuleNotSupportedError, type HostedAdapter, type ModuleContext } from './framework';
import { HostPool, hostsDir, nodeCommand, type HostSpec } from './host-client';
import { resolveModulePath, stationSearchDirectories } from './search-dirs';
import { fromWire, toExprValue, toWire, type Wire } from './wire';

/** Off Windows, a TestStand file's "Foo.dll" may have been rebuilt as Foo.dylib or libFoo.so. */
export function libraryCandidates(path: string, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') return [path];
  const ext = extname(path).toLowerCase();
  const stem = basename(path, extname(path));
  const dir = dirname(path);
  const join2 = (name: string): string => (dir === '.' ? name : join(dir, name));
  const unixExts = platform === 'darwin' ? ['.dylib', '.so'] : ['.so'];
  if (ext === '.dll') return [path, ...unixExts.flatMap((e) => [join2(`${stem}${e}`), join2(`lib${stem}${e}`)])];
  return [path];
}

/** Builds the call prototype from a header or from the step's parameter types. */
export function buildPrototype(module: ModuleCall, header: CHeader | null): CFunction {
  const name = module.member ?? module.entry ?? '';
  if (!name) throw new AdapterError('This step names no function.');
  const conv = (module.extra?.callingConvention as CallingConvention | undefined);
  const known = header ?? { structs: structsFromExtra(module.extra?.structs), typedefs: {}, defines: {} };
  const argParams = module.params.filter((p) => p.direction !== 'return');
  const retParam = module.params.find((p) => p.direction === 'return');
  if (header) {
    const fn = header.functions[name];
    if (!fn) throw new AdapterError(`Function ${name} is not declared in the header.`, -17003);
    if (fn.params.length !== argParams.length) {
      throw new AdapterError(`${name} takes ${fn.params.length} parameter(s) in the header, but the step passes ${argParams.length}.`);
    }
    return { ...fn, convention: conv ?? fn.convention };
  }
  const typeOf = (p: ModuleParam): CType => {
    if (!p.type) throw new AdapterError(`Parameter "${p.name}" has no C type. Give it one or point the step at a header.`);
    try { return parseCType(p.type, known); } catch (e) { throw new AdapterError(`Parameter "${p.name}": ${(e as Error).message}`); }
  };
  return {
    name,
    ret: retParam ? typeOf(retParam) : ((module.extra?.returnType as string | undefined) ? parseCType(module.extra!.returnType as string, known) : { k: 'void' }),
    params: argParams.map((p) => ({ name: p.name, type: typeOf(p) })),
    convention: conv ?? 'cdecl',
  };
}

function structsFromExtra(raw: unknown): CHeader['structs'] {
  const out: CHeader['structs'] = {};
  if (!raw || typeof raw !== 'object') return out;
  // Two passes so structs can nest in any order.
  const entries = Object.entries(raw as Record<string, { fields: { name: string; type: string }[]; pack?: number }>);
  for (let pass = 0; pass < 2; pass++) {
    for (const [name, def] of entries) {
      try {
        out[name] = { k: 'struct', name, fields: def.fields.map((f) => ({ name: f.name, type: parseCType(f.type, { structs: out }) })), ...(def.pack ? { pack: def.pack } : {}) };
      } catch (e) {
        if (pass === 1) throw new AdapterError(`Struct ${name}: ${(e as CParseError).message}`);
      }
    }
  }
  return out;
}

let koffiFrom: string | undefined;
function koffiPath(): string | undefined {
  if (koffiFrom === undefined) {
    try { koffiFrom = createRequire(import.meta.url).resolve('koffi'); } catch { koffiFrom = ''; }
  }
  return koffiFrom || undefined;
}

export class NativeAdapter implements HostedAdapter {
  readonly pool = new HostPool((key) => this.spec(key));
  private headers = new Map<string, { text: string; header: CHeader }>();

  constructor(public id: 'DLL' | 'CVI', public displayName: string) {}

  unsupportedReason(): string | null {
    return null;   // .dylib and .so run everywhere they exist; Windows DLLs are refused per module (plan A4)
  }

  private spec(key: string): HostSpec {
    const node = nodeCommand();
    const x86 = key === 'x86';
    if (x86) {
      const x86Node = adapterSettings().dll.x86NodePath;
      if (x86Node && existsSync(x86Node)) {
        return {
          name: 'native host (x86)',
          command: x86Node,
          args: [join(hostsDir(), 'native-host', 'host.mjs')],
          env: { SQ_KOFFI_FROM: koffiPath() },
        };
      }
      if (process.platform === 'win32') {
        const fxX86 = join(hostsDir(), 'dotnet-host', 'bin-fx-x86', 'publish', 'TestSequencer.DotNetHost.exe');
        if (existsSync(fxX86)) {
          return { name: 'native host (x86)', command: fxX86, args: ['--native'], startupTimeoutMs: 30_000 };
        }
        const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
        const dotnetX86 = adapterSettings().dotnet.x86DotnetPath || join(pf86, 'dotnet', 'dotnet.exe');
        const coreDll = join(hostsDir(), 'dotnet-host', 'bin', 'publish', 'TestSequencer.DotNetHost.dll');
        if (existsSync(dotnetX86) && existsSync(coreDll)) {
          return {
            name: 'native host (x86)',
            command: dotnetX86,
            args: [coreDll, '--native'],
            env: { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' },
            startupTimeoutMs: 30_000,
          };
        }
      }
      throw new AdapterError('This DLL is 32-bit. Build the x86 host (`node scripts/build-hosts.mjs --only dotnet`) or set the 32-bit Node path in the C/C++ DLL Adapter Configuration.');
    }
    return {
      name: 'native host',
      command: node.command,
      args: [join(hostsDir(), 'native-host', 'host.mjs')],
      env: { ...node.env, SQ_KOFFI_FROM: koffiPath() },
    };
  }

  /** Finds the library and decides which host can load it. */
  locate(module: ModuleCall, ctx: ModuleContext, station: StepExec['services']['station'] | undefined, platform = process.platform): { path: string; key: 'x64' | 'x86' } {
    if (!module.path) throw new AdapterError(`This ${this.displayName} step names no library.`);
    const dirs = stationSearchDirectories(station);
    const sctx = { sequenceFilePath: ctx.sequenceFilePath, workspacePath: ctx.workspacePath, platform };
    let found: string | null = null;
    for (const cand of libraryCandidates(module.path, platform)) {
      const hit = resolveModulePath(cand, dirs, sctx);
      if (!hit) continue;
      const head = readHead(hit.path);
      if (platform !== 'win32' && peMachine(head)) { found ??= hit.path; continue; }   // a Windows DLL; keep looking for a rebuilt one
      if (platform !== 'win32' && !isUnixLibrary(head)) continue;
      if (platform === 'win32') {
        const m = peMachine(head);
        return { path: hit.path, key: m === 'x86' && process.arch !== 'ia32' ? 'x86' : 'x64' };
      }
      return { path: hit.path, key: 'x64' };
    }
    if (found) {
      throw new ModuleNotSupportedError(this.id, `${basename(found)} is a Windows DLL. On this platform the adapter runs .dylib and .so libraries.`);
    }
    throw new AdapterError(`Library not found: ${module.path}. Check the search directories.`, -17003);
  }

  private header(module: ModuleCall, libPath: string, station: StepExec['services']['station'] | undefined, ctx: ModuleContext): CHeader | null {
    const h = module.extra?.header as string | undefined;
    if (!h) return null;
    const hit = resolveModulePath(h, [{ path: dirname(libPath), searchSubdirs: false, enabled: true }, ...stationSearchDirectories(station)],
      { sequenceFilePath: ctx.sequenceFilePath, workspacePath: ctx.workspacePath });
    if (!hit) throw new AdapterError(`Header not found: ${h}.`);
    const text = readFileSync(hit.path, 'utf8');
    const cached = this.headers.get(hit.path);
    if (cached && cached.text === text) return cached.header;
    const header = parseHeader(text);
    this.headers.set(hit.path, { text, header });
    return header;
  }

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    const { path, key } = this.locate(module, ctx, sx.services.station);
    const fn = buildPrototype(module, this.header(module, path, sx.services.station, ctx));
    const argParams = module.params.filter((p) => p.direction !== 'return');
    const args: Wire[] = argParams.map((p) => (p.direction === 'out' ? null : p.name in inputs ? toWire(inputs[p.name]) : null));
    const dirs = argParams.map((p) => p.direction);
    const arrayLens = argParams.map((p) => {
      const n = p.extra?.arrayLength;
      if (typeof n === 'number') return n;
      if (typeof n === 'string' && n.trim()) {
        const v = sx.evaluate(n);
        return typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : null;
      }
      const v = inputs[p.name];
      if (p.direction === 'out' && isPropertyObject(v) && v.kind === 'Array') return v.elements?.length ?? 0;
      return null;
    });
    // Out arrays take their size from the variable they write to.
    argParams.forEach((p, i) => {
      if (arrayLens[i] === null && p.direction === 'out' && p.valueExpr.trim()) {
        try {
          const v = sx.evaluate(p.valueExpr);
          if (isPropertyObject(v) && v.kind === 'Array') arrayLens[i] = v.elements?.length ?? 0;
        } catch { /* not an array */ }
      }
    });
    const bufferSizes = argParams.map((p) => (typeof p.extra?.bufferSize === 'number' ? p.extra.bufferSize : null));

    const t0 = performance.now();
    const raw = await this.pool.get(key).request('call', { library: path, fn, args, dirs, arrayLens, bufferSizes },
      { signal: sx.signal, executionId: ctx.executionId }) as { $result: Wire; $args: (Wire | null)[] };
    const moduleTimeMs = performance.now() - t0;

    const outputs: Record<string, ExprValue> = {};
    const ret = module.params.find((p) => p.direction === 'return');
    if (ret) outputs[ret.name] = toExprValue(fromWire(raw.$result, ret.name), ret.name);
    argParams.forEach((p, i) => {
      if (p.direction !== 'in' && raw.$args[i] !== null && raw.$args[i] !== undefined) outputs[p.name] = toExprValue(fromWire(raw.$args[i], p.name), p.name);
    });
    return { outputs, moduleTimeMs };
  }

  async unloadModule(module: ModuleCall, ctx: ModuleContext): Promise<void> {
    if (!module.path) return;
    try {
      const { path, key } = this.locate(module, ctx, undefined);
      const h = this.pool.peek(key);
      if (h?.alive) await h.request('unload', { library: path });
    } catch { /* nothing loaded */ }
  }

  abort(executionId: string): void {
    this.pool.abort(executionId);
  }

  disposeAll(): void {
    this.pool.disposeAll();
  }
}

function readHead(path: string): Uint8Array {
  try {
    const buf = readFileSync(path);
    return new Uint8Array(buf.buffer, buf.byteOffset, Math.min(buf.length, 4096));
  } catch {
    return new Uint8Array();
  }
}

export const dllAdapter = new NativeAdapter('DLL', 'C/C++ DLL');
/** CVI: the same path. On Windows the CVI run-time engine must be installed for CVI-built DLLs to load. */
export const cviAdapter = new NativeAdapter('CVI', 'LabWindows/CVI');

