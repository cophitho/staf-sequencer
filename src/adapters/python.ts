// Python adapter (Task 33). Code modules run out of process in CPython (hosts/python-host/host.py), one process per
// interpreter session: Global, Per Execution, Per Thread, or a session held in an Object Reference variable
// (NI python-interpreter-sessions). Objects stay in the session that made them; steps hold them as handles in
// Reference variables. Containers go to Python as dicts (or tuples on request), arrays as lists (or NumPy arrays).
//
// ModuleCall fields this adapter reads:
//   path                    .py file or package folder (relative paths resolve through the search directories)
//   member | entry          function or attribute name
//   className               class (dotted for inner classes)
//   extra.scope             'module' | 'class' | 'instance'            (Operation Scope)
//   extra.operation         'call' | 'get' | 'set' | 'create'          (Operation Type)
//   extra.instance          lookup of the Reference holding the class instance (Class Instance)
//   extra.interpreter       'adapter' | 'global' | 'perExecution' | 'perThread' | 'objectReference'
//   extra.interpreterRef    lookup of the Reference holding an interpreter session
//   extra.createInterpreter create the session when that Reference is empty
//   extra.pythonPath / extra.venv / extra.pythonVersion
//   params[].type           Parameter Type hint: Dict, Tuple, List, NumPy Array, int, SequenceContext...
import { randomUUID } from 'node:crypto';
import { join, win32 } from 'node:path';
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall } from '../shared/model/doc';
import { adapterSettings, type PythonInterpreterMode } from './config';
import { assignValue, moduleContext, resolveTarget, type HostedAdapter, type ModuleContext } from './framework';
import { HostPool, hostsDir, type HostClient, type HostSpec } from './host-client';
import { resolveModulePath, stationSearchDirectories } from './search-dirs';
import { fromWire, toExprValue, toWire, type Wire } from './wire';
import { contextToken, handleShimRequest, isContextParam, shimEnabled } from './api-shim';

export type PythonSessionMode = PythonInterpreterMode | 'objectReference';

export interface PythonInterpreter {
  /** Executable to run. */
  command: string;
  /** Extra arguments before the host script (Windows `py -3.12`). */
  prefixArgs: string[];
  venv?: string;
}

/** Picks the interpreter: explicit path, then a virtual environment, then a version, then the default. */
export function pickInterpreter(
  opts: { pythonPath?: string; venv?: string; version?: string }, platform: NodeJS.Platform = process.platform,
): PythonInterpreter {
  if (opts.pythonPath) return { command: opts.pythonPath, prefixArgs: [], venv: opts.venv || undefined };
  if (opts.venv) {
    const exe = platform === 'win32' ? win32.join(opts.venv, 'Scripts', 'python.exe') : join(opts.venv, 'bin', 'python');
    return { command: exe, prefixArgs: [], venv: opts.venv };
  }
  if (opts.version) {
    return platform === 'win32' ? { command: 'py', prefixArgs: [`-${opts.version}`] } : { command: `python${opts.version}`, prefixArgs: [] };
  }
  return { command: platform === 'win32' ? 'python' : 'python3', prefixArgs: [] };
}

/** The host key a step's session maps to. Keys encode the sharing rule; the pool keeps one process per key. */
export function sessionKey(mode: PythonSessionMode, interp: PythonInterpreter, ctx: ModuleContext, refSession?: string): string {
  const exe = [interp.command, ...interp.prefixArgs].join(' ');
  switch (mode) {
    case 'global': return `global|${exe}`;
    case 'perExecution': return `exec:${ctx.executionId}|${exe}`;
    case 'perThread': return `thread:${ctx.executionId}:${ctx.threadId}|${exe}`;
    case 'objectReference': return `ref:${refSession}|${exe}`;
  }
}

export const PY_SESSION_PREFIX = 'pysession:';

interface Prepared {
  host: HostClient;
  key: string;
  modulePath: string;
}

export class PythonAdapter implements HostedAdapter {
  id = 'Python';
  displayName = 'Python';
  private sessionIds = new Map<string, string>();
  private interpByKey = new Map<string, PythonInterpreter>();
  private ownerByKey = new Map<string, string | undefined>();
  readonly pool = new HostPool((key) => this.spec(key));
  private nextSession = 1;

  unsupportedReason(): string | null {
    return null;   // plan A4: Python runs on every platform
  }

  private spec(key: string): HostSpec {
    const interp = this.interpByKey.get(key) ?? pickInterpreter({});
    const sid = this.sessionIds.get(key) ?? 's0';
    return {
      name: 'Python host',
      command: interp.command,
      args: [...interp.prefixArgs, join(hostsDir(), 'python-host', 'host.py')],
      env: {
        SQ_PY_SESSION: sid,
        SQ_API_SHIM_PY: join(hostsDir(), 'api-shim', 'python'),
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONIOENCODING: 'utf-8',
        ...(interp.venv ? { VIRTUAL_ENV: interp.venv } : {}),
      },
      startupTimeoutMs: 20_000,
    };
  }

  private host(key: string, interp: PythonInterpreter, owner: string | undefined): HostClient {
    if (!this.sessionIds.has(key)) this.sessionIds.set(key, `s${this.nextSession++}`);
    this.interpByKey.set(key, interp);
    this.ownerByKey.set(key, owner);
    const h = this.pool.get(key, owner);
    h.onRequest ??= (method, params) => {
      if (method !== 'ctx') throw new Error(`Unknown host request ${method}.`);
      return handleShimRequest(params as Record<string, unknown>);
    };
    return h;
  }

  /** Resolves the session for a step, creating an Object Reference session when the step asks for it. */
  private session(module: ModuleCall, sx: StepExec | null, ctx: ModuleContext): { host: HostClient; key: string } {
    const s = adapterSettings().python;
    const x = module.extra ?? {};
    const interp = pickInterpreter({
      pythonPath: (x.pythonPath as string) || s.pythonPath,
      venv: (x.venv as string) || s.venv,
      version: (x.pythonVersion as string) || s.version,
    });
    const chosen = (x.interpreter as string | undefined) ?? 'adapter';
    const mode: PythonSessionMode = chosen === 'adapter' ? s.interpreter : (chosen as PythonSessionMode);
    if (mode === 'objectReference') {
      const lookup = String(x.interpreterRef ?? '').trim();
      if (!lookup || !sx) throw new AdapterError('This step uses an Object Reference interpreter session but names no Interpreter Reference.');
      const ref = resolveTarget(sx, lookup);
      if (!ref) throw new AdapterError(`Interpreter Reference: unknown variable or property "${lookup}".`);
      let id = typeof ref.value === 'string' && ref.value.startsWith(PY_SESSION_PREFIX) ? ref.value.slice(PY_SESSION_PREFIX.length) : '';
      if (!id) {
        if (!x.createInterpreter) throw new AdapterError(`The Interpreter Reference ${lookup} holds no Python interpreter session.`);
        id = randomUUID();
        assignValue(ref, PY_SESSION_PREFIX + id);
      }
      const key = sessionKey(mode, interp, ctx, id);
      return { host: this.host(key, interp, undefined), key };
    }
    const key = sessionKey(mode, interp, ctx);
    const owner = mode === 'global' ? undefined : ctx.executionId;
    return { host: this.host(key, interp, owner), key };
  }

  private async prepare(module: ModuleCall, sx: StepExec | null, ctx: ModuleContext): Promise<Prepared> {
    if (!module.path) throw new AdapterError('This Python step names no module.');
    const { host, key } = this.session(module, sx, ctx);
    const station = sx?.services.station;
    const dirs = stationSearchDirectories(station);
    const sctx = { sequenceFilePath: ctx.sequenceFilePath, workspacePath: ctx.workspacePath };
    let hit = resolveModulePath(module.path, dirs, sctx, { allowDirs: true });
    if (!hit) {
      // NI order: search directories, then the venv's and the interpreter's own search paths.
      const info = (await host.request('sessionInfo', {}, { executionId: ctx.executionId })) as { path: string[] };
      hit = resolveModulePath(module.path, [], sctx, { allowDirs: true, extraDirs: info.path.filter(Boolean) });
    }
    if (!hit) throw new AdapterError(`Python module not found: ${module.path}. Check the search directories.`, -17003);
    return { host, key, modulePath: hit.path };
  }

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    const ctx = moduleContext(sx);
    const { host, modulePath } = await this.prepare(module, sx, ctx);
    const x = module.extra ?? {};
    const op = (x.operation as string) ?? 'call';
    const scope = (x.scope as string) ?? (module.className ? (x.instance ? 'instance' : 'class') : 'module');
    const name = module.member ?? module.entry ?? '';

    let instance: string | undefined;
    if (scope === 'instance') {
      const lookup = String(x.instance ?? '').trim();
      const ref = lookup ? resolveTarget(sx, lookup) : undefined;
      if (!ref) throw new AdapterError(`Class Instance: unknown variable or property "${lookup}".`);
      if (typeof ref.value !== 'string' || !ref.value) throw new AdapterError(`The Class Instance reference ${lookup} is empty. Create the class instance first.`);
      instance = ref.value;
    }

    // Positional arguments in parameter order (NI: no keyword arguments, no default values).
    const argParams = module.params.filter((p) => p.direction === 'in' || p.direction === 'inout' || p.direction === 'out');
    const tokens: string[] = [];
    const args: Wire[] = argParams.map((p) => {
      if (isContextParam(p)) {
        if (!shimEnabled()) throw new AdapterError('This step passes the sequence context to Python. Turn on the API shim (SQ_ENABLE_API_SHIM=1) to allow it.');
        const t = contextToken(sx);
        tokens.push(t);
        return { $ctx: t };
      }
      return p.name in inputs ? toWire(inputs[p.name]) : null;
    });
    const hints = argParams.map((p) => pyHint(p.type, adapterSettings().python.passArrayOfNumbersAs, inputs[p.name]));

    const t0 = performance.now();
    let raw: unknown;
    try {
      raw = await host.request('call', {
        module: modulePath, scope, op, name, className: module.className ?? '', instance, args, hints,
        reloadModified: adapterSettings().python.reloadModifiedModules,
      }, { signal: sx.signal, executionId: ctx.executionId });
    } finally {
      for (const t of tokens) contextToken.release(t);
    }
    const moduleTimeMs = performance.now() - t0;

    const outputs: Record<string, ExprValue> = {};
    const wrapped = raw && typeof raw === 'object' && !Array.isArray(raw) && '$result' in (raw as object)
      ? (raw as { $result: Wire; $args: (Wire | null)[] }) : { $result: raw as Wire, $args: [] };
    const ret = module.params.find((p) => p.direction === 'return');
    if (ret) outputs[ret.name] = toExprValue(fromWire(wrapped.$result, ret.name), ret.name);
    argParams.forEach((p, i) => {
      if ((p.direction === 'inout' || p.direction === 'out') && wrapped.$args[i] !== null && wrapped.$args[i] !== undefined) {
        outputs[p.name] = toExprValue(fromWire(wrapped.$args[i], p.name), p.name);
      }
    });
    return { outputs, moduleTimeMs };
  }

  async preload(module: ModuleCall, ctx: ModuleContext): Promise<void> {
    // NI: the load option applies only to the Global session; other sessions load dynamically.
    const { host, modulePath } = await this.prepare(module, null, ctx).catch((e) => { throw e; });
    await host.request('eval', { module: modulePath, expr: 'None' }, { executionId: ctx.executionId });
  }

  async unloadModule(module: ModuleCall, ctx: ModuleContext): Promise<void> {
    if (!module.path) return;
    const s = adapterSettings().python;
    const chosen = (module.extra?.interpreter as string | undefined) ?? 'adapter';
    const mode = chosen === 'adapter' ? s.interpreter : chosen;
    if (mode === 'global') return;   // NI: modules loaded in the Global session cannot be unloaded
    for (const [key, host] of this.pool.entries()) {
      if (this.ownerByKey.get(key) === ctx.executionId && host.alive) await host.request('unload', { module: module.path }).catch(() => {});
    }
  }

  /** Releases object handles (when a Reference variable is cleared or goes out of scope). */
  async release(handles: string[]): Promise<void> {
    const bySession = new Map<string, string[]>();
    for (const h of handles) {
      const sid = h.split(':')[1];
      bySession.set(sid, [...(bySession.get(sid) ?? []), h]);
    }
    for (const [key, host] of this.pool.entries()) {
      const list = bySession.get(this.sessionIds.get(key) ?? '');
      if (list && host.alive) await host.request('release', { handles: list }).catch(() => {});
    }
  }

  /** Ends an Object Reference session (its variable was released). */
  closeSession(refValue: string): void {
    const id = refValue.startsWith(PY_SESSION_PREFIX) ? refValue.slice(PY_SESSION_PREFIX.length) : refValue;
    for (const [key] of this.pool.entries()) if (key.startsWith(`ref:${id}|`)) this.pool.delete(key);
  }

  async unload(executionId: string): Promise<void> {
    this.pool.release(executionId);
    for (const [key, owner] of this.ownerByKey) if (owner === executionId) { this.ownerByKey.delete(key); this.interpByKey.delete(key); }
  }

  abort(executionId: string): void {
    this.pool.abort(executionId);
  }

  disposeAll(): void {
    this.pool.disposeAll();
  }
}

/** The Parameter Type hint the host uses to build the Python value. */
export function pyHint(type: string | undefined, arraysAs: 'list' | 'numpy', value: ExprValue | undefined): string | null {
  const t = (type ?? '').replace(/\s+/g, '').toLowerCase();
  if (t === 'numpyarray' || t === 'numpy' || t === 'ndarray') return 'NumPyArray';
  if (t === 'list') return 'List';
  if (t === 'tuple') return 'Tuple';
  if (t === 'dict') return 'Dict';
  if (t === 'int' || t === 'int64' || t === 'uint64') return 'int';
  if (arraysAs === 'numpy' && Array.isArray(value) && value.every((v) => typeof v === 'number' || typeof v === 'bigint')) return 'NumPyArray';
  if (arraysAs === 'numpy' && value && typeof value === 'object' && !Array.isArray(value) && (value as { kind?: string }).kind === 'Array'
    && ((value as { elementType?: { kind: string } }).elementType?.kind === 'Number')) return 'NumPyArray';
  return null;
}

export const pythonAdapter = new PythonAdapter();
