// Entry of the engine utility process (Electron utilityProcess.fork from src/main/engine-host.ts). A hung or
// crashing code module takes this process down, not the editor; main logs the crash and restarts it.
import { HostRuntime } from './host-runtime';
import type { HostIn, HostOut } from './protocol';
import { registerWithEngine, setPluginHost } from '../results/engine-plugins';

interface ParentPort { postMessage(m: unknown): void; on(ev: 'message', fn: (e: { data: unknown }) => void): void }
const port = (process as unknown as { parentPort?: ParentPort }).parentPort;
if (!port) throw new Error('host-entry must run in an Electron utility process.');

const post = (m: HostOut) => port.postMessage(m);
const runtime = new HostRuntime({
  post,
  registerPlugins: (emitOutput, tempDir) => {
    setPluginHost({ tempDir, emit: (o) => emitOutput(o) });
    registerWithEngine();
  },
});

port.on('message', (e) => {
  const m = e.data as HostIn;
  runtime.receive(m)
    .catch((err: unknown) => post({ k: 'event', e: { t: 'error', message: (err as Error).message } }))
    .finally(() => { if (m.k === 'stop') process.exit(0); });
});

const fatal = (err: unknown) => {
  const e = err instanceof Error ? err : new Error(String(err));
  try { post({ k: 'fatal', message: e.message, ...(e.stack ? { stack: e.stack } : {}) }); } finally { setTimeout(() => process.exit(70), 50); }
};
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
