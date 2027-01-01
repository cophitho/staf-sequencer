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
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { field, type PropertyObject } from '../shared/model/property';
import { contextToken, handleShimRequest, isContextParam, shimEnabled } from './api-shim';
import { adapterSettings } from './config';
import { peImageInfo, type PeImageInfo } from './c-proto';
import { assignValue, moduleContext, ModuleNotSupportedError, resolveTarget, type HostedAdapter } from './framework';
import { HostPool, hostsDir, type HostClient, type HostSpec } from './host-client';
import { resolveModulePath, stationSearchDirectories } from './search-dirs';
import { fromWire, Handle, isPropertyObject, toExprValue, toWire, type Wire } from './wire';

type ExpandMode = 'none' | 'container' | 'both';

function fieldBindingsOf(p: ModuleParam): [string, string][] {
  const raw = p.extra?.fieldBindings;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out.push([k, v.trim()]);
  }
  return out;
}

function safeResolveTarget(sx: StepExec, lookup: string): PropertyObject | undefined {
  try { return resolveTarget(sx, lookup); } catch { return undefined; }
}

function expandModeFor(p: ModuleParam, sx: StepExec): ExpandMode {
  const hasBindings = fieldBindingsOf(p).length > 0;
  const target = p.valueExpr.trim() ? safeResolveTarget(sx, p.valueExpr.trim()) : undefined;
  if (target?.kind === 'Container') return 'container';
  if (hasBindings && target?.kind === 'Reference') return 'both';
  if (hasBindings) return 'container';
  return 'none';
}

function buildArgWire(p: ModuleParam, inputs: Record<string, ExprValue>, sx: StepExec): Wire {
  if (p.direction === 'out') return null;
  const base: Wire = p.name in inputs ? toWire(inputs[p.name]) : null;
  const bindings = fieldBindingsOf(p);
  if (bindings.length === 0) return base;
  const baseFields: Record<string, Wire> = base && typeof base === 'object' && !Array.isArray(base) && '$c' in base
    ? { ...(base.$c as Record<string, Wire>) }
    : {};
  for (const [member, expr] of bindings) {
    try {
      baseFields[member] = toWire(sx.evaluate(expr));
    } catch (e) {
      throw new AdapterError(`Parameter "${p.name}.${member}": ${(e as Error).message}`, -17300);
    }
  }
  return { $c: baseFields };
}

function applyOutputParam(
  p: ModuleParam,
  wireVal: Wire | null | undefined,
  outputs: Record<string, ExprValue>,
  sx: StepExec,
): void {
  const decoded = fromWire(wireVal, p.name);
  if (p.valueExpr.trim()) {
    outputs[p.name] = toExprValue(decoded, p.name);
  }
  const bindings = fieldBindingsOf(p);
  if (bindings.length === 0) return;
  const expanded = decoded instanceof Handle
    ? decoded.expanded
    : (isPropertyObject(decoded) && decoded.kind === 'Container' ? decoded : undefined);
  for (const [member, lookup] of bindings) {
    let target: PropertyObject | undefined;
    try { target = resolveTarget(sx, lookup); } catch (e) { throw new AdapterError(`Parameter "${p.name}.${member}": ${(e as Error).message}`, -17300); }
    if (!target) throw new AdapterError(`Parameter "${p.name}.${member}": unknown variable or property "${lookup}".`, -17300);
    if (!expanded) throw new AdapterError(`Parameter "${p.name}.${member}": returned value is null or could not be expanded.`, -17300);
    const sub = field(expanded, member);
    if (!sub) throw new AdapterError(`Parameter "${p.name}": returned object has no member "${member}".`, -17300);
    try {
      assignValue(target, toExprValue(sub, member));
    } catch (e) {
      throw new AdapterError(`Parameter "${p.name}.${member}" (${lookup}): ${(e as Error).message}`, -17300);
    }
  }
}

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

export type DotNetHostKey = 'core' | 'core-x86' | 'fx' | 'fx-x86';

/** Which host runs an assembly: the .NET 8+ host (x64/x86), or the Windows .NET Framework host (x64/x86). */
export function hostFor(tf: TargetFramework, platform: NodeJS.Platform, bitness: PeImageInfo['bitness'] = 'anycpu'): DotNetHostKey | null {
  if (tf.kind === 'framework') {
    if (platform !== 'win32') return null;
    return bitness === 'x86' ? 'fx-x86' : 'fx';
  }
  if (bitness === 'x86') {
    return platform === 'win32' ? 'core-x86' : null;
  }
  return 'core';
}

function defaultX86DotnetPath(): string {
  const configured = adapterSettings().dotnet.x86DotnetPath;
  if (configured) return configured;
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  return join(pf86, 'dotnet', 'dotnet.exe');
}

export class DotNetAdapter implements HostedAdapter {
  id = 'DotNet';
  displayName = '.NET';
  readonly pool = new HostPool((key) => this.spec(key));
  private tfCache = new Map<string, { tf: TargetFramework; bitness: PeImageInfo['bitness'] }>();

  unsupportedReason(): string | null {
    return null;   // .NET 8+ assemblies run everywhere; Framework and x86 assemblies are checked per module
  }

  private spec(key: string): HostSpec {
    const dir = join(hostsDir(), 'dotnet-host');
    const env = { SQ_ENABLE_API_SHIM: process.env.SQ_ENABLE_API_SHIM, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' };
    if (key === 'fx') {
      const exe = join(dir, 'bin-fx', 'publish', 'TestSequencer.DotNetHost.exe');
      if (!existsSync(exe)) throw new AdapterError('The .NET Framework (x64) host is not built. Run: node scripts/build-hosts.mjs --only dotnet');
      return { name: '.NET Framework host (x64)', command: exe, args: [], env, startupTimeoutMs: 30_000 };
    }
    if (key === 'fx-x86') {
      const exe = join(dir, 'bin-fx-x86', 'publish', 'TestSequencer.DotNetHost.exe');
      if (!existsSync(exe)) throw new AdapterError('The .NET Framework (x86) host is not built. Run: node scripts/build-hosts.mjs --only dotnet');
      return { name: '.NET Framework host (x86)', command: exe, args: [], env, startupTimeoutMs: 30_000 };
    }
    // scripts/build-hosts.mjs publishes to bin/publish (packaged as an extra resource).
    const dll = join(dir, 'bin', 'publish', 'TestSequencer.DotNetHost.dll');
    if (!existsSync(dll)) throw new AdapterError('The .NET host is not built. Run: node scripts/build-hosts.mjs --only dotnet');
    if (key === 'core-x86') {
      const dotnetX86 = defaultX86DotnetPath();
      if (!existsSync(dotnetX86)) {
        throw new AdapterError('This assembly requires 32-bit (x86) .NET. Install the Windows x86 .NET 8+ Runtime or set x86DotnetPath in the .NET Adapter Configuration.');
      }
      return { name: '.NET host (x86)', command: dotnetX86, args: [dll], env, startupTimeoutMs: 30_000 };
    }
    const dotnet = adapterSettings().dotnet.dotnetPath || 'dotnet';
    return { name: '.NET host', command: dotnet, args: [dll], env, startupTimeoutMs: 30_000 };
  }

  host(key: DotNetHostKey): HostClient {
    const h = this.pool.get(key);
    h.onRequest ??= (method, params) => {
      if (method !== 'ctx') throw new Error(`Unknown host request ${method}.`);
      return handleShimRequest(params as Record<string, unknown>);
    };
    return h;
  }

  private assemblyInfo(path: string): { tf: TargetFramework; bitness: PeImageInfo['bitness'] } {
    let info = this.tfCache.get(path);
    if (!info) {
      try {
        const bytes = readFileSync(path);
        const tf = assemblyTargetFramework(bytes);
        const pe = peImageInfo(bytes);
        info = { tf, bitness: pe?.bitness ?? 'anycpu' };
      } catch {
        info = { tf: { kind: 'unknown' }, bitness: 'anycpu' };
      }
      this.tfCache.set(path, info);
    }
    return info;
  }

  private hostKeyForPath(path: string): DotNetHostKey {
    if (!existsSync(path)) return 'core';
    const { tf, bitness } = this.assemblyInfo(path);
    return hostFor(tf, process.platform, bitness) ?? 'core';
  }

  /** Resolves the assembly and picks the host for it. */
  locate(module: ModuleCall, sx: StepExec): { key: DotNetHostKey; assembly?: string; assemblyName?: string } {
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
    const { tf, bitness } = this.assemblyInfo(hit.path);
    const key = hostFor(tf, process.platform, bitness);
    if (!key) {
      if (tf.kind === 'framework') {
        throw new ModuleNotSupportedError('DotNet', `${module.path} targets .NET Framework ${tf.version ?? ''}, which runs only on Windows.`.replace('  ', ' '));
      }
      throw new ModuleNotSupportedError('DotNet', `${module.path} requires 32-bit (x86) Windows to run.`);
    }
    return { key, assembly: hit.path };
  }

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    const where = this.locate(module, sx);
    const x = module.extra ?? {};
    const chainDef = Array.isArray(x.chain) && x.chain.length > 0
      ? (x.chain as { kind: 'ctor' | 'method' | 'get' | 'set'; member?: string; isStatic?: boolean }[])
      : null;
    if (chainDef) {
      const instanceLookup = String(x.instance ?? '').trim();
      const first = chainDef[0];
      let instance: string | undefined;
      if (!first.isStatic && first.kind !== 'ctor') {
        const ref = instanceLookup ? resolveTarget(sx, instanceLookup) : undefined;
        if (!ref) throw new AdapterError(`Class Object: unknown variable or property "${instanceLookup}".`);
        if (typeof ref.value !== 'string' || !ref.value) throw new AdapterError(`The Class Object reference ${instanceLookup} is empty. Create the object first.`);
        instance = ref.value;
      }
      const tokens: string[] = [];
      const segParams = chainDef.map((_, idx) => module.params.filter((p) => Number(p.extra?.segmentIndex ?? 0) === idx));
      const chainPayload = chainDef.map((seg, idx) => {
        const argParams = segParams[idx].filter((p) => p.direction !== 'return');
        const args: Wire[] = argParams.map((p) => {
          if (isContextParam(p)) {
            if (!shimEnabled()) throw new AdapterError('This step passes the sequence context to .NET. Turn on the API shim (SQ_ENABLE_API_SHIM=1) to allow it.');
            const t = contextToken(sx);
            tokens.push(t);
            return { $ctx: t };
          }
          return buildArgWire(p, inputs, sx);
        });
        const retParam = segParams[idx].find((p) => p.direction === 'return');
        const expandResult: ExpandMode = retParam ? expandModeFor(retParam, sx) : 'none';
        const expandArgs: ExpandMode[] = argParams.map((p) => (p.direction === 'out' || p.direction === 'inout' ? expandModeFor(p, sx) : 'none'));
        return {
          kind: seg.kind,
          member: seg.member ?? '',
          isStatic: !!seg.isStatic,
          args,
          argTypes: argParams.map((p) => p.type ?? null),
          expandResult,
          expandArgs,
        };
      });

      const t0 = performance.now();
      let raw: unknown;
      try {
        raw = await this.host(where.key).request('call', {
          assembly: where.assembly,
          assemblyName: where.assemblyName,
          className: module.className ?? '',
          instance,
          chain: chainPayload,
        }, { signal: sx.signal, executionId: ctx.executionId });
      } finally {
        for (const t of tokens) contextToken.release(t);
      }
      const moduleTimeMs = performance.now() - t0;
      const wrapped = raw as { $result?: Wire; $args?: (Wire | null)[]; $segments?: { $result: Wire; $args: (Wire | null)[] }[] };
      const segments = wrapped.$segments ?? [];
      const outputs: Record<string, ExprValue> = {};

      chainDef.forEach((_, idx) => {
        const segOut = segments[idx];
        if (!segOut) return;
        const ret = segParams[idx].find((p) => p.direction === 'return');
        if (ret) applyOutputParam(ret, segOut.$result, outputs, sx);
        const argParams = segParams[idx].filter((p) => p.direction !== 'return');
        argParams.forEach((p, ai) => {
          if ((p.direction === 'out' || p.direction === 'inout') && segOut.$args?.[ai] !== undefined && segOut.$args?.[ai] !== null) {
            applyOutputParam(p, segOut.$args[ai], outputs, sx);
          }
        });
      });

      if (first.kind === 'ctor' && instanceLookup && segments[0]) {
        const ref = resolveTarget(sx, instanceLookup);
        if (!ref) throw new AdapterError(`Class Object: unknown variable or property "${instanceLookup}".`);
        assignValue(ref, toExprValue(fromWire(segments[0].$result, 'Value'), 'Value'));
      }
      return { outputs, moduleTimeMs };
    }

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
      return buildArgWire(p, inputs, sx);
    });
    const argTypes = argParams.map((p) => p.type ?? null);
    const ret = module.params.find((p) => p.direction === 'return');
    const expandResult: ExpandMode = ret ? expandModeFor(ret, sx) : 'none';
    const expandArgs: ExpandMode[] = argParams.map((p) => (p.direction === 'out' || p.direction === 'inout' ? expandModeFor(p, sx) : 'none'));

    const t0 = performance.now();
    let raw: unknown;
    try {
      raw = await this.host(where.key).request('call', {
        assembly: where.assembly, assemblyName: where.assemblyName, className: module.className ?? '', member: module.member ?? '',
        kind, isStatic, instance, args, argTypes, expandResult, expandArgs,
      }, { signal: sx.signal, executionId: ctx.executionId });
    } finally {
      for (const t of tokens) contextToken.release(t);
    }
    const moduleTimeMs = performance.now() - t0;

    const wrapped = raw && typeof raw === 'object' && !Array.isArray(raw) && '$result' in (raw as object)
      ? (raw as { $result: Wire; $args: (Wire | null)[] }) : { $result: raw as Wire, $args: [] as (Wire | null)[] };
    const outputs: Record<string, ExprValue> = {};
    const result = toExprValue(fromWire(wrapped.$result, ret?.name ?? 'Value'), ret?.name ?? 'Value');
    if (ret) applyOutputParam(ret, wrapped.$result, outputs, sx);
    argParams.forEach((p, i) => {
      if ((p.direction === 'out' || p.direction === 'inout') && wrapped.$args[i] !== undefined && wrapped.$args[i] !== null) {
        applyOutputParam(p, wrapped.$args[i], outputs, sx);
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

  /** Members of an assembly, for the Step Settings Module tab and Edit .NET Call dialog box. */
  describe(assembly?: string, className?: string, assemblyName?: string, hostOverride?: DotNetHostKey): Promise<unknown> {
    const key = hostOverride ?? (assembly ? this.hostKeyForPath(assembly) : 'core');
    return this.host(key).request('describe', { assembly, assemblyName, className });
  }

  /** Members of a specific CLR type (including inherited & cross-assembly referenced types) for chained invocations. */
  describeType(typeName: string, assembly?: string, assemblyName?: string, hostOverride?: DotNetHostKey): Promise<unknown> {
    const key = hostOverride ?? (assembly ? this.hostKeyForPath(assembly) : 'core');
    return this.host(key).request('describeType', { assembly, assemblyName, typeName, includeInherited: true });
  }

  /** Enum names and values, for the Create/Update Custom Data Type from .NET Enum dialog box. */
  enumInfo(assembly: string, typeName: string): Promise<{ name: string; flags: boolean; values: { name: string; value: number }[] }> {
    return this.host(this.hostKeyForPath(assembly)).request('enumInfo', { assembly, typeName }) as Promise<{ name: string; flags: boolean; values: { name: string; value: number }[] }>;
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
