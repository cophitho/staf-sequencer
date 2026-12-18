// LabVIEW (Task 37) and LabFlow program (Task 38) adapters. Both run in hosts/labflow-host: LabFlow's engine, plus
// its VI importer for LabVIEW steps, in a separate Node process (bundled by hosts/labflow-host/build.mjs).
//
// LabVIEW routes, in the order adapterSettings().labview.routes gives:
//   labflow   the VI is read and translated by LabFlow's VI importer, then runs in the LabFlow engine
//             (extra.decoded: a decoded VI JSON file, for VIs already decoded, and for tests)
//   runtime   the VI runs in the user's LabVIEW Runtime through the LabVIEW bridge gateway
//             (adapterSettings().labview.bridgeResource LVBRIDGE::host::port, token in extra.bridgeToken or SQ_LVBRIDGE_TOKEN)
// LabFlow program steps (.lfp) skip the import and run the program directly.
//
// Parameters are matched to panel items by label: params[].name is the control or indicator label (NI's
// LabVIEW VI Call parameters). Clusters map to containers field by field (by name, then by position); an output
// cluster is written back into the container the parameter names, keeping its field order.
//
// LabVIEW is a trademark of National Instruments.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall } from '../shared/model/doc';
import { adapterSettings } from './config';
import { moduleContext, ModuleNotSupportedError, type HostedAdapter, type ModuleContext } from './framework';
import { HostPool, hostsDir, nodeCommand, type HostClient, type HostSpec } from './host-client';
import { callViaDirectTcpBridge, callViaLabviewCli, callViaWindowsActiveX, detectLabviewInstall } from './labview-direct';
import { NativeAdapter } from './native';
import { resolveModulePath, stationSearchDirectories } from './search-dirs';
import { fromWire, toExprValue, toWire, type Wire } from './wire';

export interface LabflowPort { id: string; label: string; type: unknown; value: unknown }
export interface LabflowDescription { root: string; name: string; inputs: LabflowPort[]; outputs: LabflowPort[]; warnings: string[] }
interface RunReply { status: string; outputs: Record<string, Wire>; ms: number; warnings: string[] }

/** Where build.mjs writes the bundled host. */
export function labflowHostFile(): string {
  return join(hostsDir(), 'labflow-host', 'bin', 'publish', 'host.mjs');
}

/** One host for both adapters, so an imported VI stays loaded between steps. */
const pool = new HostPool((): HostSpec => {
  const file = labflowHostFile();
  if (!existsSync(file)) throw new AdapterError('The LabFlow host is not built. Run: node scripts/build-hosts.mjs --only labflow');
  const node = nodeCommand();
  const root = adapterSettings().labflowRoot;
  return { name: 'LabFlow host', command: node.command, args: [file], env: { ...node.env, ...(root ? { SQ_LABFLOW_ROOT: root } : {}) }, startupTimeoutMs: 30_000 };
});

function labflowHost(): HostClient {
  return pool.get('labflow');
}

/** Inputs keyed by panel label, as wire values. Out parameters carry nothing. */
export function shapeInputs(module: ModuleCall, inputs: Record<string, ExprValue>): Record<string, Wire> {
  const out: Record<string, Wire> = {};
  for (const p of module.params) {
    if (p.direction === 'out' || p.direction === 'return') continue;
    if (p.useDefault) continue;   // "Use default": the control keeps its saved value
    if (p.name in inputs) out[p.name] = toWire(inputs[p.name]);
  }
  return out;
}

/** Outputs for the parameters the step wires, matched to indicators by label. */
export function mapOutputs(module: ModuleCall, raw: Record<string, Wire>): Record<string, ExprValue> {
  const outputs: Record<string, ExprValue> = {};
  const labels = Object.keys(raw);
  for (const p of module.params) {
    if (p.direction === 'in') continue;
    const key = p.name in raw ? p.name : labels.find((l) => l.toLowerCase() === p.name.toLowerCase());
    if (key === undefined) {
      if (p.direction === 'out' || p.direction === 'return') throw new AdapterError(`The program has no indicator named "${p.name}".`);
      continue;
    }
    outputs[p.name] = toExprValue(fromWire(raw[key], p.name), p.name);
  }
  return outputs;
}

abstract class LabflowBase implements HostedAdapter {
  abstract id: string;
  abstract displayName: string;
  /** Imported programs by file path and modification time. */
  protected programs = new Map<string, { key: string; program: string }>();

  unsupportedReason(): string | null {
    return null;
  }

  protected find(file: string | undefined, ctx: ModuleContext, sx: StepExec, what: string): string {
    if (!file) throw new AdapterError(`This step names no ${what}.`);
    const hit = resolveModulePath(file, stationSearchDirectories(sx.services.station),
      { sequenceFilePath: ctx.sequenceFilePath, workspacePath: ctx.workspacePath });
    if (!hit) throw new AdapterError(`${what[0].toUpperCase()}${what.slice(1)} not found: ${file}. Check the search directories.`, -17003);
    return hit.path;
  }

  protected async run(params: Record<string, unknown>, module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec, ctx: ModuleContext): Promise<AdapterCallResult> {
    const timeoutMs = typeof module.extra?.timeoutMs === 'number' ? module.extra.timeoutMs : undefined;
    const r = await labflowHost().request('runProgram', { ...params, inputs: shapeInputs(module, inputs), ...(timeoutMs ? { timeoutMs } : {}) },
      { signal: sx.signal, executionId: ctx.executionId }) as RunReply;
    for (const w of r.warnings ?? []) sx.services.output?.(`${this.displayName}: ${w}`);
    return { outputs: mapOutputs(module, r.outputs), moduleTimeMs: r.ms };
  }

  abstract call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult>;

  async unloadModule(module: ModuleCall): Promise<void> {
    const h = pool.peek('labflow');
    for (const [path, p] of this.programs) {
      if (module.path && !path.endsWith(module.path.replace(/^.*[\\/]/, ''))) continue;
      this.programs.delete(path);
      if (h?.alive) await h.request('release', { program: p.program }).catch(() => {});
    }
  }

  abort(executionId: string): void {
    pool.abort(executionId);
  }

  disposeAll(): void {
    this.programs.clear();
    pool.disposeAll();
  }
}

export class LabflowProgramAdapter extends LabflowBase {
  id = 'LabFlow';
  displayName = 'LabFlow Program';

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    const path = this.find(module.path, ctx, sx, 'LabFlow program');
    return this.run({ path }, module, inputs, sx, ctx);
  }

  /** Panel items and connector, for the Module tab. */
  async describe(path: string): Promise<LabflowDescription> {
    return await labflowHost().request('describe', { path }) as LabflowDescription;
  }
}

export class LabviewAdapter extends LabflowBase {
  id = 'LabVIEW';
  displayName = 'LabVIEW';
  private dllAdapter = new NativeAdapter('DLL', 'LabVIEW Shared Library');

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    // LabVIEW Shared Libraries (.dll/.so/.dylib) run directly through the native adapter with zero LabFlow dependency.
    if (module.path && /\.(dll|so|dylib)$/i.test(module.path)) {
      return this.dllAdapter.call({ ...module, adapter: 'DLL' }, inputs, sx);
    }
    const routes = adapterSettings().labview.routes;
    const failures: string[] = [];
    for (const route of routes) {
      try {
        if (route === 'direct') return await this.viaDirect(module, inputs, sx, ctx);
        if (route === 'runtime') return await this.viaRuntime(module, inputs, sx, ctx);
        if (route === 'labflow') return await this.viaLabflow(module, inputs, sx, ctx);
      } catch (e) {
        // A VI that ran and failed is the step's error; only "this route cannot run it" falls through.
        if (!(e instanceof RouteUnavailable)) throw e;
        failures.push(e.message);
      }
    }
    throw new ModuleNotSupportedError(this.id, failures.join(' '));
  }

  /** Direct NI LabVIEW execution (Windows ActiveX VI Server or LabVIEWCLI.exe) — zero LabFlow dependency. */
  async viaDirect(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec, ctx: ModuleContext): Promise<AdapterCallResult> {
    const settings = adapterSettings().labview;
    if (settings.serverMode === 'bridge') {
      throw new RouteUnavailable('LabVIEW configured for bridge mode; trying Runtime Bridge.');
    }
    if (!module.path) throw new AdapterError('This step names no VI.');
    const viPath = this.find(module.path, ctx, sx, 'VI');
    const timeoutMs = typeof module.extra?.timeoutMs === 'number' ? module.extra.timeoutMs : undefined;
    const install = detectLabviewInstall();

    if (settings.serverMode === 'cli' || (settings.labviewPath && /labviewcli/i.test(settings.labviewPath))) {
      const cliPath = settings.labviewPath || install.cliExe;
      if (!cliPath || !existsSync(cliPath)) {
        throw new RouteUnavailable('LabVIEWCLI.exe was not found. Configure its path in LabVIEW Adapter Configuration.');
      }
      const r = await callViaLabviewCli({ cliPath, viPath, timeoutMs, signal: sx.signal });
      return { outputs: mapOutputs(module, r.outputs), moduleTimeMs: r.ms };
    }

    if (process.platform !== 'win32') {
      throw new RouteUnavailable('Direct LabVIEW ActiveX VI Server requires Windows with NI LabVIEW installed.');
    }
    const outputNames = module.params.filter((p) => p.direction !== 'in').map((p) => p.name);
    try {
      const r = await callViaWindowsActiveX({ viPath, inputs: shapeInputs(module, inputs), outputNames, timeoutMs, signal: sx.signal });
      return { outputs: mapOutputs(module, r.outputs), moduleTimeMs: r.ms };
    } catch (e) {
      const msg = (e as Error).message;
      if (/LabVIEW\.Application|CLSID|80040154|Cannot create ActiveX/i.test(msg)) {
        throw new RouteUnavailable(`NI LabVIEW ActiveX VI Server is not registered on this PC: ${msg}`);
      }
      throw e;
    }
  }

  /** Imports (once per file version) and runs the VI in LabFlow. */
  async viaLabflow(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec, ctx: ModuleContext): Promise<AdapterCallResult> {
    const decoded = module.extra?.decoded as string | undefined;
    const file = this.find(decoded ?? module.path, ctx, sx, decoded ? 'decoded VI' : 'VI');
    const st = statSync(file);
    const version = `${st.size}:${st.mtimeMs}`;
    let cached = this.programs.get(file);
    if (!cached || cached.key !== version) {
      let r: { program: string; warnings: string[] };
      try {
        r = decoded
          ? await labflowHost().request('importDecoded', { vis: decodedList(JSON.parse(readFileSync(file, 'utf8'))) }) as { program: string; warnings: string[] }
          : await labflowHost().request('importVi', { path: file }) as { program: string; warnings: string[] };
      } catch (e) {
        throw new RouteUnavailable(`LabFlow could not import ${file.replace(/^.*[\\/]/, '')}: ${(e as Error).message}`);
      }
      for (const w of r.warnings) sx.services.output?.(`LabVIEW import: ${w}`);
      cached = { key: version, program: r.program };
      this.programs.set(file, cached);
    }
    return this.run({ program: cached.program }, module, inputs, sx, ctx);
  }

  /** Runs the VI in the LabVIEW Runtime through direct TCP LVBRIDGE::host::port (no LabFlow host required). */
  async viaRuntime(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec, ctx: ModuleContext): Promise<AdapterCallResult> {
    const resource = (module.extra?.bridgeResource as string | undefined) || adapterSettings().labview.bridgeResource;
    if (!resource) {
      throw new RouteUnavailable(process.platform === 'win32'
        ? 'No LabVIEW bridge is set. Start the LabVIEW bridge gateway next to the LabVIEW Runtime and enter its address (LVBRIDGE::host::port) in the LabVIEW Adapter Configuration.'
        : 'No LabVIEW bridge is set. The LabVIEW Runtime runs on Windows: enter the address of a bridge gateway on that PC (LVBRIDGE::host::port).');
    }
    if (!module.path) throw new AdapterError('This step names no VI.');
    const token = (module.extra?.bridgeToken as string | undefined) ?? process.env.SQ_LVBRIDGE_TOKEN ?? '';
    const timeoutMs = typeof module.extra?.timeoutMs === 'number' ? module.extra.timeoutMs : undefined;
    const r = await callViaDirectTcpBridge({
      resource,
      token,
      viPath: module.path,
      inputs: shapeInputs(module, inputs),
      timeoutMs,
      signal: sx.signal,
    });
    const err = (r.error && typeof r.error === 'object' ? r.error : fromWire(r.error as Wire)) as { status?: boolean; code?: number; source?: string } | null;
    if (err && typeof err === 'object' && err.status) {
      throw new AdapterError(`${module.path}: ${err.source || 'the VI returned an error.'}`, err.code ?? -17000);
    }
    return { outputs: mapOutputs(module, r.outputs), moduleTimeMs: r.ms };
  }
}

class RouteUnavailable extends Error {}

function decodedList(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object' && Array.isArray((json as { vis?: unknown }).vis)) return (json as { vis: unknown[] }).vis;
  return [json];
}

export const labviewAdapter = new LabviewAdapter();
export const labflowAdapter = new LabflowProgramAdapter();
