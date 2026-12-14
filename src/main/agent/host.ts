// The agent host inside Test Sequencer (Task 63): the add-on's main.js without its window, pipe or deep link. Sign-in,
// the meter, the harness and the SequencerBackend, built from injected pieces so it runs without Electron in tests.
import fs from 'node:fs';
import path from 'node:path';
import type { SequenceFileDoc, StationDoc } from '../../shared/model/doc';
import type { SeqDocStore } from '../../shared/store/doc-store';
import type { AgentChatEvent, AgentHello, AgentMeter, AgentResult, AgentView, ProposedTest } from '../../shared/ipc/agent';
import { createAudit, defaultAuditFile, type AuditFn } from './audit';
import { createAuth, type Auth, type SafeStorageLike, fileStore } from './auth';
import { SequencerBackend, type AnalyzerMessage, type BackendDeps } from './backend-sequencer';
import type { EngineLike } from './backend/engine';
import { loadConfig, type AgentConfig } from './config';
import { createHarness, type AgentSdk, type Harness, type HarnessEvent } from './harness';
import { meterLabel, readMeter } from './meter';
import { checkTest } from './spec/propose';
import { createTelemetry, type Telemetry } from './telemetry';

export interface AgentHostDeps {
  store: SeqDocStore;
  station(): StationDoc;
  setStation(s: StationDoc): void;
  /** <userData>/agent */
  dataDir: string;
  /** Where config.json ships (resources when packaged, the app folder in development). */
  appDir: string;
  appVersion: string;
  safeStorage: SafeStorageLike;
  loadSdk: () => Promise<AgentSdk>;
  claudeExe?: string;
  emit(e: AgentChatEvent): void;
  engine?: BackendDeps['engine'];
  openFile?: BackendDeps['openFile'];
  saveFile?: BackendDeps['saveFile'];
  show?: BackendDeps['show'];
  analyze?(doc: SequenceFileDoc, station: StationDoc, filePath: string | null): Promise<AnalyzerMessage[]>;
  readReport?: BackendDeps['readReport'];
  workspace?: BackendDeps['workspace'];
  readWorkspace?: BackendDeps['readWorkspace'];
  /** For tests: a config instead of reading config.json. */
  config?: AgentConfig | null;
  env?: NodeJS.ProcessEnv;
  /** True in a packaged app: developer direct mode is then refused. */
  packaged?: boolean;
}

export interface AgentHost {
  backend: SequencerBackend;
  harness: Harness;
  auth: Auth;
  audit: AuditFn;
  telemetry: Telemetry;
  config: AgentConfig | null;
  hello(): AgentHello;
  signIn(email: string, password: string): Promise<AgentResult<{ auth: { email: string; uid: string } }>>;
  signOut(): Promise<unknown>;
  meter(): Promise<AgentMeter>;
  setView(v: AgentView): void;
  /** Adds proposed spec tests to the open file as one agent change, shown on the agent pane's change card. */
  applyProposal(tests: ProposedTest[]): Promise<AgentResult<{ changeId: string; edits: string[] }>>;
  log(line: string): void;
  dispose(): void;
}

export function createAgentHost(d: AgentHostDeps): AgentHost {
  fs.mkdirSync(d.dataDir, { recursive: true });
  const logFile = path.join(d.dataDir, 'host.log');
  const log = (line: string) => {
    try {
      fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
    } catch {
      // logging must never fail the app
    }
  };
  let config: AgentConfig | null;
  if (d.config !== undefined) config = d.config;
  else {
    try {
      config = loadConfig({ appDir: d.appDir, env: d.env });
    } catch (e) {
      log(`config: ${(e as Error).message}`);
      config = null;
    }
  }
  // Developer direct mode: SQ_AGENT_DIRECT=1 plus ANTHROPIC_API_KEY in the environment, unpackaged builds only.
  // The agent calls Claude directly with that key (held in memory, never written) and needs no TestFlow sign-in.
  // Packaged builds ignore it, so a shipped app always goes through the AI gateway and the user's own account.
  const env = d.env ?? process.env;
  const directKey = !d.packaged && env.SQ_AGENT_DIRECT === '1' && env.ANTHROPIC_API_KEY ? env.ANTHROPIC_API_KEY : undefined;
  if (directKey) {
    config = { firebaseApiKey: '', firebaseProject: 'direct', gatewayUrl: '', posthogKey: '', posthogHost: '', source: 'dev' };
    log('config: developer direct mode (no gateway, no sign-in)');
  }
  // The session holds only the refresh token, encrypted with the OS keychain (safeStorage); no key on disk.
  const realAuth = createAuth({ apiKey: config ? config.firebaseApiKey : '', store: fileStore({ file: path.join(d.dataDir, 'session.bin'), fs, safeStorage: d.safeStorage }) });
  const auth: Auth = directKey
    ? { ...realAuth, state: () => ({ signedIn: true, email: 'developer', uid: 'developer' }), idToken: async () => '', restore: async () => realAuth.state() }
    : realAuth;
  void auth.restore();
  const audit = createAudit({ file: defaultAuditFile(d.dataDir), base: { app: d.appVersion, product: 'test-sequencer' } });
  const telemetry = createTelemetry({
    key: config?.posthogKey,
    host: config?.posthogHost,
    appVersion: d.appVersion,
    product: 'test-sequencer',
    distinctId: () => {
      const s = auth.state();
      return s.signedIn ? s.uid : null;
    },
    log,
  });
  const backend = new SequencerBackend({
    store: d.store,
    station: d.station,
    setStation: d.setStation,
    engine: d.engine,
    openFile: d.openFile,
    saveFile: d.saveFile,
    exists: (p) => fs.existsSync(p),
    analyze: d.analyze,
    readReport: d.readReport,
    workspace: d.workspace,
    readWorkspace: d.readWorkspace,
    show: d.show,
    version: d.appVersion,
  });
  const harness = createHarness({
    loadSdk: d.loadSdk,
    backend,
    auth,
    config: config ? { gatewayUrl: config.gatewayUrl, directKey } : { gatewayUrl: '' },
    dataDir: d.dataDir,
    appVersion: d.appVersion,
    claudeExe: d.claudeExe,
    audit,
    track: (event, props) => telemetry.track(event, props),
    log,
    onEvent: (ev: HarnessEvent) => {
      if (ev.type !== 'text-delta' && ev.type !== 'message-start') log(`event ${ev.type}${ev.type === 'tool' ? ` ${ev.name}` : ''}`);
      d.emit(ev as AgentChatEvent);
    },
  });
  telemetry.track('ni_app_opened', { signed_in: auth.state().signedIn, host: 'test-sequencer' });
  audit({ kind: 'app-start', signedIn: auth.state().signedIn });

  return {
    backend,
    harness,
    auth,
    audit,
    telemetry,
    config,
    log,
    hello: () => ({
      version: d.appVersion,
      config: config ? { project: config.firebaseProject, source: config.source } : null,
      auth: auth.state(),
    }),
    async signIn(email, password) {
      if (!config) return { ok: false, message: 'TestFlow Agent is not set up in this build of Test Sequencer.' };
      try {
        const s = await auth.signIn(email, password);
        if (!s.signedIn) return { ok: false, message: 'Sign-in did not finish. Try again.' };
        telemetry.track('ni_signed_in', { method: 'password' });
        audit({ kind: 'sign-in', email: s.email || null });
        return { ok: true, auth: { email: s.email, uid: s.uid } };
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
    },
    async signOut() {
      telemetry.track('ni_signed_out', {});
      audit({ kind: 'sign-out' });
      harness.newChat();
      return auth.signOut();
    },
    async meter() {
      if (!config || !auth.state().signedIn) return { label: 'AI –', state: 'unknown', percent: 0 };
      if (directKey) return { label: 'AI dev', state: 'unknown', percent: 0 };
      try {
        const m = await readMeter({ gatewayUrl: config.gatewayUrl, idToken: await auth.idToken() });
        return { ...m, label: meterLabel(m) };
      } catch {
        return { label: 'AI –', state: 'unknown', percent: 0 };
      }
    },
    setView: (v) => backend.setView(v),
    async applyProposal(tests) {
      if (harness.busy()) return { ok: false, message: 'The agent is answering. Try again when it is done.' };
      // The rule holds here too, whatever the renderer sent: a test wider than its cited spec row is not added.
      for (const t of tests) {
        const rows = t.requirements.map((id) => ({ id, parameter: t.name, ...t.spec }));
        const why = checkTest(t, rows);
        if (why) return { ok: false, message: `Nothing was added: "${t.name}" has limits wider than the spec. ${why}` };
      }
      let opened: string | null = null;
      try {
        const { changeId } = await backend.request('change.begin', {});
        opened = changeId;
        const ctx = await backend.request('file.read', {});
        const seq = (ctx.sequences as { name: string; locals: { name: string }[] }[]).find((q) => q.name === 'MainSequence') ?? ctx.sequences[0];
        // Lookups are case-insensitive, so an existing Locals.Iq already holds Locals.IQ.
        const locals = new Set(seq.locals.map((v: { name: string }) => v.name.toLowerCase()));
        for (const t of tests) {
          const local = t.dataSource.replace(/^Locals\./, '');
          if (/^Locals\./.test(t.dataSource) && !locals.has(local.toLowerCase())) {
            await backend.request('var.add', { changeId, sequence: seq.name, scope: 'Locals', name: local, type: 'Number' });
            locals.add(local.toLowerCase());
          }
          await backend.request('step.add', {
            changeId, sequence: seq.name, group: 'Main', type: 'NumericLimitTest', name: t.name,
            props: { Comp: t.comp, 'Limits.Low': t.low, 'Limits.High': t.high, 'Result.Units': t.units, DataSource: t.dataSource, 'TS.Requirements.Links': t.requirements.join(', ') },
          });
        }
        const r = await backend.request('change.begin', {});
        harness.adopt(changeId);
        d.emit({ type: 'change', changeId, edits: r.edits });
        audit({ kind: 'spec-applied', tests: tests.length, changeId });
        return { ok: true, changeId, edits: r.edits };
      } catch (e) {
        // Whatever was added before the refusal stays in the change, so the card can undo it.
        if (opened) {
          try {
            const r = await backend.request('change.begin', {});
            if (r.changeId === opened && r.edits.length) {
              harness.adopt(opened);
              d.emit({ type: 'change', changeId: opened, edits: r.edits });
            }
          } catch { /* the file was closed */ }
        }
        return { ok: false, message: (e as Error).message };
      }
    },
    dispose() {
      harness.stop();
      backend.dispose();
      void telemetry.flush();
    },
  };
}

/** The engine for the backend: whatever the engine and station lanes expose, adapted to EngineLike. */
export type EngineSource = () => EngineLike | null | undefined;
