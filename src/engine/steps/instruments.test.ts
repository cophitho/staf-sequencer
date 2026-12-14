import { describe, expect, it } from 'vitest';
import type { StationDoc } from '../../shared/model/doc';
import { container, num, resolve, setValue, str } from '../../shared/model/property';
import {
  DCPOWER_OP, DMM_OP, FGEN_OP, IVI_DCPOWER, IVI_DMM, IVI_FGEN, IVI_SCOPE, IVI_TOOLS, SCOPE_OP, TOOLS_OP, iviAttribute,
} from '../../shared/steps/builtins/instruments';
import { IVI_SWITCH, SWITCH_ACTION, SWITCH_EXEC_OP, SWITCH_MODE } from '../../shared/steps/builtins/switching';
import { SessionManager, sessionManagerFor, logicalNames } from '../instruments/session-manager';
import { SessionPool } from '../io/session-pool';
import { channelList } from '../instruments/classes';
import { instrumentBehaviors } from './instruments';
import { runStepSwitching, switchingBehaviors, switchingFor } from './switching';
import { emptyStation, fakeExec, runBehavior } from './testing';

const B = (t: string) => [...instrumentBehaviors, ...switchingBehaviors].find((b) => b.type === t)!;

function bench(): StationDoc {
  const st = emptyStation();
  st.options.fields!.push(
    container('InstrumentSessions', [str('DMM1', 'SIM::DMM'), str('PSU1', 'SIM::PSU'), str('Scope1', 'SIM::SCOPE'), str('Fgen1', 'SIM::FGEN'), str('Matrix', 'SIM::SWITCH')]),
    container('SwitchRoutes', [
      str('DMM to TP1', 'Matrix:101,201'),
      container('PSU to DUT', [str('Device', 'Matrix'), str('Channels', '102:104'), str('From', 'PSU+'), str('To', 'DUT_VCC')]),
    ]),
  );
  return st;
}
/** Closed channels on the simulated matrix, read through the station's own session. */
async function closed(st: StationDoc): Promise<string> {
  const m = sessionManagerFor(st);
  const h = await m.get('Matrix', 'probe');
  return (await m.pool.query(h.id, 'ROUT:CLOS:STAT?', new AbortController().signal)).trim();
}

describe('instrument class steps', () => {
  it('dmm class step against SIM:: returns labelled Simulated value', async () => {
    const st = bench();
    const cfg = IVI_DMM.create('Configure DMM');
    setValue(cfg.props, 'LogicalName', '"DMM1"');
    setValue(cfg.props, 'Configuration.Function', 'DCVolts');
    await runBehavior(B('NI_IviDmm'), fakeExec(cfg, { station: st }));

    const read = IVI_DMM.create('Read DMM');
    setValue(read.props, 'LogicalName', '"DMM1"');
    setValue(read.props, 'InstrOperation', DMM_OP.Read);
    const sx = await runBehavior(B('NI_IviDmm'), fakeExec(read, { station: st, locals: [num('V')] }));
    const v = resolve(read.props, 'Result.Reading.Data')!.value as number;
    expect(v).toBeGreaterThan(3.29);
    expect(v).toBeLessThan(3.31);
    expect(sx.simulated).toBe(true);
    expect(sx.measurements[0]).toMatchObject({ name: 'Reading', units: 'V' });

    // Initiate then Fetch, into a local.
    const init = IVI_DMM.create(); setValue(init.props, 'LogicalName', '"DMM1"'); setValue(init.props, 'InstrOperation', DMM_OP.Initiate);
    await runBehavior(B('NI_IviDmm'), fakeExec(init, { station: st }));
    const fetch = IVI_DMM.create(); setValue(fetch.props, 'LogicalName', '"DMM1"'); setValue(fetch.props, 'InstrOperation', DMM_OP.Fetch);
    setValue(fetch.props, 'Readings.Destination', 'Locals.V');
    const fx = await runBehavior(B('NI_IviDmm'), fakeExec(fetch, { station: st, locals: [num('V')] }));
    expect(resolve(fx.ctx, 'Locals.V')!.value).toBeCloseTo(3.3, 1);
  });

  it('power supply configure and measure, function generator, scope read', async () => {
    const st = bench();
    const ps = IVI_DCPOWER.create();
    setValue(ps.props, 'LogicalName', '"PSU1"');
    setValue(ps.props, 'Configuration.Voltage', 5);
    await runBehavior(B('NI_IviDCPower'), fakeExec(ps, { station: st }));
    const meas = IVI_DCPOWER.create();
    setValue(meas.props, 'LogicalName', '"PSU1"');
    setValue(meas.props, 'InstrOperation', DCPOWER_OP.Measure);
    const mx = await runBehavior(B('NI_IviDCPower'), fakeExec(meas, { station: st }));
    expect(resolve(meas.props, 'Result.Reading')!.elements![0].fields![0].value).toBe(5);
    expect(mx.measurements[0]).toMatchObject({ value: 5, units: 'V' });

    const fg = IVI_FGEN.create();
    setValue(fg.props, 'LogicalName', '"Fgen1"');
    setValue(fg.props, 'Configuration.Waveform', 'Square');
    setValue(fg.props, 'Configuration.Frequency', 2500);
    await runBehavior(B('NI_IviFgen'), fakeExec(fg, { station: st }));
    const m = sessionManagerFor(st);
    const h = await m.get('Fgen1', 'probe');
    const sig = new AbortController().signal;
    expect(await m.pool.query(h.id, 'FUNC?', sig)).toBe('SQU');
    expect(Number(await m.pool.query(h.id, 'FREQ?', sig))).toBe(2500);
    expect(await m.pool.query(h.id, 'OUTP?', sig)).toBe('1');
    void FGEN_OP;

    const sc = IVI_SCOPE.create();
    setValue(sc.props, 'LogicalName', '"Scope1"');
    await runBehavior(B('NI_IviScope'), fakeExec(sc, { station: st }));
    setValue(sc.props, 'InstrOperation', SCOPE_OP.Read);
    await runBehavior(B('NI_IviScope'), fakeExec(sc, { station: st }));
    const wave = resolve(sc.props, 'Result.Reading')!.elements![0];
    expect(wave.fields!.find((f) => f.name === 'Data')!.elements!.length).toBe(1000);
    expect(wave.fields!.find((f) => f.name === 'DeltaT')!.value).toBeCloseTo(1e-5);
  });

  it('tools: session info, reset, error query and SCPI attributes', async () => {
    const st = bench();
    const t = IVI_TOOLS.create();
    setValue(t.props, 'LogicalName', '"PSU1"');
    setValue(t.props, 'InstrOperation', TOOLS_OP.Attributes);
    const list = resolve(t.props, 'Attributes.List')!;
    list.elements = [iviAttribute('VOLT', 'Set', '12'), iviAttribute('VOLT', 'Get', 'Locals.Got'), iviAttribute('VOLT', 'Check', '12')]
      .map((a, i) => ({ ...a, name: `[${i}]` }));
    const sx = await runBehavior(B('NI_IviTools'), fakeExec(t, { station: st, locals: [str('Got')] }));
    expect(Number(resolve(sx.ctx, 'Locals.Got')!.value)).toBe(12);

    setValue(t.props, 'InstrOperation', TOOLS_OP.GetSessionInfo);
    setValue(t.props, 'SessionInfo.Resource', 'Locals.R');
    const ix = await runBehavior(B('NI_IviTools'), fakeExec(t, { station: st, locals: [str('R')] }));
    expect(resolve(ix.ctx, 'Locals.R')!.value).toBe('SIM::PSU');

    const bad = IVI_TOOLS.create(); setValue(bad.props, 'LogicalName', '"PSU1"'); setValue(bad.props, 'InstrOperation', TOOLS_OP.Attributes);
    resolve(bad.props, 'Attributes.List')!.elements = [iviAttribute('VOLT', 'Check', '3')];
    await expect(runBehavior(B('NI_IviTools'), fakeExec(bad, { station: st }))).rejects.toThrow(/expected 3/);

    const unknown = IVI_DMM.create(); setValue(unknown.props, 'LogicalName', '"NoSuchDmm"');
    await expect(runBehavior(B('NI_IviDmm'), fakeExec(unknown, { station: st }))).rejects.toThrow(/not a configured instrument logical name/);
  });

  it('sessions are shared across executions, locked per step, and close with the last execution', async () => {
    const st = bench();
    const pool = new SessionPool();
    const m = sessionManagerFor(st, () => new SessionManager(pool, () => logicalNames(st.options)));
    const step = IVI_DMM.create(); setValue(step.props, 'LogicalName', '"DMM1"'); setValue(step.props, 'InstrOperation', DMM_OP.Read);
    const a = fakeExec(step, { station: st, executionId: 'A' });
    const b = fakeExec(step, { station: st, executionId: 'B' });
    await Promise.all([runBehavior(B('NI_IviDmm'), a), runBehavior(B('NI_IviDmm'), b)]);
    expect(m.openNames()).toEqual(['dmm1']);
    await a.runExits('execution');
    expect(m.openNames()).toEqual(['dmm1']);
    await b.runExits('execution');
    expect(m.openNames()).toEqual([]);

    // Locking: two holders run one after the other.
    const order: string[] = [];
    const sig = new AbortController().signal;
    await Promise.all(['x', 'y'].map((who) => m.withLock('DMM1', who, sig, async () => { order.push(`${who}+`); await new Promise((r) => setTimeout(r, 10)); order.push(`${who}-`); })));
    expect(order).toEqual(['x+', 'x-', 'y+', 'y-']);
  });
});

describe('switching', () => {
  it('route connect and disconnect with step lifetime', async () => {
    const st = bench();
    const step = IVI_DMM.create('Measure TP1');
    step.settings.switching = { routes: ['DMM to TP1', 'PSU to DUT'], operation: 'connect', lifetime: 'step' };
    const sx = fakeExec(step, { station: st });
    const done = await runStepSwitching(sx);
    expect(await closed(st)).toBe('(@101,102,103,104,201)');
    expect(switchingFor(st).isConnected('DMM to TP1')).toBe(true);
    await done();
    expect(await closed(st)).toBe('(@)');
    expect(switchingFor(st).connectedRoutes()).toEqual([]);

    // Sequence lifetime stays connected after the step and disconnects when the sequence ends.
    step.settings.switching = { routes: ['DMM to TP1'], operation: 'connect', lifetime: 'sequence' };
    const sx2 = fakeExec(step, { station: st });
    await (await runStepSwitching(sx2))();
    expect(await closed(st)).toBe('(@101,201)');
    await sx2.runExits('sequence');
    expect(await closed(st)).toBe('(@)');
  });

  it('expression functions: SwitchConnect, SwitchFindRoute, SwitchDisconnectAll', async () => {
    const st = bench();
    const p = switchingFor(st);
    expect(p.findRoute('DUT_VCC', 'PSU+')).toBe('PSU to DUT');
    expect(p.findRoute('a', 'b')).toBe('');
    p.connect('PSU to DUT');
    p.connect('Matrix:110');
    await p.settle();
    expect(await closed(st)).toBe('(@102,103,104,110)');
    p.disconnectAll();
    await p.settle();
    expect(await closed(st)).toBe('(@)');
    expect(() => p.connect('Nowhere')).toThrow(/not a defined switch route/);
  });

  it('switch step: IVI connect/disconnect paths and Switch Executive routes', async () => {
    const st = bench();
    const s = IVI_SWITCH.create();
    setValue(s.props, 'LogicalName', '"Matrix"');
    setValue(s.props, 'ConnectDisconnect.Source', '"PSU+"');
    setValue(s.props, 'ConnectDisconnect.Destination', '"DUT_VCC"');
    await runBehavior(B('NI_IviSwitch'), fakeExec(s, { station: st }));
    expect(await closed(st)).toBe('(@102,103,104)');
    setValue(s.props, 'ConnectDisconnect.Action', SWITCH_ACTION.DisconnectAll);
    await runBehavior(B('NI_IviSwitch'), fakeExec(s, { station: st }));
    expect(await closed(st)).toBe('(@)');

    const e = IVI_SWITCH.create();
    setValue(e.props, 'InstrOperation', SWITCH_MODE.SwitchExecutive);
    setValue(e.props, 'SwitchExecutive.RoutesToConnect', '"DMM to TP1; PSU to DUT"');
    await runBehavior(B('NI_IviSwitch'), fakeExec(e, { station: st }));
    expect(switchingFor(st).connectedRoutes().sort()).toEqual(['DMM to TP1', 'PSU to DUT']);
    setValue(e.props, 'SwitchExecutive.Operation', SWITCH_EXEC_OP.DisconnectAll);
    await runBehavior(B('NI_IviSwitch'), fakeExec(e, { station: st }));
    expect(await closed(st)).toBe('(@)');
    expect(channelList('101, 102')).toBe('(@101,102)');
  });
});
