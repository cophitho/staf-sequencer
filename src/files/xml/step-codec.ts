// Step.TS <-> StepSettings, ModuleCall and the step id.
// The reader keeps the whole TS container (settings.extra.ts) and derives the typed fields from it. The writer
// starts from that container and rewrites only the members whose typed value changed, so an unchanged step
// is written back exactly, and a value our mapping cannot express (an unknown post action, say) survives.
// Member names: docs/format/xml-grammar.md section 4. Values marked UNVERIFIED there wait for Task 8.
import type { AdapterId, LoopType, ModuleCall, ModuleParam, PostAction, RunMode, StepDoc, StepSettings } from '../../shared/model/doc';
import { defaultSettings, newId } from '../../shared/model/factory';
import { clone, type PropertyObject } from '../../shared/model/property';
import { bool, compact, ensure, get, getPath, make, num, same, setArrayElements, setScalar, text } from './props';

/** TS member order as TestStand writes it (golden.seq, 2019 format). New members are inserted in this order. */
export const TS_ORDER = [
  'Id', 'Icon', 'SData', 'PreCond', 'LoadOpt', 'UnloadOpt', 'Mode', 'WindowActivation', 'ResultOption', 'StepFCSeqF',
  'IgnoreRTE', 'UseMutex', 'MutexNameOrRef', 'BatchSyncOpt', 'SwitchEnabled', 'VirtualDeviceName', 'SwitchOperation',
  'RouteGroupConnect', 'RouteGroupDisconnect', 'MulticonnectMode', 'OperationOrder', 'ConnectionLifetime',
  'WaitForDebounce', 'PassAct', 'FailAct', 'PassActTarget', 'FailActTarget', 'CustExpr', 'CustTrueAct', 'CustFalseAct',
  'CustTrueActTarget', 'CustFalseActTarget', 'LoopType', 'LoopWhile', 'LoopStatus', 'LoopIncrement', 'LoopInitialize',
  'LoopOpt', 'PreExpr', 'PostExpr', 'StatusExpr', 'CanSpecifyModule', 'CanEditCode', 'CanEditModulePrototype',
  'CanEditParameterAdditionalResults', 'PrecondIntExe', 'CustomResults', 'AdditionalResultsHints',
] as const;

const E = 'Expression', S = 'String', N = 'Number', B = 'Boolean';

/** The TS container of a step created in STAF Sequencer: TestStand's defaults as observed in golden.seq. */
export function tsSkeleton(): PropertyObject {
  const ts = make('TS', 'Container');
  const add = (p: PropertyObject) => ts.fields!.push(p);
  const s = (n: string, k: typeof E | typeof S | typeof N | typeof B, v: string | number | boolean) => add(make(n, k, v));
  s('Id', S, ''); s('Icon', S, '');
  add(noneSData());
  s('PreCond', E, ''); s('LoadOpt', S, 'PreloadWhenExecuted'); s('UnloadOpt', S, 'UnloadWithFile'); s('Mode', S, 'Normal');
  s('WindowActivation', S, 'None'); s('ResultOption', N, 1); s('StepFCSeqF', B, true); s('IgnoreRTE', B, false);
  s('UseMutex', B, false); s('MutexNameOrRef', E, ''); s('BatchSyncOpt', N, 0); s('SwitchEnabled', B, false);
  s('VirtualDeviceName', E, ''); s('SwitchOperation', N, 1); s('RouteGroupConnect', E, ''); s('RouteGroupDisconnect', E, '');
  s('MulticonnectMode', N, 1); s('OperationOrder', N, 2); s('ConnectionLifetime', N, 4); s('WaitForDebounce', B, true);
  s('PassAct', S, 'Next'); s('FailAct', S, 'Next'); s('PassActTarget', E, ''); s('FailActTarget', E, '');
  s('CustExpr', E, ''); s('CustTrueAct', S, 'Next'); s('CustFalseAct', S, 'Next'); s('CustTrueActTarget', E, ''); s('CustFalseActTarget', E, '');
  s('LoopType', S, 'NoLooping'); s('LoopWhile', E, ''); s('LoopStatus', E, '');
  s('LoopIncrement', E, 'RunState.LoopIndex += 1'); s('LoopInitialize', E, 'RunState.LoopIndex = 0'); s('LoopOpt', N, 0);
  s('PreExpr', E, ''); s('PostExpr', E, ''); s('StatusExpr', E, '');
  s('CanSpecifyModule', B, true); s('CanEditCode', B, true); s('CanEditModulePrototype', B, true);
  s('CanEditParameterAdditionalResults', B, true); s('PrecondIntExe', N, 0);
  add(make('CustomResults', 'Array')); add(make('AdditionalResultsHints', 'Array'));
  return ts;
}

// ---- value tables (observed: Normal, NoLooping, Custom, Next, PreloadWhenExecuted, UnloadWithFile; rest UNVERIFIED) --

const RUN_MODE: Record<string, RunMode> = { Normal: 'Normal', Skip: 'Skip', Pass: 'ForcePass', Fail: 'ForceFail' };
const RUN_MODE_OUT: Record<RunMode, string> = { Normal: 'Normal', Skip: 'Skip', ForcePass: 'Pass', ForceFail: 'Fail' };
const LOOP: Record<string, LoopType> = { NoLooping: 'None', Fixed: 'FixedIterations', PassFailCount: 'PassFailCount', Custom: 'Custom' };
const LOOP_OUT: Record<LoopType, string> = { None: 'NoLooping', FixedIterations: 'Fixed', PassFailCount: 'PassFailCount', Custom: 'Custom' };
const LOAD: Record<string, NonNullable<ModuleCall['loadOption']>> = {
  PreloadWhenExecuted: 'preload', PreloadWhenOpened: 'preloadWhenOpening', LoadDynamically: 'loadDynamically',
};
const UNLOAD: Record<string, NonNullable<ModuleCall['unloadOption']>> = {
  UnloadWithFile: 'withSequenceFile', UnloadAfterStep: 'afterStep', UnloadAfterSequence: 'afterSequence',
  UnloadOnError: 'onError', UnloadWhenUnloadingFile: 'whenUnloadingFile',
};
const BATCH = ['none', 'serial', 'parallel', 'oneThreadOnly'] as const;
const invert = <V extends string>(m: Record<string, V>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k])) as Record<V, string>;
const LOAD_OUT = invert(LOAD), UNLOAD_OUT = invert(UNLOAD);

function action(act: string | undefined, target: string | undefined): PostAction {
  switch (act) {
    case 'Goto': return { kind: 'goto', stepId: target ?? '' };
    case 'Terminate': return { kind: 'terminate' };
    case 'Callback': return { kind: 'callback', sequence: target ?? '' };
    case 'Break': return { kind: 'break' };
    default: return { kind: 'next' };
  }
}
function actionOut(a: PostAction): { act: string; target: string } {
  switch (a.kind) {
    case 'goto': return { act: 'Goto', target: a.stepId };
    case 'terminate': return { act: 'Terminate', target: '' };
    case 'callback': return { act: 'Callback', target: a.sequence };
    case 'break': return { act: 'Break', target: '' };
    default: return { act: 'Next', target: '' };
  }
}

// ---- settings -------------------------------------------------------------------------------------

/** The typed settings a TS container holds. Members missing from TS fall back to the defaults. */
export function settingsFromTS(ts: PropertyObject | undefined): StepSettings {
  const d = defaultSettings();
  if (!ts) return d;
  const t = (n: string) => text(get(ts, n));
  const s: StepSettings = { ...d };
  s.precondition = t('PreCond') ?? '';
  s.runMode = RUN_MODE[t('Mode') ?? 'Normal'] ?? 'Normal';
  const ro = num(get(ts, 'ResultOption'));
  s.recordResult = ro === undefined ? true : ro !== 0;
  s.ignoreRunTimeErrors = bool(get(ts, 'IgnoreRTE')) ?? false;
  s.preExpression = t('PreExpr') ?? '';
  s.postExpression = t('PostExpr') ?? '';
  s.statusExpression = t('StatusExpr') ?? '';
  s.stepFailureCausesSequenceFailure = bool(get(ts, 'StepFCSeqF')) ?? true;
  const looping: StepSettings['looping'] = { type: LOOP[t('LoopType') ?? 'NoLooping'] ?? 'None' };
  const opt = (k: keyof StepSettings['looping'], v: unknown) => { if (v !== undefined && v !== '') (looping as Record<string, unknown>)[k] = v; };
  opt('initExpr', t('LoopInitialize'));
  opt('whileExpr', t('LoopWhile'));
  opt('incrementExpr', t('LoopIncrement'));
  opt('statusExpr', t('LoopStatus'));
  opt('iterations', num(get(ts, 'LoopNumIterations')));
  opt('passCount', num(get(ts, 'LoopPassCount')));
  opt('failCount', num(get(ts, 'LoopFailCount')));
  s.looping = looping;
  const cust = t('CustExpr') ?? '';
  if (cust) {
    const c: PostAction = { kind: 'customCondition', condition: cust, onTrue: action(t('CustTrueAct'), t('CustTrueActTarget')), onFalse: action(t('CustFalseAct'), t('CustFalseActTarget')) };
    s.onPass = c; s.onFail = c;
  } else {
    s.onPass = action(t('PassAct'), t('PassActTarget'));
    s.onFail = action(t('FailAct'), t('FailActTarget'));
  }
  const useMutex = bool(get(ts, 'UseMutex')) ?? false;
  const mutex = t('MutexNameOrRef') ?? '';
  if (useMutex || mutex) s.lock = { name: mutex, lockType: useMutex ? 'useLockName' : 'none' };
  const bs = num(get(ts, 'BatchSyncOpt'));
  if (bs !== undefined && bs > 0 && bs < BATCH.length) s.batchSync = BATCH[bs];
  if (bool(get(ts, 'SwitchEnabled'))) {
    const op = num(get(ts, 'SwitchOperation')) ?? 1;
    const life = num(get(ts, 'ConnectionLifetime')) ?? 1;
    s.switching = {
      routes: [t('RouteGroupConnect') ?? ''].filter(Boolean),
      operation: op === 2 ? 'disconnect' : op === 3 ? 'connectDisconnect' : 'connect',
      lifetime: life === 2 ? 'sequence' : life === 3 ? 'execution' : life === 4 ? 'manual' : 'step',
    };
  }
  const links = getPath(ts, ['Requirements', 'Links']);
  s.requirements = (links?.elements ?? []).map((e) => String(e.value ?? ''));
  s.additionalResults = (get(ts, 'CustomResults')?.elements ?? []).map((e) => compact({
    name: text(get(e, 'Name')) ?? '', valueExpr: text(get(e, 'ValueToLog')) ?? '',
    condition: text(get(e, 'Condition')) || undefined,
  }));
  return s;
}

type Codec = { get: (s: StepSettings) => unknown; put: (ts: PropertyObject, s: StepSettings) => void };
const put = (ts: PropertyObject, n: string, kind: 'String' | 'Number' | 'Boolean' | 'Expression', v: string | number | boolean) =>
  setScalar(ts, n, kind, v, TS_ORDER);

const CODECS: Codec[] = [
  { get: (s) => s.precondition, put: (ts, s) => put(ts, 'PreCond', E, s.precondition) },
  { get: (s) => s.runMode, put: (ts, s) => put(ts, 'Mode', S, RUN_MODE_OUT[s.runMode]) },
  { get: (s) => s.recordResult, put: (ts, s) => put(ts, 'ResultOption', N, s.recordResult ? 1 : 0) },
  { get: (s) => s.ignoreRunTimeErrors, put: (ts, s) => put(ts, 'IgnoreRTE', B, s.ignoreRunTimeErrors) },
  { get: (s) => s.preExpression, put: (ts, s) => put(ts, 'PreExpr', E, s.preExpression) },
  { get: (s) => s.postExpression, put: (ts, s) => put(ts, 'PostExpr', E, s.postExpression) },
  { get: (s) => s.statusExpression, put: (ts, s) => put(ts, 'StatusExpr', E, s.statusExpression) },
  { get: (s) => s.stepFailureCausesSequenceFailure, put: (ts, s) => put(ts, 'StepFCSeqF', B, s.stepFailureCausesSequenceFailure) },
  {
    get: (s) => s.looping,
    put: (ts, s) => {
      const l = s.looping;
      put(ts, 'LoopType', S, LOOP_OUT[l.type]);
      put(ts, 'LoopInitialize', E, l.initExpr ?? '');
      put(ts, 'LoopWhile', E, l.whileExpr ?? '');
      put(ts, 'LoopIncrement', E, l.incrementExpr ?? '');
      put(ts, 'LoopStatus', E, l.statusExpr ?? '');
      if (l.iterations !== undefined) put(ts, 'LoopNumIterations', N, l.iterations);
      if (l.passCount !== undefined) put(ts, 'LoopPassCount', N, l.passCount);
      if (l.failCount !== undefined) put(ts, 'LoopFailCount', N, l.failCount);
    },
  },
  {
    get: (s) => [s.onPass, s.onFail],
    put: (ts, s) => {
      const custom = s.onPass.kind === 'customCondition' ? s.onPass : s.onFail.kind === 'customCondition' ? s.onFail : undefined;
      if (custom && custom.kind === 'customCondition') {
        const t = actionOut(custom.onTrue), f = actionOut(custom.onFalse);
        put(ts, 'CustExpr', E, custom.condition);
        put(ts, 'CustTrueAct', S, t.act); put(ts, 'CustTrueActTarget', E, t.target);
        put(ts, 'CustFalseAct', S, f.act); put(ts, 'CustFalseActTarget', E, f.target);
      } else put(ts, 'CustExpr', E, '');
      if (s.onPass.kind !== 'customCondition') { const a = actionOut(s.onPass); put(ts, 'PassAct', S, a.act); put(ts, 'PassActTarget', E, a.target); }
      if (s.onFail.kind !== 'customCondition') { const a = actionOut(s.onFail); put(ts, 'FailAct', S, a.act); put(ts, 'FailActTarget', E, a.target); }
    },
  },
  {
    get: (s) => s.lock,
    put: (ts, s) => { put(ts, 'UseMutex', B, s.lock?.lockType === 'useLockName' || s.lock?.lockType === 'step'); put(ts, 'MutexNameOrRef', E, s.lock?.name ?? ''); },
  },
  { get: (s) => s.batchSync, put: (ts, s) => put(ts, 'BatchSyncOpt', N, Math.max(0, BATCH.indexOf(s.batchSync ?? 'none'))) },
  {
    get: (s) => s.switching,
    put: (ts, s) => {
      const w = s.switching;
      put(ts, 'SwitchEnabled', B, !!w);
      if (!w) return;
      put(ts, 'RouteGroupConnect', E, w.routes.join(','));
      put(ts, 'SwitchOperation', N, w.operation === 'disconnect' ? 2 : w.operation === 'connectDisconnect' ? 3 : 1);
      put(ts, 'ConnectionLifetime', N, { step: 1, sequence: 2, execution: 3, manual: 4 }[w.lifetime]);
    },
  },
  {
    get: (s) => s.requirements,
    put: (ts, s) => {
      const req = ensure(ts, 'Requirements', () => make('Requirements', 'Container'), TS_ORDER);
      const links = ensure(req, 'Links', () => { const a = make('Links', 'Array'); a.elementType = { kind: 'String' }; return a; });
      setArrayElements(links, s.requirements.map((r) => ({ name: '', kind: 'String', value: r, flags: 0 })));
    },
  },
  {
    get: (s) => s.additionalResults,
    put: (ts, s) => {
      const arr = ensure(ts, 'CustomResults', () => make('CustomResults', 'Array'), TS_ORDER);
      const old = arr.elements ?? [];
      setArrayElements(arr, s.additionalResults.map((r, i) => {
        const e = old[i] ? clone(old[i]) : make('', 'Container', undefined, undefined, 'NI_CustomResult');
        if (!old[i]) e.xml = { tag: 'CustomResult', attrs: [['typename', 'NI_CustomResult'], ['xsi:type', 'NI_CustomResult'], ['name', '']] };
        setScalar(e, 'Name', E, r.name);
        setScalar(e, 'ValueToLog', E, r.valueExpr);
        setScalar(e, 'Condition', E, r.condition ?? '');
        return e;
      }));
    },
  },
];

// ---- module calls ---------------------------------------------------------------------------------

interface Leaf { name: string; kind: 'String' | 'Path' | 'Expression' | 'Boolean'; cls?: string }
interface AdapterShape {
  adapter: AdapterId;
  typeName: string;
  className: string;
  /** False until Task 8 confirms the member names. */
  verified: boolean;
  /** Containers between SData and the members, with their classnames. */
  via: [string, string][];
  path?: Leaf; entry?: Leaf; cls?: Leaf; member?: Leaf;
  params?: { array: string; elemClass: string; elemType: string; name: string; value: string; returnName?: string; type?: string };
  useCurrentFile?: Leaf;
}

/** SData shapes per adapter. Python, DLL (flexible C) and None are observed in golden.seq; the rest are UNVERIFIED. */
export const ADAPTER_SHAPES: AdapterShape[] = [
  { adapter: 'None', typeName: 'NoneStepAdditions', className: 'NoneModule', verified: true, via: [] },
  {
    adapter: 'Python', typeName: 'PythonStepAdditions', className: 'CPythonModule', verified: true, via: [['PythonCall', 'CPythonCall']],
    path: { name: 'ModulePath', kind: 'Path' }, entry: { name: 'FunctionOrAttributeName', kind: 'String' }, cls: { name: 'ClassName', kind: 'String' },
    params: { array: 'Parameters', elemClass: 'CPythonParameter', elemType: 'NI_PythonParameter', name: 'Name', value: 'ArgumentValue', returnName: 'Return Value', type: 'Type' },
  },
  {
    adapter: 'DLL', typeName: 'FlexCStepAdditions', className: 'FCModule', verified: true, via: [['Call', 'ExternalCall']],
    path: { name: 'LibPath', kind: 'Path' }, entry: { name: 'Func', kind: 'String' },
    params: { array: 'Parms', elemClass: 'FCParameter', elemType: 'FCParameter', name: 'Name', value: 'ArgVal', returnName: 'Return Value', type: 'Type' },
  },
  {
    adapter: 'Sequence', typeName: 'SequenceCallStepAdditions', className: 'SeqCallModule', verified: false, via: [],
    path: { name: 'SFPath', kind: 'Path' }, entry: { name: 'SeqName', kind: 'String' }, useCurrentFile: { name: 'UseCurFile', kind: 'Boolean' },
    params: { array: 'Prms', elemClass: 'SeqCallParameter', elemType: 'SeqCallParameter', name: 'Name', value: 'ArgVal' },
  },
  {
    adapter: 'LabVIEW', typeName: 'LabVIEWStepAdditions', className: 'LVModule', verified: false, via: [],
    path: { name: 'VIPath', kind: 'Path' }, params: { array: 'Parameters', elemClass: 'LVParameter', elemType: 'LVParameter', name: 'Name', value: 'ArgVal' },
  },
  {
    adapter: 'DotNet', typeName: 'DotNetStepAdditions', className: 'DotNetModule', verified: false, via: [],
    path: { name: 'AssemblyPath', kind: 'Path' }, cls: { name: 'ClassName', kind: 'String' }, member: { name: 'MemberName', kind: 'String' },
    params: { array: 'Parameters', elemClass: 'DotNetParameter', elemType: 'DotNetParameter', name: 'Name', value: 'ArgVal' },
  },
  {
    adapter: 'CVI', typeName: 'CVIStepAdditions', className: 'CVIModule', verified: false, via: [],
    path: { name: 'ModulePath', kind: 'Path' }, entry: { name: 'FunctionName', kind: 'String' },
  },
  {
    adapter: 'ActiveX', typeName: 'ActiveXStepAdditions', className: 'AXModule', verified: false, via: [],
    path: { name: 'ServerPath', kind: 'Path' }, cls: { name: 'ClassName', kind: 'String' }, member: { name: 'MemberName', kind: 'String' },
  },
];

/** Our own adapters (LabFlow, SCPI, Executable, anything TestStand lacks) are kept as JSON in this SData. */
export const SQ_MODULE_TYPE = 'SQ_ModuleAdditions';

const shapeOfSData = (sdata: PropertyObject | undefined) =>
  sdata ? ADAPTER_SHAPES.find((a) => a.typeName === sdata.typeName) ?? ADAPTER_SHAPES.find((a) => sdata.xml?.attrs?.some(([k, v]) => k === 'classname' && v === a.className)) : undefined;
const shapeOfAdapter = (a: AdapterId) => ADAPTER_SHAPES.find((s) => s.adapter === a);

function base(sdata: PropertyObject, shape: AdapterShape): PropertyObject | undefined {
  return getPath(sdata, shape.via.map(([n]) => n));
}

/** The adapter and module call a TS container holds. */
export function moduleFromTS(ts: PropertyObject | undefined): { adapter: AdapterId; module?: ModuleCall } {
  const sdata = get(ts, 'SData');
  if (!sdata) return { adapter: 'None' };
  if (sdata.typeName === SQ_MODULE_TYPE) {
    const adapter = text(get(sdata, 'Adapter')) ?? 'None';
    try { return { adapter, module: JSON.parse(text(get(sdata, 'Json')) ?? '') as ModuleCall }; } catch { return { adapter }; }
  }
  const shape = shapeOfSData(sdata);
  if (!shape) return { adapter: sdata.typeName ?? 'Unknown', module: { adapter: sdata.typeName ?? 'Unknown', params: [] } };
  if (shape.adapter === 'None') return { adapter: 'None' };
  const b = base(sdata, shape);
  const leaf = (l?: Leaf) => (l ? text(get(b, l.name)) || undefined : undefined);
  const m: ModuleCall = { adapter: shape.adapter, params: [] };
  m.path = leaf(shape.path);
  m.entry = leaf(shape.entry);
  m.className = leaf(shape.cls);
  m.member = leaf(shape.member);
  if (shape.params) {
    const ps = shape.params;
    m.params = (get(b, ps.array)?.elements ?? []).map((e) => {
      const name = text(get(e, ps.name)) ?? '';
      const p: ModuleParam = { name, valueExpr: text(get(e, ps.value)) ?? '', direction: ps.returnName && name === ps.returnName ? 'return' : 'in' };
      const ty = ps.type ? text(get(e, ps.type)) : undefined;
      if (ty !== undefined) p.type = ty;
      return p;
    });
  }
  const metaJson = text(get(sdata, 'SQ_Meta'));
  if (metaJson) {
    try {
      const meta = JSON.parse(metaJson) as {
        extra?: Record<string, unknown>;
        params?: { direction?: ModuleParam['direction']; type?: string; extra?: Record<string, unknown> }[];
      };
      if (meta.extra && typeof meta.extra === 'object') m.extra = meta.extra;
      if (Array.isArray(meta.params)) {
        meta.params.forEach((mp, i) => {
          if (!m.params[i]) return;
          if (mp.direction) m.params[i].direction = mp.direction;
          if (mp.type !== undefined) m.params[i].type = mp.type;
          if (mp.extra) m.params[i].extra = mp.extra;
        });
      }
    } catch { /* ignore malformed metadata */ }
  }
  if (shape.useCurrentFile) {
    const u = bool(get(b, shape.useCurrentFile.name));
    if (u !== undefined) m.seqCall = { useCurrentFile: u };
  }
  const lo = text(get(ts, 'LoadOpt')), un = text(get(ts, 'UnloadOpt'));
  if (lo && LOAD[lo]) m.loadOption = LOAD[lo];
  if (un && UNLOAD[un]) m.unloadOption = UNLOAD[un];
  return { adapter: shape.adapter, module: compact(m) };
}

function newSData(shape: AdapterShape): PropertyObject {
  const sd = make('SData', 'Container', undefined, shape.className, shape.typeName);
  let cur = sd;
  for (const [n, c] of shape.via) { const next = make(n, 'Container', undefined, c); cur.fields!.push(next); cur = next; }
  return sd;
}

function applyModule(ts: PropertyObject, adapter: AdapterId, m: ModuleCall | undefined): void {
  const shape = shapeOfAdapter(adapter);
  const current = get(ts, 'SData');
  if (!shape) {
    const sd = make('SData', 'Container', undefined, 'Obj', SQ_MODULE_TYPE);
    sd.fields!.push(make('Adapter', 'String', String(adapter)), make('Json', 'String', JSON.stringify(m ?? { adapter, params: [] })));
    replaceSData(ts, sd);
    return;
  }
  let sdata = current;
  if (!sdata || shapeOfSData(sdata) !== shape) { sdata = newSData(shape); replaceSData(ts, sdata); }
  if (shape.adapter === 'None' || !m) return;
  let b = sdata;
  for (const [n, c] of shape.via) b = ensure(b, n, () => make(n, 'Container', undefined, c));
  const leaf = (l: Leaf | undefined, v: string | undefined) => { if (l) setScalar(b, l.name, l.kind, v ?? ''); };
  leaf(shape.path, m.path); leaf(shape.entry, m.entry); leaf(shape.cls, m.className); leaf(shape.member, m.member);
  if (shape.useCurrentFile && m.seqCall?.useCurrentFile !== undefined) setScalar(b, shape.useCurrentFile.name, 'Boolean', m.seqCall.useCurrentFile);
  if (shape.params) {
    const ps = shape.params;
    const arr = ensure(b, ps.array, () => make(ps.array, 'Array'));
    const old = arr.elements ?? [];
    setArrayElements(arr, m.params.map((p, i) => {
      const prev = old.find((o) => text(get(o, ps.name)) === p.name) ?? undefined;
      const e = prev ? clone(prev) : make('', 'Container', undefined, undefined, ps.elemType);
      if (!prev) e.xml = { tag: ps.elemClass, attrs: [['typename', ps.elemType], ['xsi:type', ps.elemType], ['name', '']] };
      setScalar(e, ps.name, 'String', p.name);
      if (ps.type && !get(e, ps.type)) setScalar(e, ps.type, 'Number', 7);
      setScalar(e, ps.value, 'Expression', p.valueExpr);
      void i;
      return e;
    }));
  }
  const hasRichMeta = Boolean(
    (m.extra && Object.keys(m.extra).length > 0)
    || m.params.some((p) => p.direction === 'out' || p.direction === 'inout' || (p.direction === 'return' && p.name !== shape.params?.returnName) || p.type !== undefined || p.extra !== undefined),
  );
  if (hasRichMeta) {
    const meta = {
      ...(m.extra && Object.keys(m.extra).length > 0 ? { extra: m.extra } : {}),
      params: m.params.map((p) => compact({ direction: p.direction, type: p.type, extra: p.extra })),
    };
    setScalar(sdata, 'SQ_Meta', 'String', JSON.stringify(meta));
  }
  if (m.loadOption) setScalar(ts, 'LoadOpt', 'String', LOAD_OUT[m.loadOption], TS_ORDER);
  if (m.unloadOption) setScalar(ts, 'UnloadOpt', 'String', UNLOAD_OUT[m.unloadOption], TS_ORDER);
}

function replaceSData(ts: PropertyObject, sd: PropertyObject) {
  const fields = (ts.fields ??= []);
  const i = fields.findIndex((f) => f.name === 'SData');
  if (i >= 0) fields[i] = sd;
  else ensure(ts, 'SData', () => sd, TS_ORDER);
}

function noneSData(): PropertyObject { return newSData(ADAPTER_SHAPES[0]); }

// ---- the whole step -------------------------------------------------------------------------------

export interface TsParts { id: string; adapter: AdapterId; module?: ModuleCall; settings: StepSettings }

/** Reads a TS container into the step's typed parts. The container itself goes in settings.extra.ts. */
export function readTS(found: PropertyObject | undefined): TsParts {
  // A step without TS (only hand-written files) gets TestStand's defaults now, so the tree we hold is the
  // tree a save writes and a second read sees.
  const ts = found ?? tsSkeleton();
  const settings = settingsFromTS(ts);
  const { adapter, module } = moduleFromTS(ts);
  let id = text(get(ts, 'Id'));
  if (!id) { id = newId(); setScalar(ts, 'Id', 'String', id, TS_ORDER); }
  settings.extra = { ts };
  const parts: TsParts = { id, adapter, settings };
  if (module) parts.module = module;
  return parts;
}

/** The TS container to write for a step: the one read, patched where the typed parts changed. */
export function writeTS(step: StepDoc): PropertyObject {
  const kept = step.settings.extra?.ts as PropertyObject | undefined;
  const ts = kept ? clone(kept) : tsSkeleton();
  const was = settingsFromTS(ts);
  for (const c of CODECS) if (!same(c.get(was), c.get(step.settings))) c.put(ts, step.settings);
  if (text(get(ts, 'Id')) !== step.id) setScalar(ts, 'Id', 'String', step.id, TS_ORDER);
  const m = moduleFromTS(ts);
  if (m.adapter !== step.adapter || !same(m.module, step.adapter === 'None' ? undefined : step.module)) applyModule(ts, step.adapter, step.module);
  return ts;
}

/** A module call from the older Prop grammar's Step.Module container (Adapter, Path, Entry or Sequence). */
export function moduleFromPropGrammar(mod: PropertyObject): { adapter: AdapterId; module?: ModuleCall } {
  const raw = text(get(mod, 'Adapter')) ?? 'None';
  const adapter: AdapterId = raw === 'SequenceCall' ? 'Sequence' : raw === 'NoneAdapter' ? 'None' : raw;
  if (adapter === 'None') return { adapter };
  const m: ModuleCall = { adapter, params: [] };
  m.path = text(get(mod, 'Path')) || undefined;
  m.entry = text(get(mod, 'Entry')) || text(get(mod, 'Sequence')) || undefined;
  return { adapter, module: compact(m) };
}

/** Sets a module on a TS container (used by readers that build TS themselves). */
export function setModule(ts: PropertyObject, adapter: AdapterId, m?: ModuleCall): void {
  applyModule(ts, adapter, m);
}
