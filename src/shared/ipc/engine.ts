// The engine over IPC (Task 24 host): send any EngineRequest, hear every EngineEvent, and manage crash
// recovery sequences. A start request locks its sequence file in the document store until the run ends.
import type { EngineEvent, EngineRequest } from '../../engine/contracts';

export const ENGINE_IPC = {
  send: 'engine:send', info: 'engine:info', event: 'engine:event',
  crashList: 'engine:crashList', crashRegister: 'engine:crashRegister', crashUnregister: 'engine:crashUnregister',
  lastRecovery: 'engine:lastRecovery',
} as const;

export interface EngineSendResult { ok: boolean; error?: string }
export interface EngineInfo { name: string; simulated: boolean; running: string[] }
export interface CrashSequence { id: string; file: string; sequence: string }

export interface EngineApi {
  /** Sends a request. For 'start', pass the open document's id so the file is locked while it runs. */
  send(req: EngineRequest, opts?: { docId?: string }): Promise<EngineSendResult>;
  onEvent(cb: (e: EngineEvent) => void): () => void;
  info(): Promise<EngineInfo>;
  /** Crash recovery sequences (Engine.RegisterSequenceToExecuteOnCrash), run in registration order. */
  crashSequences(): Promise<CrashSequence[]>;
  registerCrashSequence(file: string, sequence: string): Promise<{ id: string } | { error: string }>;
  unregisterCrashSequence(id: string): Promise<EngineSendResult>;
  /** The last crash: its log and what the recovery sequences reported, or null. */
  lastRecovery(): Promise<{ crashLog: string; logPath: string; errors: number; ran: { sequence: string; status: string; error?: string }[] } | null>;
}
