import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ModuleCall, ModuleParam } from '../shared/model/doc';
import { container, type PropertyObject } from '../shared/model/property';
import { resetAdapterSettings, setAdapterSettings } from './config';
import { runModuleCall } from './framework';
import { LabflowProgramAdapter, LabviewAdapter, mapOutputs, shapeInputs } from './labflow';
import { fakeStep, numP } from './testing';

const APP = resolve(__dirname, '..', '..');
const FIX = join(__dirname, 'fixtures', 'labview');
const LABFLOW = process.env.SQ_LABFLOW_ROOT ?? resolve(APP, '..', '..', 'OpenLabview', 'app');
const haveLabflow = existsSync(join(LABFLOW, 'src', 'engine', 'server.ts'));

const lv = new LabviewAdapter();
const lf = new LabflowProgramAdapter();

beforeAll(() => {
  if (!haveLabflow) return;
  execFileSync(process.execPath, [join(APP, 'scripts', 'build-hosts.mjs'), '--only', 'labflow', '--if-missing'], { stdio: 'inherit', env: { ...process.env, SQ_LABFLOW_ROOT: LABFLOW } });
}, 120_000);
afterAll(() => { lv.disposeAll(); lf.disposeAll(); });
afterEach(() => resetAdapterSettings());

const p = (name: string, valueExpr: string, direction: ModuleParam['direction'] = 'in'): ModuleParam => ({ name, valueExpr, direction });
const point = (name: string, x: number, y: number, extra: PropertyObject[] = []): PropertyObject => container(name, [numP('x', x), numP('y', y), ...extra], 'Point');
const scalePoint = (params: ModuleParam[]): ModuleCall => ({ adapter: 'LabVIEW', path: 'Scale Point.vi', params, extra: { decoded: join(FIX, 'scale-point.decoded.json') } });

describe('LabVIEW parameter shaping', () => {
  it('inputs and outputs are keyed by panel label; Use default leaves the control alone', () => {
    const m: ModuleCall = { adapter: 'LabVIEW', path: 'x.vi', params: [p('Gain', '2'), { ...p('Offset', '1'), useDefault: true }, p('Sum', 'Locals.S', 'out')] };
    expect(shapeInputs(m, { Gain: 2, Offset: 1 })).toEqual({ Gain: 2 });
    expect(mapOutputs(m, { sum: 4 })).toEqual({ Sum: 4 });
    expect(() => mapOutputs(m, {})).toThrow(/no indicator named "Sum"/);
  });
});

describe.runIf(haveLabflow)('LabVIEW and LabFlow adapters through the LabFlow host', () => {
  it('imported VI runs in LabFlow', async () => {
    const sx = fakeStep(scalePoint([p('Point In', 'Locals.P'), p('Gain', '3'), p('Sum', 'Locals.Sum', 'out')]), { locals: [point('P', 1, 2), numP('Sum')] });
    await runModuleCall(sx, () => lv);
    expect(sx.ctx.fields![0].fields!.find((f) => f.name === 'Sum')!.value).toBe(9);
  }, 60_000);

  it('cluster in and out maps to container', async () => {
    // The input container has an extra field and different case; the output container keeps its own field order.
    const input = container('In', [numP('Y', 5), numP('x', 4), numP('extra', 99)], 'Point');
    const output = container('Out', [numP('y', 0), numP('x', 0)], 'Point');
    const sx = fakeStep(scalePoint([p('Point In', 'Locals.In'), p('Gain', '0.5'), p('Point Out', 'Locals.Out', 'out')]), { locals: [input, output] });
    await runModuleCall(sx, () => lv);
    expect(output.fields!.map((f) => [f.name, f.value])).toEqual([['y', 2.5], ['x', 2]]);
    expect(input.fields!.map((f) => f.value)).toEqual([5, 4, 99]);
  }, 60_000);

  it('runs a LabFlow program (.lfp) with controls and indicators by label', async () => {
    const m: ModuleCall = { adapter: 'LabFlow', path: join(FIX, 'add-two-numbers.lfp'), params: [p('A', '40'), p('B', '2'), p('Sum', 'Locals.R', 'out')] };
    const sx = fakeStep(m, { locals: [numP('R')] });
    await runModuleCall(sx, () => lf);
    expect(sx.ctx.fields![0].fields![0].value).toBe(42);
    const bad = fakeStep({ ...m, params: [p('C', '1')] });
    await expect(runModuleCall(bad, () => lf)).rejects.toThrow(/has no control named "C"/);
  }, 60_000);

  it('a VI LabFlow cannot import falls through to the runtime route, which names what is missing', async () => {
    setAdapterSettings({ labview: { routes: ['labflow', 'runtime'], bridgeResource: '' } });
    const broken = join(mkdtempSync(join(tmpdir(), 'sq-lv-')), 'broken.json');
    writeFileSync(broken, JSON.stringify({ name: 'Broken.vi' }));
    const sx = fakeStep({ adapter: 'LabVIEW', path: 'Broken.vi', params: [], extra: { decoded: broken } });
    const err = await runModuleCall(sx, () => lv).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/^Module not supported on this platform: LabVIEW\. LabFlow could not import broken\.json: .+ No LabVIEW bridge is set/s);
  }, 60_000);

  it('the runtime route alone, with no bridge, raises the A4 error with the setup step', async () => {
    setAdapterSettings({ labview: { routes: ['runtime'], bridgeResource: '' } });
    const sx = fakeStep({ adapter: 'LabVIEW', path: 'Measure.vi', params: [] });
    await expect(runModuleCall(sx, () => lv)).rejects.toThrow(/^Module not supported on this platform: LabVIEW\. No LabVIEW bridge is set/);
  });
});
