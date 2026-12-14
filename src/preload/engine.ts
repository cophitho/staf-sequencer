import { ENGINE_IPC, type EngineApi } from '../shared/ipc/engine';
import { invoke, listen } from './util';

export const engineApi: EngineApi = {
  send: (req, opts) => invoke(ENGINE_IPC.send, req, opts),
  onEvent: (cb) => listen(ENGINE_IPC.event, cb),
  info: () => invoke(ENGINE_IPC.info),
  crashSequences: () => invoke(ENGINE_IPC.crashList),
  registerCrashSequence: (file, sequence) => invoke(ENGINE_IPC.crashRegister, file, sequence),
  unregisterCrashSequence: (id) => invoke(ENGINE_IPC.crashUnregister, id),
  lastRecovery: () => invoke(ENGINE_IPC.lastRecovery),
};
