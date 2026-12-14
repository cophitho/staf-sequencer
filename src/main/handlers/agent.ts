// TestFlow Agent IPC (Task 63): the add-on's ni:* handlers over the in-app host (src/main/agent/host.ts).
import { app, safeStorage, shell } from 'electron';
import { AGENT_IPC, SIGN_UP_URL, type AgentView, type ProposedTest, type SpecRow } from '../../shared/ipc/agent';
import { DOC_IPC, type DocEvent } from '../../shared/ipc/doc';
import { getStepType } from '../../shared/steps/registry';
import { analyze, newProject } from '../../tools/analyzer';
import { readReportFile } from '../../results/read-report';
import { agentDataDir } from '../agent/config';
import { toEngineLike, type EngineLike } from '../agent/backend/engine';
import { claudeExePath, type AgentSdk } from '../agent/harness';
import { createAgentHost, type AgentHost } from '../agent/host';
import { proposeTests } from '../agent/spec/propose';
import { readSpec } from '../agent/spec/read';
import type { MainServices } from '../services';
import { docInfo, openPath, saveDoc } from './doc';

// The engine lane's host module, when it is in the build (it is written in parallel; a missing file is fine).
const engineModules = (import.meta as unknown as { glob(p: string, o: { eager: true }): Record<string, Record<string, unknown>> })
  .glob('../engine-host.ts', { eager: true });

/** The engine: the station lane's binding (the engine lane sets it to its host), else the engine host module. */
function findEngine(s: MainServices): EngineLike | null {
  const binding = toEngineLike((s as { engineBinding?: unknown }).engineBinding);
  if (binding) return binding;
  for (const m of Object.values(engineModules)) {
    for (const k of ['engineHost', 'host', 'default']) {
      const e = toEngineLike(m[k]);
      if (e) return e;
    }
    for (const k of ['getEngineHost', 'engineHostOf']) {
      const f = m[k];
      if (typeof f === 'function') {
        const e = toEngineLike((f as (x: MainServices) => unknown)(s));
        if (e) return e;
      }
    }
  }
  return null;
}

let host: AgentHost | null = null;
/** The running agent host (the Specifications handlers use it too). */
export const agentHost = () => host;

export function registerAgentHandlers(ipc: Electron.IpcMain, s: MainServices): void {
  host = createAgentHost({
    store: s.store,
    station: s.station,
    setStation: s.setStation,
    dataDir: agentDataDir(s.dataDir),
    appDir: app.isPackaged ? process.resourcesPath : app.getAppPath(),
    appVersion: app.getVersion(),
    safeStorage,
    loadSdk: () => import('@anthropic-ai/claude-agent-sdk') as unknown as Promise<AgentSdk>,
    packaged: app.isPackaged,
    claudeExe: claudeExePath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, platform: process.platform, arch: process.arch }),
    emit: (e) => s.broadcast(AGENT_IPC.chatEvent, e),
    engine: () => findEngine(s),
    openFile: async (p) => (await openPath(s, p)).docId,
    saveFile: (docId, p) => saveDoc(s, docId, p),
    show: (docId) => s.broadcast(DOC_IPC.event, { t: 'opened', info: docInfo(s, docId), doc: s.store.get(docId) } satisfies DocEvent),
    readReport: (p) => readReportFile(p),
    async analyze(doc, station, filePath) {
      const open = new Map<string, typeof doc>();
      for (const id of s.store.ids()) {
        const p = s.store.pathOf(id);
        if (p) open.set(p, s.store.get(id));
      }
      const r = await analyze([{ path: filePath ?? 'Untitled.seq', doc }], newProject(), { station, openDocs: open, stepType: getStepType });
      return r.messages.map((m) => ({
        rule: m.ruleId,
        severity: m.severity === 'error' ? 'Error' : m.severity === 'warning' ? 'Warning' : 'Information',
        text: m.text,
        ...(m.location ? { where: m.location } : {}),
      }));
    },
  });
  const h = host;
  app.on('before-quit', () => h.dispose());

  ipc.handle(AGENT_IPC.hello, () => h.hello());
  ipc.handle(AGENT_IPC.signIn, (_e, email: string, password: string) => h.signIn(String(email), String(password)));
  ipc.handle(AGENT_IPC.signOut, () => h.signOut());
  // A fixed URL: the renderer cannot name what opens.
  ipc.handle(AGENT_IPC.signUp, () => shell.openExternal(SIGN_UP_URL));
  ipc.handle(AGENT_IPC.meter, () => h.meter());
  ipc.handle(AGENT_IPC.send, (_e, text: string) => h.harness.send(String(text)));
  ipc.handle(AGENT_IPC.stop, () => h.harness.stop());
  ipc.handle(AGENT_IPC.newChat, () => h.harness.newChat());
  ipc.handle(AGENT_IPC.confirm, (_e, id: string, yes: boolean) => h.harness.answer(String(id), !!yes));
  ipc.handle(AGENT_IPC.keep, () => h.harness.keep());
  ipc.handle(AGENT_IPC.undo, () => h.harness.undo());
  ipc.on(AGENT_IPC.view, (_e, v: AgentView) => h.setView(v));
  // Specifications (Task 64)
  ipc.handle(AGENT_IPC.specRead, async (_e, p: string) => {
    try {
      const spec = await readSpec(String(p));
      h.audit({ kind: 'spec-read', format: spec.kind, rows: spec.rows.length });
      return { ok: true, spec };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  });
  ipc.handle(AGENT_IPC.specPropose, (_e, rows: SpecRow[]) => proposeTests(Array.isArray(rows) ? rows : []));
  ipc.handle(AGENT_IPC.specApply, (_e, tests: ProposedTest[]) => h.applyProposal(Array.isArray(tests) ? tests : []));
}
