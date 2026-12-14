// Remote sequence calls (Task 25): a Sequence Call step set to "Use Remote Computer" hands the call to a
// RemoteRunner. The station lane implements it over gRPC (testsequencer.v1); the far side runs the call
// with Engine.serveRemoteCall. Tests wire two in-process engines through a fake runner.
import type { PropertyObject } from '../shared/model/property';
import type { SequenceFileDoc, StepStatus } from '../shared/model/doc';
import type { ResultRecord } from './contracts';

export interface RemoteCallRequest {
  /** Host name or address of the remote Test Sequencer station. */
  host: string;
  /** The file to run, when the caller has it (the remote side may also load filePath itself). */
  file?: SequenceFileDoc | null;
  filePath?: string;
  sequence: string;
  /** The callee's Parameters container, already filled with the call's argument values. */
  parameters: PropertyObject;
}

export interface RemoteCallResult {
  status: StepStatus;
  results: ResultRecord[];
  /** Parameters after the call: by-reference arguments are copied back from here. */
  parameters?: PropertyObject;
  error?: { code: number; msg: string };
}

export interface RemoteRunner {
  call(req: RemoteCallRequest, signal: AbortSignal): Promise<RemoteCallResult>;
}

/** A runner that forwards to engines in this process by host name (tests, and loopback "localhost"). */
export class InProcessRemoteRunner implements RemoteRunner {
  constructor(private hosts: Record<string, { serveRemoteCall(req: RemoteCallRequest): Promise<RemoteCallResult> }>) {}
  async call(req: RemoteCallRequest): Promise<RemoteCallResult> {
    const h = this.hosts[req.host];
    if (!h) throw new Error(`Cannot reach remote station "${req.host}".`);
    return h.serveRemoteCall(structuredClone(req));
  }
}
