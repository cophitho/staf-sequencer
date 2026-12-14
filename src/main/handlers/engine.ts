// Engine IPC (Task 24 host): binds the engine host as the station's engine, forwards requests and events,
// and locks a sequence file in the document store while an execution of it runs.
import type { EngineRequest } from '../../engine/contracts';
import { ENGINE_IPC as C, type EngineInfo, type EngineSendResult } from '../../shared/ipc/engine';
import type { MainServices } from '../services';
import { engineHostOf } from '../engine-host';
import { RunLocks } from '../engine-locks';

export function registerEngineHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  const host = engineHostOf(s);
  // The station, results and agent lanes talk to the engine through this binding.
  s.engineBinding = host;
  const locks = new RunLocks(s.store);
  host.onEvent((e) => {
    locks.onEvent(e);
    s.broadcast(C.event, e);
  });

  ipc.handle(C.send, async (_e, req: EngineRequest, opts?: { docId?: string }): Promise<EngineSendResult> => {
    try {
      let r = req;
      if (r.t === 'start') {
        r = { ...r, station: r.station ?? s.station(), requestId: r.requestId ?? `run${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` };
        locks.starting(r, opts?.docId);
      }
      await host.send(r);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  ipc.handle(C.info, (): EngineInfo => ({ name: host.name, simulated: host.simulated, running: host.runningExecutions() }));
  ipc.handle(C.crashList, () => host.crash.registered());
  ipc.handle(C.crashRegister, async (_e, file: string, sequence: string) => {
    try { return { id: await host.crash.register(file, sequence) }; } catch (e) { return { error: (e as Error).message }; }
  });
  ipc.handle(C.crashUnregister, async (_e, id: string): Promise<EngineSendResult> => ({ ok: await host.crash.unregister(id) }));
  ipc.handle(C.lastRecovery, () => host.lastRecovery ?? null);
}
