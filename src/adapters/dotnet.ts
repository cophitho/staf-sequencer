// .NET adapter (Task 34). Assemblies run in hosts/dotnet-host (C#, reflection): constructors, static and instance
// methods, properties and fields, ref and out parameters, structs as containers, and objects kept in Reference
// variables as handles. One shared host per runtime, like TestStand's single process, so an object made in one
// execution can be used from StationGlobals in the next. .NET Framework assemblies need the Windows net48 host (A4).
//
// ModuleCall fields this adapter reads:
//   path                 assembly file (relative paths resolve through the search directories)
//   extra.assemblyName   or a runtime assembly by name ("System.Runtime"), when there is no file
//   className            full type name (nested types with '.' or '+')
//   member               method, property or field name
//   extra.memberKind     'method' | 'property' | 'field' | 'constructor' (default: method, constructor when no member)
//   extra.access         'get' | 'set' for properties and fields
//   extra.static         true for static members
//   extra.instance       lookup of the Reference holding the object (Class Object); constructors store into it
//   params[].type        declared .NET type, used for overload resolution; inout = ref, out = out
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall } from '../shared/model/doc';
import { contextToken, handleShimRequest, isContextParam, shimEnabled } from './api-shim';
import { adapterSettings } from './config';
import { assignValue, moduleContext, ModuleNotSupportedError, resolveTarget, type HostedAdapter } from './framework';
import { HostPool, hostsDir, type HostClient, type HostSpec } from './host-client';
import { resolveModulePath, stationSearchDirectories } from './search-dirs';
import { fromWire, toExprValue, toWire, type Wire } from './wire';

export type TargetFramework = { kind: 'framework' | 'core' | 'standard' | 'unknown'; version?: string };

/** Reads an assembly's TargetFrameworkAttribute from its bytes, without loading it. */
export function assemblyTargetFramework(bytes: Uint8Array): TargetFramework {
  const text = Buffer.from(bytes).toString('latin1');
  const m = /\.(NETFramework|NETCoreApp|NETStandard),Version=v([0-9.]+)/.exec(text);
  if (!m) {
    // Old Framework assemblies (before 4.0) carry no attribute; their metadata version string says v2.0 or v1.x.
    if (/v2\.0\.50727|v1\.1\.4322|v1\.0\.3705/.test(text)) return { kind: 'framework', version: '2.0' };
    return { kind: 'unknown' };
  }
  const kind = m[1] === 'NETFramework' ? 'framework' : m[1] === 'NETCoreApp' ? 'core' : 'standard';
  return { kind, version: m[2] };
}

/** Which host runs an assembly: the .NET 8+ host, or the Windows .NET Framework host. */
export function hostFor(tf: TargetFramework, platform: NodeJS.Platform): 'core' | 'fx' | null {
  if (tf.kind !== 'framework') return 'core';
  return platform === 'win32' ? 'fx' : null;
}

export class DotNetAdapter implements HostedAdapter {
  id = 'DotNet';
  displayName = '.NET';
  readonly pool = new HostPool((key) => this.spec(key));
  private tfCache = new Map<string, TargetFramework>();

  unsupportedReason(): string | null {
    return null;   // .NET 8+ assemblies run everywhere; Framework assemblies are checked per module
  }

  private spec(key: string): HostSpec {
    const dir = join(hostsDir(), 'dotnet-host');
    const env = { SQ_ENABLE_API_SHIM: process.env.SQ_ENABLE_API_SHIM, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };
    if (key === 'fx') {
      return { name: '.NET Framework host', command: join(dir, 'bin-fx', 'publish', 'TestSequencer.DotNetHost.exe'), args: [], env, startupTimeoutMs: 30_000 };
    }
    // scripts/build-hosts.mjs publishes to bin/publish (packaged as an extra resource).
    const dll = join(dir, 'bin', 'publish', 'TestSequencer.DotNetHost.dll');
    if (!existsSync(dll)) throw new AdapterError('The .NET host is not built. Run: node scripts/build-hosts.mjs --only dotnet');
    const dotnet = adapterSettings().dotnet.dotnetPath || 'dotnet';
    return { name: '.NET host', command: dotnet, args: [dll], env, startupTimeoutMs: 30_000 };
  }

  host(key: 'core' | 'fx'): HostClient {
    const h = this.pool.get(key);
    h.onRequest ??= (method, params) => {
      if (method !== 'ctx') throw new Error(`Unknown host request ${method}.`);
      return handleShimRequest(params as Record<string, unknown>);
    };
    return h;
  }

  private targetFramework(path: string): TargetFramework {
    let tf = this.tfCache.get(path);
    if (!tf) {
      try { tf = assemblyTargetFramework(readFileSync(path)); } catch { tf = { kind: 'unknown' }; }
      this.tfCache.set(path, tf);
    }
    return tf;
  }

  /** Resolves the assembly and picks the host for it. */
  locate(module: ModuleCall, sx: StepExec): { key: 'core' | 'fx'; assembly?: string; assemblyName?: string } {
    const name = module.extra?.assemblyName as string | undefined;
    if (!module.path) {
      if (name) return { key: 'core', assemblyName: name };
      throw new AdapterError('This .NET step names no assembly.');
    }
    const ctx = moduleContext(sx);
    const hit = resolveModulePath(module.path, stationSearchDirectories(sx.services.station), { sequenceFilePath: ctx.sequenceFilePath, workspacePath: ctx.workspacePath });
    if (!hit) {
      if (name) return { key: 'core', assemblyName: name };
      throw new AdapterError(`Assembly not found: ${module.path}. Check the search directories.`, -17003);
    }
    const tf = this.targetFramework(hit.path);
    const key = hostFor(tf, process.platform);
    if (!key) throw new ModuleNotSupportedError('DotNet', `${module.path} targets .NET Framework ${tf.version ?? ''}, which runs only on Windows.`.replace('  ', ' '));
    return { key, assembly: hit.path };
  }

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    const where = this.locate(module, sx);
    const x = module.extra ?? {};
    const memberKind = (x.memberKind as string) ?? (module.member ? 'method' : 'constructor');
    const isStatic = !!x.static;
    const kind = memberKind === 'constructor' ? 'ctor'
      : memberKind === 'property' || memberKind === 'field' ? ((x.access as string) === 'set' ? 'set' : 'get') : 'method';

    let instance: string | undefined;
    const instanceLookup = String(x.instance ?? '').trim();
    if (!isStatic && kind !== 'ctor') {
      const ref = instanceLookup ? resolveTarget(sx, instanceLookup) : undefined;
      if (!ref) throw new AdapterError(`Class Object: unknown variable or property "${instanceLookup}".`);
      if (typeof ref.value !== 'string' || !ref.value) throw new AdapterError(`The Class Object reference ${instanceLookup} is empty. Create the object first.`);
      instance = ref.value;
    }

    const argParams = module.params.filter((p) => p.direction !== 'return');
    const tokens: string[] = [];
    const args: Wire[] = argParams.map((p) => {
      if (isContextParam(p)) {
        if (!shimEnabled()) throw new AdapterError('This step passes the sequence context to .NET. Turn on the API shim (SQ_ENABLE_API_SHIM=1) to allow it.');
        const t = contextToken(sx);
        tokens.push(t);
        return { $ctx: t };
      }
      return p.direction === 'out' ? null : p.name in inputs ? toWire(inputs[p.name]) : null;
    });
    const argTypes = argParams.map((p) => p.type ?? null);

    const t0 = performance.now();
    let raw: unknown;
    try {
      raw = await this.host(where.key).request('call', {
        assembly: where.assembly, assemblyName: where.assemblyName, className: module.className ?? '', member: module.member ?? '',
        kind, isStatic, instance, args, argTypes,
      }, { signal: sx.signal, executionId: ctx.executionId });
    } finally {
      for (const t of tokens) contextToken.release(t);
    }
    const moduleTimeMs = performance.now() - t0;

    const wrapped = raw && typeof raw === 'object' && !Array.isArray(raw) && '$result' in (raw as object)
      ? (raw as { $result: Wire; $args: (Wire | null)[] }) : { $result: raw as Wire, $args: [] as (Wire | null)[] };
    const outputs: Record<string, ExprValue> = {};
    const ret = module.params.find((p) => p.direction === 'return');
    const result = toExprValue(fromWire(wrapped.$result, ret?.name ?? 'Value'), ret?.name ?? 'Value');
    if (ret) outputs[ret.name] = result;
    argParams.forEach((p, i) => {
      if ((p.direction === 'out' || p.direction === 'inout') && wrapped.$args[i] !== undefined && wrapped.$args[i] !== null) {
        outputs[p.name] = toExprValue(fromWire(wrapped.$args[i], p.name), p.name);
      }
    });
    if (kind === 'ctor' && instanceLookup) {
      // Create Object: the new object goes into the Class Object reference.
      const ref = resolveTarget(sx, instanceLookup);
      if (!ref) throw new AdapterError(`Class Object: unknown variable or property "${instanceLookup}".`);
      assignValue(ref, result);
    }
    return { outputs, moduleTimeMs };
  }

  /** Members of an assembly, for the Edit .NET Call dialog box. */
  describe(assembly: string, className?: string): Promise<unknown> {
    return this.host('core').request('describe', { assembly, className });
  }

  /** Enum names and values, for the Create/Update Custom Data Type from .NET Enum dialog box. */
  enumInfo(assembly: string, typeName: string): Promise<{ name: string; flags: boolean; values: { name: string; value: number }[] }> {
    return this.host('core').request('enumInfo', { assembly, typeName }) as Promise<{ name: string; flags: boolean; values: { name: string; value: number }[] }>;
  }

  async release(handles: string[]): Promise<void> {
    for (const [, h] of this.pool.entries()) if (h.alive) await h.request('release', { handles }).catch(() => {});
  }

  async unload(): Promise<void> {
    // Objects outlive an execution (they may sit in StationGlobals), so the shared host stays.
  }

  abort(executionId: string): void {
    this.pool.abort(executionId);
  }

  disposeAll(): void {
    this.pool.disposeAll();
  }
}

export const dotnetAdapter = new DotNetAdapter();
