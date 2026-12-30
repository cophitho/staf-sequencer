// StationCore (Tasks 53-55): one object that owns the station-side state the operator interfaces and the gRPC
// API share: environment, strings, Tools menu, open files (through SeqDocStore), executions and the ordered
// UI message log. No electron import: the IPC handlers and the API server both wrap it.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { EngineEvent, EngineRequest, ResultProcessingConfig } from '../engine/contracts';
import type { SequenceFileDoc, StationDoc } from '../shared/model/doc';
import type { SeqDocStore } from '../shared/store/doc-store';
import type {
  EnvView, ExecControl, ExecutionView, FileView, SequenceStepsView, StartRequest, StationConfigSummary,
  StationMessage, StationMetricsView, StationStatus,
} from '../shared/ipc/station';
import { hostname } from 'node:os';
import { Environment, envArgFromArgv, globalRoots } from './environments';
import { StringResources, resStrEnv } from './localization';
import { evaluate as evaluateExpr } from '../shared/expr';
import { readStationOptions, writeStationOptions } from '../shared/ipc/editor';
import { bool, container, num, str } from '../shared/model/property';
import { loadSettings } from '../results/settings-store';
import { toEngineConfig } from '../results/engine-plugins';
import { ExecutionTracker, SimulatedEngine, entryPointsFor, stepRows, type EngineBinding } from './station-engine';
import { StationMetricsStore } from './station-metrics';
import { StationSpcStore } from './station-spc';
import { StationTaskStore, UiProfileStore } from './station-tasks';
import { StationTraceStore } from './station-trace';
import { ToolsMenu, type ToolsDeps } from './tools-menu';
import type { UserManager } from './users';

export interface StationDeps {
  dataDir: string;
  argv?: readonly string[];
  store: SeqDocStore;
  users: UserManager;
  /** Opens a path into the store and returns its doc id (main passes the doc lane's openPath). */
  openDoc?(path: string): Promise<string>;
  /** The engine lane's binding; the SimulatedEngine stands in when absent. */
  engine?: EngineBinding;
  station?(): StationDoc;
  /** Folder of the installed app (<STAF Sequencer>\Components\Language lives here). */
  appDir?: string;
}

const MAX_LOG = 2000;

export class StationCore {
  readonly env: Environment;
  readonly strings: StringResources;
  readonly tools: ToolsMenu;
  readonly tracker: ExecutionTracker;
  readonly metrics: StationMetricsStore;
  readonly spc: StationSpcStore;
  readonly traces: StationTraceStore;
  readonly tasks: StationTaskStore;
  readonly uiProfiles: UiProfileStore;
  engine: EngineBinding;
  private log: StationMessage[] = [];
  private seq = 0;
  private subs = new Set<(m: StationMessage) => void>();
  private unbind: () => void = () => {};

  constructor(private deps: StationDeps) {
    const envArg = envArgFromArgv(deps.argv ?? []);
    this.env = new Environment(globalRoots(deps.dataDir), envArg || null);
    this.strings = new StringResources({ publicDir: this.env.path('Public'), appDir: deps.appDir }, this.readLanguage());
    this.tools = new ToolsMenu(this.env.path('Config'), this.env.path('Public'));
    try { this.tools.processInstallFolders(); } catch { /* a broken install file must not stop startup */ }
    const initialShifts = deps.station ? readStationOptions(deps.station()).shifts : undefined;
    this.metrics = new StationMetricsStore(this.env.path('LocalAppData'), initialShifts);
    this.spc = new StationSpcStore(this.env.path('LocalAppData'));
    this.traces = new StationTraceStore(this.env.path('LocalAppData'));
    this.tasks = new StationTaskStore(this.env.path('Config'));
    this.uiProfiles = new UiProfileStore(this.env.path('Config'));
    this.engine = deps.engine ?? new SimulatedEngine();
    this.tracker = new ExecutionTracker(() => this.engine.simulated);
    this.tracker.setDurationEstimator((f, ep) => this.metrics.avgDurationFor(f, ep));
    this.tracker.on((v, e) => this.push({ kind: 'executionChanged', executionId: v.executionId, execution: v, event: e }));
    this.bind(this.engine);
    deps.users.on(() => this.push({ kind: 'loginChanged', text: deps.users.currentUser() ?? '' }));
  }

  /** Swaps the engine (the engine lane's host arriving after startup). */
  bind(engine: EngineBinding): void {
    this.unbind();
    this.engine = engine;
    this.unbind = engine.onEvent((e) => this.onEngineEvent(e));
  }

  private onEngineEvent(e: EngineEvent): void {
    this.tracker.handle(e);
    if (e.t === 'output') this.push({ kind: 'output', executionId: e.executionId, text: e.message, event: e });
    if (e.t === 'uutDone') {
      const anySim = this.engine.simulated || e.uut.results.some((r) => r.simulated);
      this.spc.recordUut(e.uut, anySim);
      this.traces.recordUut(e.uut, anySim);
      this.push({ kind: 'spcChanged' });
      const view = this.tracker.get(e.executionId);
      const isProdEp = !!e.uut.entryPoint && !/^single pass$/i.test(e.uut.entryPoint);
      const isSimulatedLeak = !this.engine.simulated && e.uut.results.some((r) => r.simulated);
      if (view?.interactive || !isProdEp || isSimulatedLeak) return;
      const taskId = view?.taskId ?? null;
      const m = this.metrics.recordUut(e.uut, taskId, this.engine.simulated);
      this.push({ kind: 'metricsChanged', metrics: m });
    }
  }

  // ---- UI messages: one ordered log ---------------------------------------------------------------

  private push(m: Omit<StationMessage, 'seq'>): void {
    const msg = { ...m, seq: ++this.seq } as StationMessage;
    this.log.push(msg);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    for (const cb of this.subs) cb(msg);
  }

  /** Subscribes; with `since`, replays every kept message after that seq first, in order. */
  subscribe(cb: (m: StationMessage) => void, since?: number): () => void {
    if (since !== undefined) for (const m of this.log) if (m.seq > since) cb(m);
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
  lastSeq(): number { return this.seq; }

  // ---- settings -----------------------------------------------------------------------------------

  private settingsPath(): string { return join(this.env.path('Config'), 'Localization.json'); }
  private readLanguage(): string {
    try { return (JSON.parse(readFileSync(join(this.env.path('Config'), 'Localization.json'), 'utf8')) as { language?: string }).language ?? 'English'; } catch { return 'English'; }
  }
  setLanguage(language: string, user = this.deps.users.currentUser()): void {
    this.deps.users.require('Configure.ConfigEngine', user);
    mkdirSync(this.env.path('Config'), { recursive: true });
    writeFileSync(this.settingsPath(), JSON.stringify({ language }, null, 2));
    this.strings.setLanguage(language);
  }

  stationModelPath(): string {
    const st = this.deps.station?.();
    return st?.modelPath || (st ? readStationOptions(st).model.stationModel : '') || 'SequentialModel.seq';
  }

  status(): StationStatus {
    const f = this.env.statusField();
    return { user: this.deps.users.currentUser(), environment: { text: f.text, tooltip: f.tooltip }, model: this.stationModelPath().replace(/^.*[\\/]/, ''), language: this.strings.language };
  }

  configSummary(): StationConfigSummary {
    const st = this.deps.station?.();
    const modelPath = this.stationModelPath();
    const base = modelPath.replace(/^.*[\\/]/, '').replace(/\.seq$/i, '');
    const modelKind = /parallel/i.test(base) ? 'Parallel' : /batch/i.test(base) ? 'Batch' : /sequential/i.test(base) || !base ? 'Sequential' : base;
    const modelOpts = st ? readStationOptions(st).model : undefined;
    const numTestSockets = typeof modelOpts?.numTestSockets === 'number' && modelOpts.numTestSockets > 0 ? modelOpts.numTestSockets : 1;
    let resultConfigName = 'Default (unconfigured)';
    let resultPlugins: { name: string; enabled: boolean }[] = [];
    try {
      const rpPath = join(this.deps.dataDir, 'ResultProcessing.json');
      if (existsSync(rpPath)) {
        const parsed = JSON.parse(readFileSync(rpPath, 'utf8')) as {
          processing?: { active?: string; disabled?: boolean; configs?: { name: string; instances?: { outputName?: string; kind?: string; enabled?: boolean }[] }[] };
        };
        const p = parsed.processing;
        if (p?.active) resultConfigName = p.disabled ? `${p.active} (Disabled)` : p.active;
        const cfg = p?.configs?.find((c) => c.name === p.active) ?? p?.configs?.[0];
        if (cfg?.instances) {
          resultPlugins = cfg.instances.map((i) => ({ name: i.outputName || i.kind || 'Plugin', enabled: !p?.disabled && i.enabled !== false }));
        }
      }
    } catch { /* ignore */ }
    const activeId = this.tasks.activeTaskId();
    const activeTask = activeId ? this.tasks.get(activeId) : undefined;
    return {
      stationId: hostname(),
      environment: this.env.statusField().text,
      modelPath,
      modelKind,
      numTestSockets,
      searchDirectories: (st?.searchDirectories ?? []).map((d) => d.path),
      resultConfigName,
      resultPlugins,
      activeTaskName: activeTask?.name ?? null,
    };
  }

  recordPluginWarning(w: { instanceId?: string; executionId?: string; message: string }): void {
    const list = this.tracker.list();
    const target = (w.executionId ? this.tracker.get(w.executionId) : undefined)
      ?? list.find((v) => v.state !== 'Completed')
      ?? list.at(-1);
    if (target) {
      target.pluginWarnings = [
        ...(target.pluginWarnings ?? []),
        { instanceId: w.instanceId ?? 'plugin', message: w.message, timestamp: Date.now() },
      ].slice(-10);
      this.push({ kind: 'executionChanged', executionId: target.executionId, execution: structuredClone(target) });
    }
    this.push({ kind: 'output', executionId: target?.executionId ?? w.executionId, text: w.message });
  }

  updateShiftSchedule(): void {
    if (!this.deps.station) return;
    this.metrics.setSchedule(readStationOptions(this.deps.station()).shifts);
    this.push({ kind: 'metricsChanged', metrics: this.metrics.view(this.tasks.activeTaskId(), this.engine.simulated) });
  }

  broadcastMetrics(metrics: StationMetricsView): void {
    this.push({ kind: 'metricsChanged', metrics });
  }

  broadcastTasks(): void {
    this.push({ kind: 'tasksChanged', tasks: this.tasks.list(), activeTaskId: this.tasks.activeTaskId() });
  }

  broadcastUiProfiles(): void {
    this.push({ kind: 'uiProfilesChanged', uiProfiles: this.uiProfiles.list() });
  }

  envView(env = this.env): EnvView {
    return {
      path: env.environmentPath(), name: env.statusField().text, settings: { ...env.settings },
      resolved: { CommonAppData: env.path('CommonAppData'), LocalAppData: env.path('LocalAppData'), Public: env.path('Public'), Config: env.path('Config') },
    };
  }
  loadEnv(path: string): EnvView { return this.envView(new Environment(this.env.global, path || null)); }

  toolsDeps(user = this.deps.users.currentUser()): ToolsDeps {
    const users = this.deps.users;
    const st = this.deps.station?.();
    // Tools menu expressions (text, hidden, enabled, arguments) see StationGlobals, ResStr and the user's privileges.
    const ctx = container('ToolMenu', st ? [{ ...st.stationGlobals, name: 'StationGlobals' }] : []);
    const env = { ...resStrEnv(this.strings), currentUserHasPrivilege: (p: string) => users.can(user, p) };
    return {
      evaluate: (src) => evaluateExpr(src, ctx, env),
      listSequences: async (file) => (await this.docFor(file)).sequences.map((s) => s.name),
      runSequence: async (file, sequence) => {
        const fileId = await this.openFile(file);
        this.start({ fileId, sequence, entryPoint: null }, user, true);
      },
      environmentArgs: this.env.launchArgs(),
    };
  }

  // ---- files -------------------------------------------------------------------------------------

  private async docFor(path: string): Promise<SequenceFileDoc> {
    const id = await this.openFile(path);
    return this.deps.store.get(id);
  }

  fileView(fileId: string): FileView {
    const doc = this.deps.store.get(fileId);
    const path = this.deps.store.pathOf(fileId);
    const { model, entryPoints } = entryPointsFor(doc, this.stationModelPath());
    return {
      fileId, path, name: path ? basename(path) : `SequenceFile${fileId.replace(/\D/g, '')}.seq`, model, entryPoints,
      sequences: doc.sequences.map((s) => ({ name: s.name, kind: s.kind, comment: s.comment })),
    };
  }

  files(): FileView[] { return this.deps.store.ids().map((id) => this.fileView(id)); }

  async openFile(path: string): Promise<string> {
    const existing = this.deps.store.ids().find((id) => this.deps.store.pathOf(id) === path);
    if (existing) return existing;
    if (!this.deps.openDoc) throw new Error('Opening files is not available here.');
    if (!existsSync(path)) throw new Error(`File not found: ${path}`);
    const id = await this.deps.openDoc(path);
    this.push({ kind: 'fileOpened', fileId: id, file: this.fileView(id) });
    return id;
  }

  closeFile(fileId: string): void {
    if (this.tracker.list().some((v) => v.fileId === fileId && v.state !== 'Completed')) throw new Error('Stop the executions of this file first.');
    this.deps.store.close(fileId);
    this.push({ kind: 'fileClosed', fileId });
  }

  steps(fileId: string, sequence?: string): SequenceStepsView {
    const doc = this.deps.store.get(fileId);
    const seq = doc.sequences.find((s) => s.name === (sequence ?? 'MainSequence')) ?? doc.sequences[0];
    if (!seq) throw new Error('This file has no sequences.');
    return { fileId, sequence: seq.name, steps: stepRows(seq) };
  }

  // ---- executions --------------------------------------------------------------------------------

  /**
   * Starts an execution after the privilege check (engineRequestPrivileges). Completed executions are closed
   * first, as NI's operator interface does before every start.
   */
  start(r: StartRequest, user = this.deps.users.currentUser(), keepCompleted = false, requestId: string = randomUUID()): string {
    const doc = this.deps.store.get(r.fileId);
    const sequence = r.sequence ?? 'MainSequence';
    const activeTask = this.tasks.activeTaskId();
    const activeTaskDef = activeTask ? this.tasks.get(activeTask) : undefined;
    const modelOverride = activeTaskDef?.processModelOverride ? `${activeTaskDef.processModelOverride}Model.seq` : undefined;

    let stationDoc = this.deps.station?.();
    let resultProcessing: ResultProcessingConfig | undefined;
    if (activeTaskDef && stationDoc) {
      stationDoc = structuredClone(stationDoc);
      const opts = readStationOptions(stationDoc);
      if (activeTaskDef.processModelOverride) {
        const mp = `${activeTaskDef.processModelOverride}Model.seq`;
        opts.model.stationModel = mp;
        stationDoc.modelPath = mp;
      }
      if (typeof activeTaskDef.numTestSockets === 'number' && activeTaskDef.numTestSockets > 0) {
        opts.model.numTestSockets = activeTaskDef.numTestSockets;
      }
      stationDoc = writeStationOptions(stationDoc, opts);

      if (activeTaskDef.enabledSockets?.length) {
        stationDoc.options.fields = [
          ...(stationDoc.options.fields ?? []).filter((f) => f.name !== 'TaskEnabledSockets'),
          {
            name: 'TaskEnabledSockets',
            kind: 'Array',
            flags: 0,
            elementType: { kind: 'Boolean' },
            lowerBounds: [0],
            upperBounds: [activeTaskDef.enabledSockets.length - 1],
            elements: activeTaskDef.enabledSockets.map((v, idx) => bool(`[${idx}]`, v)),
          },
        ];
      }

      if (activeTaskDef.stationGlobalsOverrides && Object.keys(activeTaskDef.stationGlobalsOverrides).length) {
        const fields = [...(stationDoc.stationGlobals.fields ?? [])];
        for (const [k, val] of Object.entries(activeTaskDef.stationGlobalsOverrides)) {
          const idx = fields.findIndex((f) => f.name === k);
          const prop = typeof val === 'number' ? num(k, val) : typeof val === 'boolean' ? bool(k, val) : str(k, String(val));
          if (idx >= 0) fields[idx] = prop;
          else fields.push(prop);
        }
        stationDoc.stationGlobals.fields = fields;
      }

      if (activeTaskDef.resultConfigName?.trim()) {
        try {
          const stored = loadSettings(this.deps.dataDir);
          const cfg = stored.processing.configs.find((c) => c.name === activeTaskDef.resultConfigName);
          if (cfg) resultProcessing = toEngineConfig(cfg, !!stored.processing.disabled);
        } catch { /* ignore invalid ResultProcessing.json */ }
      }
    }

    const req: EngineRequest & { t: 'start' } = {
      t: 'start', file: doc, sequence, entryPoint: r.entryPoint ?? undefined,
      ...(modelOverride ? { modelPath: modelOverride } : {}),
      ...(resultProcessing ? { resultProcessing } : {}),
      requestId, user: user ?? undefined, station: stationDoc,
    };
    this.deps.users.checkEngineRequest(req, user);
    if (!doc.sequences.some((s) => s.name === sequence)) throw new Error(`No sequence named ${sequence}.`);
    if (!keepCompleted) for (const v of this.tracker.list()) if (v.state === 'Completed') this.closeExecution(v.executionId);
    this.tracker.expect(requestId, { file: doc, fileId: r.fileId, sequence, entryPoint: r.entryPoint ?? null, taskId: activeTask, req });
    void this.engine.send(req);
    return requestId;
  }

  /** Starts and resolves with the new execution's id once the engine reports it. */
  startAndWait(r: StartRequest, user = this.deps.users.currentUser(), timeoutMs = 10_000): Promise<string> {
    return new Promise((resolve, reject) => {
      // The id is chosen first: an engine may report executionStarted before send() returns.
      const rid = randomUUID();
      const timer = setTimeout(() => { off(); reject(new Error('The engine did not start the execution.')); }, timeoutMs);
      const off = this.tracker.on((v, e) => {
        if (e.t === 'executionStarted' && (e.requestId === rid || !e.requestId)) { clearTimeout(timer); off(); resolve(v.executionId); }
      });
      try { this.start(r, user, false, rid); } catch (e) { clearTimeout(timer); off(); reject(e); }
    });
  }

  control(executionId: string | null, action: ExecControl, user = this.deps.users.currentUser()): void {
    const id = executionId ?? '';
    const map: Record<ExecControl, EngineRequest | null> = {
      break: { t: 'pause', executionId: id }, resume: { t: 'resume', executionId: id },
      terminate: { t: 'terminate', executionId: id }, abort: { t: 'abort', executionId: id },
      stepInto: { t: 'stepInto', executionId: id }, stepOver: { t: 'stepOver', executionId: id }, stepOut: { t: 'stepOut', executionId: id },
      breakAll: { t: 'breakAll' }, resumeAll: { t: 'resumeAll' }, terminateAll: { t: 'terminateAll' }, abortAll: { t: 'abortAll' },
      restart: null,
    };
    if (action === 'restart') {
      const v = this.tracker.get(id);
      const req = this.tracker.startRequest(id);
      if (!v || !req || !v.fileId) throw new Error('This execution cannot be restarted.');
      this.start({ fileId: v.fileId, sequence: v.sequence, entryPoint: v.entryPoint }, user);
      return;
    }
    const req = map[action]!;
    this.deps.users.checkEngineRequest(req, user);
    void this.engine.send(req);
  }

  /** Answers the prompt with this dialog id: the serial number (null stops), a popup reply, or an error choice. */
  answer(dialogId: string, value: unknown): void {
    const hit = this.tracker.answered(dialogId);
    if (!hit) throw new Error('Nothing is waiting for that answer.');
    const v = hit.view;
    if (hit.kind === 'uutInfo') {
      void this.engine.send({ t: 'uutInfo', executionId: v.executionId, serialNumber: value === null || value === undefined ? null : String(value), requestId: dialogId });
    } else void this.engine.send({ t: 'dialogReply', dialogId, value });
    this.push({ kind: 'executionChanged', executionId: v.executionId, execution: structuredClone(v) });
  }

  executions(): ExecutionView[] { return this.tracker.list(); }

  closeExecution(executionId: string | 'completed'): void {
    const ids = executionId === 'completed' ? this.tracker.list().filter((v) => v.state === 'Completed').map((v) => v.executionId) : [executionId];
    for (const id of ids) {
      const v = this.tracker.get(id);
      if (v && v.state !== 'Completed') throw new Error('Stop the execution before closing it.');
      if (this.tracker.remove(id)) this.push({ kind: 'executionClosed', executionId: id });
    }
  }
}
