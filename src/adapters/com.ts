// ActiveX/COM adapter (Task 36). Windows only: objects are created (or attached to) and called by late binding
// in the .NET host's COM interop path (hosts/dotnet-host, class Com). Everywhere else the adapter loads and saves
// the step and raises the plan A4 run-time error.
//
// ModuleCall fields this adapter reads:
//   className | extra.progId   the Automation server's ProgID ("Scripting.Dictionary"); or extra.clsid
//   extra.objectRef            lookup of the Reference variable that holds the object
//   extra.create               'create' | 'attach' | 'attachOrCreate' | 'none' (use the object in objectRef)
//   member                     method or property; extra.memberKind 'method' | 'property'; extra.access 'get' | 'set'
//   params                     in params in order are the arguments; a return param stores the result
import { AdapterError, type AdapterCallResult, type StepExec } from '../engine/contracts';
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall } from '../shared/model/doc';
import { dotnetAdapter, type DotNetAdapter } from './dotnet';
import { assignValue, moduleContext, ModuleNotSupportedError, notSupportedMessage, resolveTarget, type HostedAdapter } from './framework';
import { fromWire, toExprValue, toWire, type Wire } from './wire';

export type ComCreateMode = 'create' | 'attach' | 'attachOrCreate' | 'none';

export interface ComRequest {
  method: 'com.create' | 'com.invoke';
  params: Record<string, unknown>;
}

/** Placeholder the invoke request uses for "the object the create request just made". */
export const CREATED = '$created';

/**
 * Shapes the host requests for one ActiveX/COM step. Pure, so it is tested on every platform.
 * `currentRef` is the handle already in the object reference variable (or null).
 */
export function shapeComRequests(module: ModuleCall, inputs: Record<string, ExprValue>, currentRef: string | null): ComRequest[] {
  const x = module.extra ?? {};
  const progId = (x.progId as string | undefined) ?? module.className ?? '';
  const clsid = x.clsid as string | undefined;
  const mode: ComCreateMode = (x.create as ComCreateMode | undefined) ?? (currentRef ? 'none' : 'create');
  const out: ComRequest[] = [];
  if (mode !== 'none') {
    if (!progId && !clsid) throw new AdapterError('This ActiveX/COM step names no automation server (ProgID or CLSID).');
    out.push({ method: 'com.create', params: { ...(clsid ? { clsid } : { progId }), mode } });
  } else if (!currentRef) {
    throw new AdapterError(`The object reference ${String(x.objectRef ?? '')} is empty. Create the object first.`.replace(' .', '.'));
  }
  const member = module.member ?? '';
  if (member) {
    const memberKind = (x.memberKind as string | undefined) ?? 'method';
    const kind = memberKind === 'property' ? ((x.access as string | undefined) === 'set' ? 'set' : 'get') : 'method';
    const args: Wire[] = module.params.filter((p) => p.direction === 'in' || p.direction === 'inout').map((p) => (p.name in inputs ? toWire(inputs[p.name]) : null));
    if (kind === 'set' && args.length !== 1) throw new AdapterError(`Setting the property ${member} takes exactly one value.`);
    out.push({ method: 'com.invoke', params: { instance: mode === 'none' ? currentRef : CREATED, member, kind, args } });
  }
  return out;
}

export class ComAdapter implements HostedAdapter {
  id = 'ActiveX';
  displayName = 'ActiveX/COM';

  constructor(private host: DotNetAdapter = dotnetAdapter) {}

  unsupportedReason(platform: NodeJS.Platform): string | null {
    return platform === 'win32' ? null : notSupportedMessage(this.id);
  }

  async call(module: ModuleCall, inputs: Record<string, ExprValue>, sx: StepExec): Promise<AdapterCallResult> {
    if (process.platform !== 'win32') throw new ModuleNotSupportedError(this.id);
    const ctx = moduleContext(sx);
    const refLookup = String(module.extra?.objectRef ?? '').trim();
    const ref = refLookup ? resolveTarget(sx, refLookup) : undefined;
    if (refLookup && !ref) throw new AdapterError(`Object reference: unknown variable or property "${refLookup}".`);
    const current = typeof ref?.value === 'string' && ref.value ? ref.value : null;
    const requests = shapeComRequests(module, inputs, current);
    const client = this.host.host('core');
    const t0 = performance.now();
    let created: string | null = null;
    let result: Wire = null;
    for (const r of requests) {
      const params = { ...r.params };
      if (params.instance === CREATED) params.instance = created;
      const raw = await client.request(r.method, params, { signal: sx.signal, executionId: ctx.executionId }) as Wire;
      if (r.method === 'com.create') created = (raw as { $ref: string }).$ref;
      else result = raw;
    }
    const moduleTimeMs = performance.now() - t0;
    if (created && ref) assignValue(ref, created);
    const outputs: Record<string, ExprValue> = {};
    const ret = module.params.find((p) => p.direction === 'return');
    if (ret) outputs[ret.name] = toExprValue(fromWire(result, ret.name), ret.name);
    return { outputs, moduleTimeMs };
  }

  async describeCom(req: { path?: string; progId?: string; clsid?: string }): Promise<unknown> {
    if (process.platform !== 'win32') throw new ModuleNotSupportedError(this.id);
    return this.host.host('core').request('com.describe', req);
  }

  abort(executionId: string): void {
    this.host.abort(executionId);
  }
}

export const comAdapter = new ComAdapter();
