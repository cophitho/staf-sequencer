// RemoteRunner over the engine API (Tasks 25 + 55): a Sequence Call step set to "Use Remote Computer" runs the
// call on another station through Executions.RunSequence. Loopback uses the plain local listener; any other
// host needs the mutual TLS credentials from <Config>/api.json ("client": { caCert, cert, key }).
// Limits: parameters are not sent yet (RunSequenceRequest.parameters_json is reserved), so by-reference
// arguments are not copied back; the far side loads filePath itself.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import type { RemoteCallRequest, RemoteCallResult, RemoteRunner } from '../engine/remote';
import type { Measurement, ResultRecord } from '../engine/contracts';
import type { StepStatus } from '../shared/model/doc';
import { DEFAULT_PORT, loadApi } from './api-server';

export interface ApiRemoteRunnerOptions {
  /** Login on the remote station (its users file decides what the call may do). */
  login: { loginName: string; password: string };
  localPort?: number;
  remotePort?: number;
  /** PEM files for remote hosts, resolved against configDir. */
  tls?: { caCert: string; cert: string; key: string };
  configDir?: string;
  protoPath?: string;
}

type Unary = (req: object, md: grpc.Metadata, opts: grpc.CallOptions, cb: (e: grpc.ServiceError | null, r: Record<string, unknown>) => void) => grpc.ClientUnaryCall;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '']);

function measurementOf(m: Record<string, unknown>): Measurement {
  const value = m['value'] === 'number' ? Number(m['number']) : m['value'] === 'boolean' ? Boolean(m['boolean']) : String(m['text'] ?? '');
  return { name: String(m['name'] ?? ''), value, units: String(m['units'] ?? '') || undefined, comp: (String(m['comp'] ?? '') || undefined) as Measurement['comp'], status: (String(m['status'] ?? '') || undefined) as Measurement['status'] } as Measurement;
}

/** Wire StepResult (testsequencer.v1) back to a ResultRecord. */
export function recordOf(r: Record<string, unknown>): ResultRecord {
  const code = Number(r['errorCode'] ?? 0);
  return {
    stepId: String(r['stepId'] ?? ''), stepName: String(r['stepName'] ?? ''), stepType: String(r['stepType'] ?? ''),
    status: String(r['status'] ?? '') as StepStatus, sequencePath: (r['sequencePath'] as string[]) ?? [], sequenceFile: String(r['sequenceFile'] ?? ''),
    group: (String(r['group'] ?? 'Main') || 'Main') as ResultRecord['group'],
    error: code || r['errorMsg'] ? { code, msg: String(r['errorMsg'] ?? '') } : undefined,
    measurements: ((r['measurements'] as Record<string, unknown>[]) ?? []).map(measurementOf),
    reportText: String(r['reportText'] ?? '') || undefined,
    startedAt: Number(r['startedAtMs'] ?? 0), durationMs: Number(r['durationMs'] ?? 0),
    simulated: Boolean(r['simulated']),
    children: ((r['children'] as Record<string, unknown>[]) ?? []).map(recordOf),
  } as ResultRecord;
}

export class ApiRemoteRunner implements RemoteRunner {
  private api: ReturnType<typeof loadApi>;
  constructor(private opts: ApiRemoteRunnerOptions) { this.api = loadApi(opts.protoPath); }

  private client(svc: string, host: string): grpc.Client & Record<string, Unary> {
    const local = LOOPBACK.has(host.toLowerCase());
    let creds = grpc.credentials.createInsecure();
    if (!local) {
      const t = this.opts.tls;
      if (!t) throw new Error(`Remote station "${host}" needs mutual TLS. Set client certificates in api.json.`);
      const read = (p: string) => { const f = resolve(this.opts.configDir ?? '.', p); if (!existsSync(f)) throw new Error(`Certificate file not found: ${f}`); return readFileSync(f); };
      creds = grpc.credentials.createSsl(read(t.caCert), read(t.key), read(t.cert));
    }
    const port = local ? this.opts.localPort ?? DEFAULT_PORT : this.opts.remotePort ?? DEFAULT_PORT + 1;
    const addr = host.includes(':') && !host.startsWith('[') && host.split(':').length === 2 ? host : `${local ? '127.0.0.1' : host}:${port}`;
    return new this.api[svc](addr, creds) as grpc.Client & Record<string, Unary>;
  }

  private unary(c: grpc.Client & Record<string, Unary>, method: string, req: object, md: grpc.Metadata, signal: AbortSignal): Promise<Record<string, unknown>> {
    return new Promise((res, rej) => {
      const call = (c[method] as Unary).call(c, req, md, {}, (e, r) => (e ? rej(e) : res(r)));
      signal.addEventListener('abort', () => call.cancel(), { once: true });
    });
  }

  async call(req: RemoteCallRequest, signal: AbortSignal): Promise<RemoteCallResult> {
    const path = req.filePath ?? req.file?.path ?? '';
    if (!path) return { status: 'Error', results: [], error: { code: -17500, msg: 'A remote call needs the sequence file path.' } };
    const users = this.client('Users', req.host);
    const execs = this.client('Executions', req.host);
    try {
      const login = await this.unary(users, 'Login', this.opts.login, new grpc.Metadata(), signal);
      if (!login['ok']) return { status: 'Error', results: [], error: { code: -17501, msg: `Remote login failed: ${String(login['error'] ?? '')}` } };
      const md = new grpc.Metadata();
      md.set('authorization', `Bearer ${String(login['sessionToken'])}`);
      const r = await this.unary(execs, 'RunSequence', { path, sequence: req.sequence, parametersJson: '', timeoutMs: 0 }, md, signal);
      void this.unary(users, 'Logout', {}, md, signal).catch(() => {});
      return { status: String(r['status'] ?? 'Error') as StepStatus, results: ((r['results'] as Record<string, unknown>[]) ?? []).map(recordOf) };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { status: 'Error', results: [], error: { code: -17502, msg: `Remote station "${req.host}": ${msg}` } };
    } finally {
      grpc.Client.prototype.close.call(users);
      grpc.Client.prototype.close.call(execs);
    }
  }
}
