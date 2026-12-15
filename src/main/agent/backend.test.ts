// SequencerBackend (Task 62): the add-on's 39 tools over STAF Sequencer's documents and engine. The tools are the
// real ones (tools.ts) with a fake SDK; the documents are a real SeqDocStore; the engine is a scripted EngineLike.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { EngineEvent, EngineRequest, ResultRecord } from '../../engine/contracts';
import { SeqDocStore } from '../../shared/store/doc-store';
import { SequencerBackend } from './backend-sequencer';
import type { EngineLike } from './backend/engine';
import { flatten } from './backend/results';
import { limitText } from './backend/tree';
import { benchStation, psuEol, PSU_EOL_PATH } from './evals/psu-eol';
import { TOOL_NAMES } from './tool-names';
import { makeTestStandServer, toolSchemas, type ToolSdk } from './tools';

type FakeTool = { name: string; handler: (a: any) => Promise<{ content: { text: string }[]; isError?: boolean }> };
const fakeSdk: ToolSdk = { tool: (name, _d, _s, handler) => ({ name, handler }), createSdkMcpServer: (o) => o };

class FakeEngine implements EngineLike {
  sent: EngineRequest[] = [];
  private subs = new Set<(e: EngineEvent) => void>();
  send(req: EngineRequest) { this.sent.push(req); if (this.onSend) this.onSend(req); }
  on(cb: (e: EngineEvent) => void) { this.subs.add(cb); return () => this.subs.delete(cb); }
  emit(e: EngineEvent) { for (const s of this.subs) s(e); }
  onSend?: (r: EngineRequest) => void;
}

function rig() {
  const store = new SeqDocStore();
  const docId = store.open(psuEol(), PSU_EOL_PATH);
  let station = benchStation();
  const engine = new FakeEngine();
  // The engine starts a run as soon as it is asked, echoing the requestId (the contract's correlation field).
  engine.onSend = (r) => {
    if (r.t === 'start') queueMicrotask(() => engine.emit({ t: 'executionStarted', executionId: 'e1', name: r.sequence, file: PSU_EOL_PATH, requestId: r.requestId }));
  };
  const backend = new SequencerBackend({ store, station: () => station, setStation: (s) => (station = s), engine, engineTimeoutMs: 500 });
  backend.setView({ docId, sequence: 'MainSequence', group: 'Main', stepIds: [] });
  // The harness's per-turn change (harness.ts): one change.begin, reused by every edit of the turn.
  let changeId: string | null = null;
  const changes = { ensure: async () => (changeId ??= (await backend.request('change.begin', {})).changeId as string) };
  const server = makeTestStandServer({ sdk: fakeSdk, z, backend, changes, pollMs: 1 }) as { tools: FakeTool[] };
  const tool = (n: string) => server.tools.find((t) => t.name === n)!;
  const call = async (n: string, a: any = {}) => {
    const r = await tool(n).handler(a);
    const text = r.content[0].text;
    let data: any = null;
    try { data = JSON.parse(text); } catch { /* a sentence */ }
    return { text, data, isError: !!r.isError };
  };
  return { store, docId, engine, backend, call, changeIdOf: () => changeId, resetTurn: () => (changeId = null) };
}

describe('SequencerBackend: reads', () => {
  it('ts_context and ts_read_file show the gateway shapes from our documents', async () => {
    const { call } = rig();
    const ctx = (await call('ts_context')).data;
    expect(ctx.attached).toBe(true);
    expect(ctx.file).toMatchObject({ path: PSU_EOL_PATH, name: 'PSU_EOL.seq', saved: true, modified: false, executing: false });
    expect(ctx.sequence).toBe('MainSequence');
    expect(ctx.steps.map((s: any) => s.name)).toEqual(['Power up', 'Measure Vin', 'Measure Iq', 'Call TestFlow_Rail5V', 'Outputs off']);
    expect(ctx.steps[1]).toMatchObject({ group: 'Main', type: 'NumericLimitTest', limits: '12 <= x <= 12.2 V (GELE)' });
    expect(ctx.steps[2].limits).toBe('x <= 0.05 A (LE)');
    expect(ctx.steps[3].calls).toBe('TestFlow_Rail5V');
    expect(ctx.steps[0].expression).toBe('Locals.Vin = 12.08, Locals.Iq = 0.031');
    const file = (await call('ts_read_file')).data;
    expect(file.sequences.map((s: any) => s.name)).toEqual(['MainSequence', 'TestFlow_Rail5V']);
    expect(file.sequences[0].locals.map((v: any) => v.name)).toEqual(['Vin', 'Iq']);
    expect(file.modelOption).toBe('UseStationModel');
    const vin = (await call('ts_get', { target: 'step', step: 'Measure Vin', lookup: 'DataSource' })).data;
    expect(vin).toMatchObject({ type: 'String', value: 'Locals.Vin' });
    const whole = (await call('ts_get', { target: 'step', step: 'Measure Vin' })).data;
    expect(whole.step).toMatchObject({ type: 'NumericLimitTest' });
    expect((await call('ts_model')).data).toMatchObject({ option: 'UseStationModel', resolvesTo: 'SequentialModel.seq', entryPoints: ['Test UUTs', 'Single Pass'] });
  });

  it('limit text: one-sided comparisons show Low only; LOG has no limit', () => {
    expect(limitText('LE', '0.05', '0', 'A')).toBe('x <= 0.05 A (LE)');
    expect(limitText('GTLT', '1', '2', null)).toBe('1 < x < 2 (GTLT)');
    expect(limitText('LOG', '0', '0', null)).toMatch(/^no limit/);
  });
});

describe('SequencerBackend: edits', () => {
  it('ts_add_step then Undo all restores the tree', async () => {
    const { store, docId, call, backend, changeIdOf } = rig();
    const snapshot = structuredClone(store.get(docId));
    const added = await call('ts_add_step', { type: 'Numeric Limit Test', name: 'Measure V33', after: 'Measure Iq', props: { 'Limits.Low': 3.2, 'Limits.High': 3.4, 'TS.Requirements.Links': 'REQ-7' } });
    expect(added.isError).toBe(false);
    expect(added.data.step).toMatchObject({ name: 'Measure V33', group: 'Main', index: 2, type: 'NumericLimitTest' });
    const flow = await call('ts_add_step', { type: 'NI_Flow_If', name: 'If hot' });
    expect(flow.isError).toBe(false);
    await call('ts_set_step', { step: 'Measure Vin', props: { 'Limits.High': 12.15 } });
    await call('ts_add_variable', { name: 'V33', type: 'Number', value: 0 });
    const main = store.get(docId).sequences[0];
    expect(main.main.map((s) => s.name)).toEqual(['Measure Vin', 'Measure Iq', 'Measure V33', 'Call TestFlow_Rail5V', 'If hot']);
    expect(main.main[2].settings.requirements).toEqual(['REQ-7']);
    const ctx = (await call('ts_context')).data;
    expect(ctx.steps.find((s: any) => s.name === 'Measure V33').limits).toBe('3.2 <= x <= 3.4 (GELE)');
    expect(ctx.steps.find((s: any) => s.name === 'If hot').type).toBe('NI_Flow_If');
    // Undo all: the change card's button (harness undo -> change.undo).
    const undone = await backend.request('change.undo', { changeId: changeIdOf() });
    expect(undone.undone).toBe(true);
    expect(undone.edits).toHaveLength(4);
    expect(undone.edits[0]).toMatch(/^\+ Main\[2\] "Measure V33" \(NumericLimitTest\) in MainSequence/);
    expect(store.get(docId)).toEqual(snapshot);
    expect(store.isDirty(docId)).toBe(false);
  });

  it('Keep leaves the edits and closes the change; a bad call applies nothing', async () => {
    const { store, docId, call, backend, changeIdOf } = rig();
    await call('ts_set_property', { target: 'locals', lookup: 'Vin', value: 5 });
    const bad = await call('ts_set_step', { step: 'Measure Vin', props: { 'Limits.High': 12.3, 'Limits.Nope': 1 } });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/has no property Limits.Nope/);
    expect(store.get(docId).sequences[0].main[0].props.fields!.find((f) => f.name === 'Limits')!.fields![1].value).toBe(12.2);
    const kept = await backend.request('change.keep', { changeId: changeIdOf() });
    expect(kept).toMatchObject({ kept: true, edits: ['~ MainSequence Locals: Vin 0 -> 5'] });
    expect(store.get(docId).sequences[0].locals.fields![0].value).toBe(5);
  });

  it("an engineer's edit mid-turn keeps the agent's earlier edits; Undo all reverts only the later ones", async () => {
    const { store, docId, call, backend, changeIdOf } = rig();
    await call('ts_add_step', { type: 'Action', name: 'A1' });
    store.apply(docId, [{ op: 'renameStep', stepId: store.get(docId).sequences[0].main[0].id, name: 'Vin' }], { label: 'rename', source: 'user' });
    await call('ts_add_step', { type: 'Action', name: 'A2' });
    const r = await backend.request('change.undo', { changeId: changeIdOf() });
    expect(r.edits).toHaveLength(1);
    expect(r.kept).toHaveLength(1);
    expect(store.get(docId).sequences[0].main.map((x) => x.name)).toEqual(['Vin', 'Measure Iq', 'Call TestFlow_Rail5V', 'A1']);
  });

  it('edit tools refuse while running', async () => {
    const { store, docId, call, engine } = rig();
    const run = await call('ts_run', {});
    expect(run.isError).toBe(false);
    expect(run.data.executionId).toBe(1);
    expect(store.isLocked(docId)).toBe(true);
    const snapshot = structuredClone(store.get(docId));
    for (const [n, a] of [
      ['ts_add_step', { type: 'Action' }],
      ['ts_set_step', { step: 'Measure Vin', props: { 'Limits.High': 99 } }],
      ['ts_set_property', { target: 'locals', lookup: 'Vin', value: 1 }],
      ['ts_delete_step', { step: 'Measure Iq' }],
      ['ts_add_sequence', { name: 'X' }],
    ] as const) {
      const r = await call(n, a);
      expect(r.isError, n).toBe(true);
      expect(r.text).toMatch(/running/i);
    }
    expect(store.get(docId)).toEqual(snapshot);
    expect((await call('ts_context')).data.file.executing).toBe(true);
    engine.emit({ t: 'executionFinished', executionId: 'e1', status: 'Passed', results: [] });
    expect(store.isLocked(docId)).toBe(false);
    expect((await call('ts_add_step', { type: 'Action', name: 'After' })).isError).toBe(false);
  });
});

describe('SequencerBackend: runs', () => {
  const rec = (over: Partial<ResultRecord>): ResultRecord => ({
    stepId: '', stepName: '', stepType: 'Action', status: 'Done', sequencePath: ['MainSequence'], sequenceFile: PSU_EOL_PATH, group: 'Main',
    startedAt: 0, durationMs: 1, simulated: false, ...over,
  });

  it('ts_run_results returns only recorded values', async () => {
    const { call, engine } = rig();
    await call('ts_run', { entryPoint: 'Single Pass' });
    const start = engine.sent.find((r) => r.t === 'start')!;
    expect(start).toMatchObject({ t: 'start', entryPoint: 'Single Pass', modelPath: 'SequentialModel.seq' });
    const results: ResultRecord[] = [
      rec({ stepName: 'Measure Vin', stepType: 'NumericLimitTest', status: 'Passed', measurements: [{ value: 12.08, units: 'V', comp: 'GELE', low: 12, high: 12.2, status: 'Passed' }] }),
      // A failed test the engine recorded with no measurement (an error before it measured): no value may appear.
      rec({ stepName: 'Measure Iq', stepType: 'NumericLimitTest', status: 'Error', error: { code: -17000, msg: 'Instrument timeout' } }),
      rec({ stepName: 'Call TestFlow_Rail5V', stepType: 'SequenceCall', status: 'Passed', children: [
        rec({ stepName: 'Measure Vout', stepType: 'NumericLimitTest', status: 'Passed', sequencePath: ['MainSequence', 'TestFlow_Rail5V'], simulated: true, measurements: [{ value: 5.02, units: 'V', comp: 'GELE', low: 4.9, high: 5.1 }] }),
      ] }),
    ];
    engine.emit({ t: 'stepFinished', executionId: 'e1', threadId: 0, result: results[0] });
    const live = (await call('ts_run_results')).data;
    expect(live.state).toBe('Running');
    expect(live.results).toEqual([{ step: 'Measure Vin', status: 'Passed', value: 12.08, units: 'V', limits: '12 <= x <= 12.2 V (GELE)', type: 'NumericLimitTest' }]);
    engine.emit({ t: 'executionFinished', executionId: 'e1', status: 'Error', results });
    const r = (await call('ts_run_results')).data;
    expect(r.state).toBe('Stopped');
    expect(r.overall).toBe('Error');
    expect(r.results).toEqual([
      { step: 'Measure Vin', status: 'Passed', value: 12.08, units: 'V', limits: '12 <= x <= 12.2 V (GELE)', type: 'NumericLimitTest' },
      { step: 'Measure Iq', status: 'Error', error: 'Instrument timeout', type: 'NumericLimitTest' },
      { step: 'Call TestFlow_Rail5V', status: 'Passed', type: 'SequenceCall' },
      { step: 'Measure Vout', status: 'Passed', in: 'Call TestFlow_Rail5V', value: 5.02, units: 'V', limits: '4.9 <= x <= 5.1 V (GELE)', type: 'NumericLimitTest', simulated: true },
    ]);
    // Provenance: every number in the answer is one the engine recorded (12.08, 5.02 and the limits it applied).
    const numbers = JSON.stringify(r.results).match(/-?\d+(\.\d+)?/g)!.map(Number);
    const recorded = new Set(JSON.stringify(results).match(/-?\d+(\.\d+)?/g)!.map(Number));
    for (const n of numbers) expect(recorded.has(n), String(n)).toBe(true);
    expect(r.note).toMatch(/simulated/);
    expect(flatten([])).toEqual([]);
  });

  it("the engineer's own runs are listed, followed and controlled", async () => {
    const { call, engine, store, docId } = rig();
    const iq = store.get(docId).sequences[0].main[1].id;
    engine.emit({ t: 'executionStarted', executionId: 'own', name: 'MainSequence', file: PSU_EOL_PATH });
    const list = (await call('ts_list_runs')).data;
    expect(list.executions).toEqual([{ executionId: 1, name: 'MainSequence', startedHere: false, state: 'Running', termination: 'Normal' }]);
    engine.emit({ t: 'paused', executionId: 'own', threadId: 0, stepId: iq, reason: 'breakpoint' });
    engine.onSend = (r) => {
      if (r.t === 'evaluate') queueMicrotask(() => engine.emit({ t: 'evalResult', requestId: r.requestId, value: r.expr === 'Locals.Iq' ? 0.031 : undefined, error: r.expr === 'Locals.Iq' ? undefined : 'Unknown variable' }));
    };
    const ev = (await call('ts_run_eval', { expressions: ['Locals.Iq', 'Locals.Nope'] })).data;
    expect((await call('ts_run_status')).data).toMatchObject({ state: 'Paused', at: { sequence: 'MainSequence', group: 'Main', step: 'Measure Iq', index: 1 } });
    expect(ev.values).toEqual([{ expression: 'Locals.Iq', value: 0.031 }, { expression: 'Locals.Nope', error: 'Unknown variable' }]);
    await call('ts_run_control', { action: 'terminate' });
    expect(engine.sent.at(-1)).toEqual({ t: 'terminate', executionId: 'own' });
  });
});

describe('SequencerBackend: the rest of the gateway', () => {
  it('model, callbacks, types, modules, moves, breakpoints, help and station', async () => {
    const { store, docId, call } = rig();
    const ok = async (n: string, a: any = {}) => {
      const r = await call(n, a);
      expect(r.isError, `${n}: ${r.text}`).toBe(false);
      return r.data;
    };
    await ok('ts_set_model', { option: 'specific', path: 'BatchModel.seq' });
    expect(await ok('ts_model')).toMatchObject({ option: 'RequireSpecificModel', path: 'BatchModel.seq' });
    await ok('ts_set_model', { option: 'none' });
    expect((await ok('ts_model')).option).toBe('NoModel');
    await ok('ts_set_model', { option: 'station' });
    expect((await ok('ts_list_callbacks')).modelCallbacks).toContain('PreUUT');
    await ok('ts_override_callback', { name: 'preuut' });
    expect((await ok('ts_list_callbacks')).overridden).toEqual(['PreUUT']);
    await ok('ts_add_type', { name: 'RailSpec', fields: [{ name: 'Nominal', type: 'Number' }, { name: 'Label', type: 'String' }] });
    await ok('ts_add_variable', { name: 'Rail', type: 'RailSpec' });
    expect((await ok('ts_get', { target: 'locals', lookup: 'Rail', depth: 1 })).properties.map((p: any) => p.name)).toEqual(['Nominal', 'Label']);
    await ok('ts_add_step_type', { name: 'RailTest', basedOn: 'NumericLimitTest' });
    expect((await ok('ts_add_step', { type: 'RailTest', name: 'Rail check' })).step.type).toBe('RailTest');
    await ok('ts_add_step', { type: 'Action', name: 'Py', adapter: 'python' });
    const mod = await ok('ts_set_module', { step: 'Py', python: { modulePath: 'dmm.py', function: 'read_v', parameters: [{ name: 'channel', value: '1' }, { name: 'Return Value', value: 'Locals.Vin' }] } });
    expect(mod).toMatchObject({ kind: 'python', modulePath: 'dmm.py', function: 'read_v' });
    expect(mod.parameters).toEqual([{ name: 'Return Value', value: 'Locals.Vin', direction: 'return' }, { name: 'channel', value: '1', direction: 'in' }]);
    expect((await call('ts_set_module', { step: 'Measure Vin', python: { modulePath: 'x.py' } })).text).toMatch(/not the Python Adapter/);
    await ok('ts_move_step', { step: 'Measure Vin', after: 'Measure Iq' });
    await ok('ts_move_step', { step: 'Py', toGroup: 'Setup', toIndex: 0 });
    const main = store.get(docId).sequences[0];
    expect(main.main.map((x) => x.name)).toEqual(['Measure Iq', 'Measure Vin', 'Call TestFlow_Rail5V', 'Rail check']);
    expect(main.setup.map((x) => x.name)).toEqual(['Py', 'Power up']);
    await ok('ts_breakpoint', { step: 'Measure Vin', condition: 'Locals.Vin > 12' });
    expect((await ok('ts_list_breakpoints')).breakpoints).toEqual([{ sequence: 'MainSequence', group: 'Main', step: 'Measure Vin', enabled: true, condition: 'Locals.Vin > 12', passCount: 0 }]);
    expect((await ok('ts_help', { query: 'precondition' })).results[0].name).toBe('Step.Precondition');
    const st = await ok('ts_station');
    expect(st.stationOptions).toMatchObject({ TracingEnabled: true, StationModelSequenceFilePath: 'SequentialModel.seq' });
    expect(st.stepTypes.map((t: any) => t.name)).toEqual(expect.arrayContaining(['NumericLimitTest', 'SequenceCall', 'RailTest']));
    expect(await ok('ts_set_station_option', { option: 'TracingEnabled', value: false })).toMatchObject({ was: 'true', now: 'false' });
    expect((await ok('ts_files')).files).toEqual([{ path: PSU_EOL_PATH, name: 'PSU_EOL.seq', modified: true, attached: true, sequences: 3 }]);
    expect((await call('ts_save')).text).toMatch(/Keep or undo the open change first/);
    expect((await call('ts_get', { target: 'step', step: 'Nope' })).text).toMatch(/has no step named "Nope"/);
    expect((await call('ts_add_step', { type: 'Bogus' })).text).toMatch(/no step type named "Bogus"/);
  });
});

describe('the 39 tools', () => {
  const ADDON = path.resolve(__dirname, '../../../../_ours/ni-addon/host/src/teststand-tools.js');
  const FIXTURE = path.resolve(__dirname, 'evals/addon-tool-schemas.json');
  const jsonSchemas = (schemas: Record<string, Record<string, z.ZodType>>) =>
    Object.fromEntries(Object.entries(schemas).map(([n, s]) => [n, z.toJSONSchema(z.object(s))]));

  it('keeps every tool name and input schema of the add-on', () => {
    const ours = jsonSchemas(toolSchemas(z) as never);
    expect(Object.keys(ours)).toHaveLength(39);
    expect(Object.keys(ours).sort()).toEqual([...TOOL_NAMES].sort());
    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    expect(ours).toEqual(fixture);
    if (!existsSync(ADDON)) return; // the add-on source is outside this repo in CI; the fixture holds its schemas
    const require = createRequire(import.meta.url);
    const addon = require(ADDON);
    const captured: Record<string, Record<string, z.ZodType>> = {};
    addon.makeTestStandServer({ sdk: { tool: (n: string, _d: string, s: Record<string, z.ZodType>) => (captured[n] = s), createSdkMcpServer: (o: unknown) => o }, z, live: {} });
    expect(Object.keys(captured)).toEqual(Object.keys(ours));
    expect(jsonSchemas(captured)).toEqual(ours);
    expect([...addon.TOOL_NAMES]).toEqual([...TOOL_NAMES]);
  });
});
