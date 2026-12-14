// Test helpers for the adapters lane: a StepExec without the engine, and a tiny expression evaluator that knows
// literals and lookups only (the real evaluator is the expr lane's; adapters only need "evaluate this argument").
import type { ExprValue } from '../shared/expr/contracts';
import type { ModuleCall, StationDoc, StepDoc } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import type { Measurement, StepExec, StepServices, StepStatus, SyncRegistry } from '../engine/contracts';
import { resolveTarget } from './framework';
import { defaultSearchDirectories } from './search-dirs';

export function fakeEvaluate(ctx: PropertyObject, stepProps: PropertyObject, src: string): ExprValue {
  const s = src.trim();
  if (s === '') return null;
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s);
  if (/^".*"$/s.test(s)) return JSON.parse(s.replace(/\\\\/g, '\\\\'));
  if (s === 'True' || s === 'true') return true;
  if (s === 'False' || s === 'false') return false;
  if (s === 'Nothing') return null;
  if (/^Int64\((-?\d+)\)$/.test(s)) return BigInt(/^Int64\((-?\d+)\)$/.exec(s)![1]);
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    return inner ? inner.split(',').map((x) => fakeEvaluate(ctx, stepProps, x)) : [];
  }
  const p = resolveTarget({ ctx, stepProps }, s);
  if (!p) throw new Error(`Unknown variable or property "${s}"`);
  // Containers, arrays and references evaluate to the property itself (ExprValue contract).
  return p.kind === 'Container' || p.kind === 'Array' || p.kind === 'Reference' ? p : (p.value ?? null);
}

export interface FakeStep extends StepExec {
  status?: StepStatus;
  measurements: Measurement[];
  simulated: boolean;
  outputs: string[];
  abort(): void;
}

export function testStation(over: Partial<StationDoc> = {}): StationDoc {
  return {
    stationGlobals: container('StationGlobals'),
    options: container('Options'),
    searchDirectories: defaultSearchDirectories(),
    typePalettes: [],
    modelPath: '',
    ...over,
  };
}

/** Builds a StepExec for `module`, with ThisContext roots Locals/Parameters/FileGlobals/StationGlobals/Step/RunState. */
export function fakeStep(module: ModuleCall, opts: {
  locals?: PropertyObject[]; executionId?: string; threadId?: number; sequenceFilePath?: string; station?: StationDoc;
  stepProps?: PropertyObject; signal?: AbortSignal;
} = {}): FakeStep {
  const ac = new AbortController();
  const stepProps = opts.stepProps ?? container('Step', [container('Result', [{ name: 'Numeric', kind: 'Number', value: 0, flags: 0 }, { name: 'Status', kind: 'String', value: '', flags: 0 }])]);
  const ctx = container('ThisContext', [
    container('Locals', opts.locals ?? []),
    container('Parameters'),
    container('FileGlobals'),
    opts.station?.stationGlobals ?? container('StationGlobals'),
    stepProps,
    container('RunState', [container('SequenceFile', [{ name: 'Path', kind: 'String', value: opts.sequenceFilePath ?? '', flags: 0 }])]),
  ]);
  const step: StepDoc = {
    id: 'ID#:test', name: 'Test step', type: 'Action', adapter: module.adapter, module, props: stepProps,
    settings: {
      precondition: '', runMode: 'Normal', recordResult: true, ignoreRunTimeErrors: false, preExpression: '', postExpression: '',
      statusExpression: '', looping: { type: 'None' }, onPass: { kind: 'next' }, onFail: { kind: 'next' },
      stepFailureCausesSequenceFailure: true, requirements: [], additionalResults: [],
    },
  };
  const outputs: string[] = [];
  const services: StepServices = {
    sync: {} as SyncRegistry,
    sessions: new Map(),
    dialog: async () => undefined,
    output: (m) => { outputs.push(m); },
    callSequence: async () => ({ status: 'Done', results: [] }),
    station: opts.station ?? testStation(),
    executionId: opts.executionId ?? 'exec-1',
    threadId: opts.threadId ?? 1,
  };
  const fake: FakeStep = {
    step, stepProps, ctx, env: {}, services, signal: opts.signal ?? ac.signal,
    evaluate: (e) => fakeEvaluate(ctx, stepProps, e),
    callModule: async () => {},
    setStatus: (s) => { fake.status = s; },
    addMeasurement: (m) => { fake.measurements.push(m); },
    markSimulated: () => { fake.simulated = true; },
    measurements: [], simulated: false, outputs,
    abort: () => ac.abort(),
  };
  (fake as FakeStep & { sequenceFilePath?: string }).sequenceFilePath = opts.sequenceFilePath;
  return fake;
}

export const numP = (name: string, value = 0): PropertyObject => ({ name, kind: 'Number', value, flags: 0 });
export const strP = (name: string, value = ''): PropertyObject => ({ name, kind: 'String', value, flags: 0 });
export const boolP = (name: string, value = false): PropertyObject => ({ name, kind: 'Boolean', value, flags: 0 });
export const refP = (name: string): PropertyObject => ({ name, kind: 'Reference', value: null, flags: 0 });
