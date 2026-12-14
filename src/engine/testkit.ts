// Engine test kit: builds sequence files in a few lines, a fake code module adapter, and an engine whose
// events and action trace are captured. Used by the engine tests only.
import { container, num, str, bool, type PropertyObject } from '../shared/model/property';
import { newSequence, newSequenceFile } from '../shared/model/factory';
import type { ModuleParam, SequenceDoc, SequenceFileDoc, StepDoc, StepSettings, StationDoc } from '../shared/model/doc';
import { makeStep } from '../shared/steps/builtins/core';
import { getStepType } from '../shared/steps/catalog';
import '../shared/steps/builtins/index';
import { AdapterError, type Adapter, type AdapterCallResult, type EngineEvent } from './contracts';
import { Engine, type EngineOptions, type ExecResult, type TraceEvent } from './executor';

/** Fake adapter. module.entry: "ok" | "fail" (throws) | "log:<text>" | "sleep:<ms>" | "out:<value>" (writes param "x"). */
export function fakeAdapter(log: string[]): Adapter {
  return {
    id: 'Fake',
    displayName: 'Fake',
    unsupportedReason: () => null,
    async call(module, inputs, sx): Promise<AdapterCallResult> {
      const e = module.entry ?? 'ok';
      if (e === 'fail') throw new AdapterError('module failed', -9001);
      if (e.startsWith('log:')) log.push(e.slice(4));
      if (e.startsWith('sleep:')) {
        await new Promise<void>((res, rej) => {
          const t = setTimeout(res, Number(e.slice(6)));
          sx.signal.addEventListener('abort', () => { clearTimeout(t); const er = new Error('stopped'); er.name = 'AbortError'; rej(er); }, { once: true });
        });
      }
      if (e.startsWith('out:')) return { outputs: { x: Number(e.slice(4)) }, moduleTimeMs: 0 };
      void inputs;
      return { outputs: {}, moduleTimeMs: 0 };
    },
  };
}

export function action(name: string, entry = 'ok', settings: Partial<StepSettings> = {}, params: ModuleParam[] = []): StepDoc {
  return makeStep('Action', name, [], settings, { adapter: 'Fake', module: { adapter: 'Fake', entry, params } });
}

export function statement(name: string, expr: string, settings: Partial<StepSettings> = {}): StepDoc {
  return makeStep('Statement', name, [], { ...settings, postExpression: expr });
}

export function seqCall(name: string, target: string, opts: {
  args?: [string, string][]; mode?: 'sameThread' | 'newThread' | 'newExecution' | 'remote'; sequenceExpr?: string; remoteHost?: string;
  wait?: boolean; settings?: Partial<StepSettings>; path?: string;
} = {}): StepDoc {
  const params: ModuleParam[] = (opts.args ?? []).map(([n, v]) => ({ name: n, valueExpr: v, direction: 'inout' }));
  return makeStep('SequenceCall', name, [], opts.settings ?? {}, {
    adapter: 'Sequence',
    module: {
      adapter: 'Sequence', path: opts.path ?? '', entry: target, params,
      seqCall: {
        useCurrentFile: !opts.path, executionMode: opts.mode ?? 'sameThread',
        ...(opts.sequenceExpr ? { sequenceExpr: opts.sequenceExpr } : {}),
        ...(opts.remoteHost ? { remoteHost: opts.remoteHost } : {}),
      },
      ...(opts.wait ? { extra: { waitForCompletion: true } } : {}),
    },
  });
}

/** A flow control step with props set by name. */
export function flow(type: string, name: string, props: Record<string, string | number | boolean> = {}): StepDoc {
  const s = getStepType(type)!.create(name);
  for (const [k, v] of Object.entries(props)) {
    const p = s.props.fields!.find((f) => f.name === k);
    if (!p) throw new Error(`${type} has no property ${k}`);
    p.value = v;
  }
  return s;
}

export function sequence(name: string, main: StepDoc[], opts: { setup?: StepDoc[]; cleanup?: StepDoc[]; locals?: PropertyObject[]; params?: PropertyObject[] } = {}): SequenceDoc {
  const s = newSequence(name);
  s.main = main;
  s.setup = opts.setup ?? [];
  s.cleanup = opts.cleanup ?? [];
  if (opts.locals) s.locals.fields = [...(s.locals.fields ?? []), ...opts.locals];
  if (opts.params) s.parameters.fields = opts.params;
  return s;
}

export function file(path: string, sequences: SequenceDoc[]): SequenceFileDoc {
  return newSequenceFile({ path, sequences, modelOption: { kind: 'none' } });
}

export function station(options: PropertyObject[] = [], globals: PropertyObject[] = []): StationDoc {
  return {
    stationGlobals: container('StationGlobals', globals),
    options: container('StationOptions', options),
    searchDirectories: [], typePalettes: [], modelPath: 'SequentialModel.seq',
  };
}

export interface Harness {
  engine: Engine;
  events: EngineEvent[];
  trace: TraceEvent[];
  log: string[];
  run(f: SequenceFileDoc, seq?: string): Promise<ExecResult>;
  /** Makes a file loadable by path (sequence calls to other files, models). */
  register(f: SequenceFileDoc): void;
  /** Action numbers per step name for the last runs (in order). */
  actionsOf(stepName: string): number[][];
}

export function harness(opts: Partial<EngineOptions> = {}): Harness {
  const events: EngineEvent[] = [];
  const trace: TraceEvent[] = [];
  const log: string[] = [];
  const files = new Map<string, SequenceFileDoc>();
  const engine = new Engine({
    emit: (e) => { events.push(e); opts.emit?.(e); },
    trace: (t) => trace.push(t),
    adapters: [fakeAdapter(log), ...(opts.adapters ?? [])],
    loadFile: opts.loadFile ?? (async (p) => { const f = files.get(p); if (!f) throw new Error(`no file ${p}`); return f; }),
    ...Object.fromEntries(Object.entries(opts).filter(([k]) => !['emit', 'adapters', 'loadFile'].includes(k))),
  });
  return {
    engine, events, trace, log,
    register(f) { if (f.path) files.set(f.path, f); },
    async run(f, seq = 'MainSequence') {
      if (f.path) files.set(f.path, f);
      return engine.startExecution({ file: f, sequence: seq }).done;
    },
    actionsOf(stepName) {
      const out: number[][] = [];
      let cur: number[] | undefined;
      for (const t of trace) {
        if (t.kind !== 'action' || t.stepName !== stepName) { continue; }
        if (t.n === 1) { cur = []; out.push(cur); }
        cur?.push(t.n);
      }
      return out;
    },
  };
}

export { container, num, str, bool };
