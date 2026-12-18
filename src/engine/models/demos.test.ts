// Demo sequence examples (examples/sequences/Sequential_Model_Demo.seq & Parallel_Model_Demo.seq).
// SQ_WRITE_DEMOS=1 regenerates the committed XML .seq files; otherwise this test reads and executes both
// through the real Engine with their bound Sequential and Parallel process models.
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness } from '../testkit';
import type { EngineEvent, UutResult } from '../contracts';
import { registerWithEngine } from '../../results/engine-plugins';
import { readSequenceFile, writeSequenceFile } from '../../files/index';
import type { SequenceFileDoc, StepDoc } from '../../shared/model/doc';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import { extractModelDescriptor } from '../../shared/model/process-model';
import { bool, container, field, num, str } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import { makeStep } from '../../shared/steps/builtins/core';
import '../../shared/steps/builtins/index';
import { FLOW_PROPS } from '../../shared/steps/contracts';
import { SYNC_OPS } from '../../shared/steps/builtins/sync';
import { modelOptionsContainer, op, seq as modelSeq } from './build';

const examplesDir = resolve(__dirname, '../../../examples/sequences');

function stmt(name: string, expr: string, comment?: string): StepDoc {
  const s = getStepType('Statement')!.create(name);
  s.settings.postExpression = expr;
  if (comment) s.comment = comment;
  return s;
}

function numTest(name: string, dataSource: string, low: number, high: number, units: string): StepDoc {
  const s = getStepType('NumericLimitTest')!.create(name);
  const lim = field(s.props, 'Limits');
  if (lim) {
    const l = field(lim, 'Low'); if (l) l.value = low;
    const h = field(lim, 'High'); if (h) h.value = high;
  }
  const ds = field(s.props, 'DataSource'); if (ds) ds.value = dataSource;
  const comp = field(s.props, 'Comp'); if (comp) comp.value = 'GELE';
  const res = field(s.props, 'Result');
  const u = res ? field(res, 'Units') : undefined;
  if (u) u.value = units;
  return s;
}

function strTest(name: string, dataSource: string, expected: string, comp = 'CaseSensitive'): StepDoc {
  const s = getStepType('StringValueTest')!.create(name);
  const lim = field(s.props, 'Limits');
  const ls = lim ? field(lim, 'String') : undefined;
  if (ls) ls.value = expected;
  const ds = field(s.props, 'DataSource'); if (ds) ds.value = dataSource;
  const c = field(s.props, 'Comp'); if (c) c.value = comp;
  return s;
}

function passFail(name: string, dataSource: string): StepDoc {
  const s = getStepType('PassFailTest')!.create(name);
  const ds = field(s.props, 'DataSource'); if (ds) ds.value = dataSource;
  return s;
}

function waitStep(name: string, seconds: number): StepDoc {
  const s = getStepType('Wait')!.create(name);
  const t = field(s.props, 'WaitForTarget'); if (t) t.value = SYNC_OPS.wait.TimeInterval;
  const te = field(s.props, 'TimeExpr'); if (te) te.value = String(seconds);
  return s;
}

function forStep(name: string, loopVar: string, count: number): StepDoc {
  const s = getStepType('For')!.create(name);
  const lv = field(s.props, FLOW_PROPS.loopVariable); if (lv) lv.value = loopVar;
  const nl = field(s.props, FLOW_PROPS.numLoops); if (nl) nl.value = String(count);
  return s;
}

function endStep(name = 'End'): StepDoc {
  return getStepType('End')!.create(name);
}

function callLocal(name: string, seqName: string, comment?: string): StepDoc {
  const s = makeStep('SequenceCall', name, [], { recordResult: true }, {
    adapter: 'Sequence',
    module: { adapter: 'Sequence', path: '', entry: seqName, params: [], seqCall: { useCurrentFile: true, executionMode: 'sameThread' } },
  });
  if (comment) s.comment = comment;
  return s;
}

export function buildSequentialDemoDoc(): SequenceFileDoc {
  const main = newSequence('MainSequence', {
    comment: 'Modular 4-stage sequential test demo (runs simulated checks with no bench hardware).',
    locals: container('Locals', [bool('BenchReady', false), num('ElapsedStages', 0)]),
    setup: [stmt('Initialize Simulated Bench', 'Locals.BenchReady = True, Locals.ElapsedStages = 0', 'Prepares simulated fixture state before modules execute.')],
    main: [
      callLocal('Module 1 - Power Rail Check', 'Module_PowerRail_Check', 'Checks simulated 3.3V, 5.0V rails and supply current.'),
      callLocal('Module 2 - ADC Calibration', 'Module_ADC_Calibration', '3-point linearity calibration loop.'),
      callLocal('Module 3 - Comms Loopback', 'Module_Comms_Loopback', 'UART echo string match and CRC check.'),
      callLocal('Module 4 - Final Verdict', 'Module_Final_Verdict', 'Confirms all modules finished cleanly.'),
    ],
    cleanup: [stmt('Power Down Simulated Bench', 'Locals.BenchReady = False', 'Always executes even if a test step fails.')],
  });

  const power = newSequence('Module_PowerRail_Check', {
    comment: 'Simulated power rail verification module.',
    locals: container('Locals', [num('V33', 0), num('V50', 0), num('Icc', 0)]),
    main: [
      stmt('Sample Simulated Rails', 'Locals.V33 = 3.31, Locals.V50 = 5.02, Locals.Icc = 0.18'),
      numTest('3.3V Rail', 'Locals.V33', 3.15, 3.45, 'V'),
      numTest('5.0V Rail', 'Locals.V50', 4.75, 5.25, 'V'),
      numTest('Supply Current', 'Locals.Icc', 0.05, 0.35, 'A'),
      stmt('Record Stage Complete', 'FileGlobals.ModulesPassed += 1'),
    ],
  });

  const adc = newSequence('Module_ADC_Calibration', {
    comment: 'Simulated 3-point ADC linearity sweep.',
    locals: container('Locals', [num('Point', 0), num('ErrorPct', 0)]),
    main: [
      forStep('Sweep 3 Cal Points', 'Locals.Point', 3),
      stmt('Compute Simulated Error', 'Locals.ErrorPct = 0.08 + (Locals.Point * 0.05)'),
      numTest('ADC Linearity Error', 'Locals.ErrorPct', 0, 0.5, '%'),
      endStep('End Cal Loop'),
      stmt('Record Stage Complete', 'FileGlobals.ModulesPassed += 1'),
    ],
  });

  const comms = newSequence('Module_Comms_Loopback', {
    comment: 'Simulated UART echo and CRC verification.',
    locals: container('Locals', [str('RxFrame', ''), bool('CrcOk', false)]),
    main: [
      stmt('Receive Simulated Frame', 'Locals.RxFrame = "ACK_OK_V2", Locals.CrcOk = True'),
      strTest('UART Echo Check', 'Locals.RxFrame', 'ACK_OK_V2', 'CaseSensitive'),
      passFail('CRC Check', 'Locals.CrcOk'),
      stmt('Record Stage Complete', 'FileGlobals.ModulesPassed += 1'),
    ],
  });

  const verdict = newSequence('Module_Final_Verdict', {
    comment: 'Final readiness check after all modules execute.',
    locals: container('Locals', [bool('AllModulesOk', false)]),
    main: [
      waitStep('Fixture Settle (0.1s)', 0.1),
      stmt('Evaluate Module Count', 'Locals.AllModulesOk = (FileGlobals.ModulesPassed >= 3)'),
      passFail('All Modules Ready', 'Locals.AllModulesOk'),
    ],
  });

  const cbLoad = newSequence('SequenceFileLoad', {
    kind: 'Callback',
    comment: 'Engine callback: runs once when the sequence file is loaded.',
    main: [stmt('Initialize Station Context', 'FileGlobals.BenchName = "SIM-SEQ-BENCH-01", FileGlobals.RunCount = 0')],
  });

  const cbPreMain = newSequence('PreMainSequence', {
    kind: 'Callback',
    comment: 'Process model callback: runs before MainSequence for every UUT.',
    main: [stmt('Reset UUT Counters', 'FileGlobals.RunCount += 1, FileGlobals.ModulesPassed = 0, FileGlobals.LastCycleComplete = False')],
  });

  const cbPostMain = newSequence('PostMainSequence', {
    kind: 'Callback',
    comment: 'Process model callback: runs after MainSequence completes for every UUT.',
    main: [stmt('Mark Cycle Complete', 'FileGlobals.LastCycleComplete = True')],
  });

  return newSequenceFile({
    path: join(examplesDir, 'Sequential_Model_Demo.seq'),
    modelOption: { kind: 'file', path: 'SequentialModel.seq' },
    fileGlobals: container('FileGlobals', [
      str('BenchName', 'SIM-SEQ-BENCH-01'),
      num('RunCount', 0),
      num('ModulesPassed', 0),
      bool('LastCycleComplete', false),
    ]),
    sequences: [main, power, adc, comms, verdict, cbLoad, cbPreMain, cbPostMain],
  });
}

export function buildParallelDemoDoc(): SequenceFileDoc {
  const cbModelOpts = newSequence('ModelOptions', {
    kind: 'Callback',
    comment: 'Process model callback: sets NumTestSockets = 2 (change to 4 for quad-site testing).',
    parameters: container('Parameters', [modelOptionsContainer(2)]),
    main: [stmt('Configure 2 Parallel Sockets', 'Parameters.ModelOptions.NumTestSockets = 2')],
  });

  const cbLoad = newSequence('SequenceFileLoad', {
    kind: 'Callback',
    comment: 'Engine callback: marks the station mode when loaded.',
    main: [stmt('Set Parallel Mode Label', 'FileGlobals.StationMode = "Parallel-MultiSocket"')],
  });

  const cbPreMain = newSequence('PreMainSequence', {
    kind: 'Callback',
    comment: 'Process model callback: records which socket started MainSequence.',
    main: [stmt('Track Socket Start', 'FileGlobals.LastSocketStarted = RunState.TestSockets.MyIndex')],
  });

  const cbPostMain = newSequence('PostMainSequence', {
    kind: 'Callback',
    comment: 'Process model callback: records which socket finished MainSequence.',
    main: [stmt('Track Socket Finish', 'FileGlobals.LastSocketFinished = RunState.TestSockets.MyIndex')],
  });

  const main = newSequence('MainSequence', {
    comment: 'Parallel multi-socket demo: each socket executes independently using RunState.TestSockets.MyIndex.',
    locals: container('Locals', [num('SocketId', 0), bool('FixtureLocked', false)]),
    setup: [stmt('Socket Fixture Lock', 'Locals.SocketId = RunState.TestSockets.MyIndex, Locals.FixtureLocked = True')],
    main: [
      callLocal('Socket Init Module', 'Socket_Init_Module', 'Checks socket-specific 3.3V supply rail.'),
      callLocal('Socket Voltage Sweep Module', 'Socket_Voltage_Sweep', '3-step load stability sweep per socket.'),
      callLocal('Socket Self-Test Module', 'Socket_Self_Test', 'Firmware ID and socket isolation check.'),
    ],
    cleanup: [stmt('Socket Fixture Release', 'Locals.FixtureLocked = False')],
  });

  const sockInit = newSequence('Socket_Init_Module', {
    comment: 'Initializes the active test socket and verifies its simulated 3.3V rail.',
    locals: container('Locals', [num('SocketId', 0), num('Vrail', 0)]),
    main: [
      stmt('Measure Socket 3.3V Rail', 'Locals.SocketId = RunState.TestSockets.MyIndex, Locals.Vrail = 3.30 + (Locals.SocketId * 0.01)'),
      numTest('Socket 3.3V Supply', 'Locals.Vrail', 3.2, 3.4, 'V'),
      waitStep('Socket Power Stabilize (0.15s)', 0.15),
    ],
  });

  const sockSweep = newSequence('Socket_Voltage_Sweep', {
    comment: 'Runs a 3-step simulated load sweep per socket so parallel tiles visibly run concurrently.',
    locals: container('Locals', [num('StepIdx', 0), num('RippleMv', 0)]),
    main: [
      forStep('Sweep 3 Load Steps', 'Locals.StepIdx', 3),
      stmt('Compute Simulated Ripple', 'Locals.RippleMv = 12 + (Locals.StepIdx * 4) + RunState.TestSockets.MyIndex'),
      numTest('Load Step Stability', 'Locals.RippleMv', 0, 50, 'mV'),
      waitStep('Step Dwell (0.1s)', 0.1),
      endStep('End Sweep Loop'),
    ],
  });

  const sockSelf = newSequence('Socket_Self_Test', {
    comment: 'Checks simulated firmware version and socket isolation.',
    locals: container('Locals', [str('FwVersion', ''), bool('Isolated', false)]),
    main: [
      stmt('Query Simulated DUT', 'Locals.FwVersion = "STAF-2.1", Locals.Isolated = True'),
      strTest('Firmware Version', 'Locals.FwVersion', 'STAF-2.1', 'CaseSensitive'),
      passFail('Socket Isolation Check', 'Locals.Isolated'),
    ],
  });

  return newSequenceFile({
    path: join(examplesDir, 'Parallel_Model_Demo.seq'),
    modelOption: { kind: 'file', path: 'ParallelModel.seq' },
    fileGlobals: container('FileGlobals', [
      str('StationMode', 'Parallel-MultiSocket'),
      num('LastSocketStarted', -1),
      num('LastSocketFinished', -1),
    ]),
    sequences: [main, sockInit, sockSweep, sockSelf, cbModelOpts, cbLoad, cbPreMain, cbPostMain],
  });
}

async function maybeWriteAndRead(fileName: string, doc: SequenceFileDoc): Promise<SequenceFileDoc> {
  const target = join(examplesDir, fileName);
  if (process.env.SQ_WRITE_DEMOS === '1') {
    const tmp = mkdtempSync(join(tmpdir(), 'sq-demos-'));
    const fresh = join(tmp, fileName);
    await writeSequenceFile(doc, fresh);
    mkdirSync(examplesDir, { recursive: true });
    writeFileSync(target, readFileSync(fresh));
  }
  return (await readSequenceFile(target)).doc;
}

export function buildBatchDemoDoc(): SequenceFileDoc {
  const cbModelOpts = newSequence('ModelOptions', {
    kind: 'Callback',
    comment: 'Configures 2 synchronized batch sockets.',
    parameters: container('Parameters', [modelOptionsContainer(2)]),
    main: [stmt('Configure 2 Batch Sockets', 'Parameters.ModelOptions.NumTestSockets = 2')],
  });
  const cbPreBatch = newSequence('PreBatchLoop', {
    kind: 'Callback',
    comment: 'Runs once before the batch loop begins.',
    main: [stmt('Init Batch Counter', 'FileGlobals.BatchCycles += 1')],
  });
  const cbPostBatch = newSequence('PostBatchLoop', {
    kind: 'Callback',
    comment: 'Runs once after the batch loop completes.',
    main: [stmt('Mark Batch Complete', 'FileGlobals.BatchComplete = True')],
  });
  const cbPreMain = newSequence('PreMainSequence', {
    kind: 'Callback',
    main: [stmt('Record Socket Entry', 'FileGlobals.LastSocket = RunState.TestSockets.MyIndex')],
  });
  const cbPostMain = newSequence('PostMainSequence', {
    kind: 'Callback',
    main: [stmt('Mark Socket Complete', 'FileGlobals.LastSocket = RunState.TestSockets.MyIndex')],
  });

  const main = newSequence('MainSequence', {
    comment: 'Synchronized multi-socket batch test demo.',
    locals: container('Locals', [num('SocketId', 0)]),
    setup: [stmt('Bind Socket Index', 'Locals.SocketId = RunState.TestSockets.MyIndex')],
    main: [
      callLocal('Batch Power-Up Module', 'Batch_PowerUp_Module'),
      callLocal('Batch Measurement Module', 'Batch_Measurement_Module'),
      callLocal('Batch Summary Module', 'Batch_Summary_Module'),
    ],
  });
  const powerUp = newSequence('Batch_PowerUp_Module', {
    locals: container('Locals', [num('BusV', 0)]),
    main: [
      stmt('Ramp Simulated Bus', 'Locals.BusV = 12.02 + (RunState.TestSockets.MyIndex * 0.05)'),
      numTest('12V Batch Supply', 'Locals.BusV', 11.4, 12.6, 'V'),
      waitStep('Batch Stabilize (0.1s)', 0.1),
    ],
  });
  const meas = newSequence('Batch_Measurement_Module', {
    locals: container('Locals', [num('CurrentMa', 0)]),
    main: [
      stmt('Measure Simulated Load', 'Locals.CurrentMa = 240 + (RunState.TestSockets.MyIndex * 10)'),
      numTest('Quiescent Current', 'Locals.CurrentMa', 150, 350, 'mA'),
    ],
  });
  const summary = newSequence('Batch_Summary_Module', {
    locals: container('Locals', [bool('Ok', true)]),
    main: [passFail('Batch Socket Ready', 'Locals.Ok')],
  });

  return newSequenceFile({
    path: join(examplesDir, 'Batch_Model_Demo.seq'),
    modelOption: { kind: 'file', path: 'BatchModel.seq' },
    fileGlobals: container('FileGlobals', [num('BatchCycles', 0), bool('BatchComplete', false), num('LastSocket', -1)]),
    sequences: [main, powerUp, meas, summary, cbModelOpts, cbPreBatch, cbPostBatch, cbPreMain, cbPostMain],
  });
}

export function buildCustomResultPluginDemoDoc(): SequenceFileDoc {
  const hook = (name: string, label: string, params: ReturnType<typeof container>[] = []) =>
    newSequence(name, {
      comment: `Custom .seq Result Processing plug-in hook: ${label}`,
      parameters: container('Parameters', params),
      main: [
        stmt(
          `Record ${label} Hook`,
          `StationGlobals.CustomPluginEvents = StationGlobals.CustomPluginEvents + 1, StationGlobals.LastPluginHook = "${label}"`,
        ),
      ],
    });
  return newSequenceFile({
    path: join(examplesDir, 'Custom_Result_Plugin_Demo.seq'),
    modelOption: { kind: 'none' },
    sequences: [
      hook('Model Plugin - Begin', 'Begin'),
      hook('Model Plugin - UUT Start', 'UUT Start'),
      hook('Model Plugin - OnTheFly Step Results', 'OnTheFly Step Results'),
      hook('Model Plugin - UUT Done', 'UUT Done'),
      hook('Model Plugin - Post UUT', 'Post UUT'),
      hook('Model Plugin - End', 'End'),
    ],
  });
}

export function buildResultProcessingDemoDoc(): SequenceFileDoc {
  const main = newSequence('MainSequence', {
    comment: 'Rich result demo (Numeric Limit, String Value, Pass/Fail, For-loop) designed to pair with Result Processing plug-ins and Custom_Result_Plugin_Demo.seq.',
    locals: container('Locals', [num('Vout', 0), num('Idx', 0), str('BuildId', ''), bool('SelfTestOk', true)]),
    setup: [stmt('Init DUT Context', 'Locals.BuildId = "STAF-RP-100", Locals.SelfTestOk = True')],
    main: [
      stmt('Sample Simulated Output', 'Locals.Vout = 5.01'),
      numTest('Primary 5V Output', 'Locals.Vout', 4.9, 5.1, 'V'),
      forStep('Repeatability Loop (3x)', 'Locals.Idx', 3),
      stmt('Simulate Reading', 'Locals.Vout = 4.99 + (Locals.Idx * 0.01)'),
      numTest('5V Repeatability Sample', 'Locals.Vout', 4.9, 5.1, 'V'),
      endStep('End Repeatability Loop'),
      strTest('Build ID Verification', 'Locals.BuildId', 'STAF-RP-100', 'CaseSensitive'),
      passFail('Built-in Self Test', 'Locals.SelfTestOk'),
    ],
    cleanup: [stmt('Cleanup Complete', 'FileGlobals.CyclesCompleted += 1')],
  });
  const cbLoad = newSequence('SequenceFileLoad', {
    kind: 'Callback',
    main: [stmt('Init Step Counter', 'FileGlobals.PreSteps = 0, FileGlobals.PostSteps = 0, FileGlobals.CyclesCompleted = 0')],
  });
  const cbPreStep = newSequence('SequenceFilePreStep', {
    kind: 'Callback',
    main: [stmt('Count Pre-Step', 'FileGlobals.PreSteps += 1')],
  });
  const cbPostStep = newSequence('SequenceFilePostStep', {
    kind: 'Callback',
    main: [stmt('Count Post-Step', 'FileGlobals.PostSteps += 1')],
  });
  const cbPreMain = newSequence('PreMainSequence', {
    kind: 'Callback',
    main: [stmt('Mark PreMain', 'FileGlobals.LastHook = "PreMainSequence"')],
  });
  const cbPostMain = newSequence('PostMainSequence', {
    kind: 'Callback',
    main: [stmt('Mark PostMain', 'FileGlobals.LastHook = "PostMainSequence"')],
  });
  const cbPluginOpts = newSequence('ModelPluginOptions', {
    kind: 'Callback',
    comment: 'Placeholder callback invoked before model plug-in execution.',
    main: [stmt('Note Plugin Options', 'FileGlobals.LastHook = "ModelPluginOptions"')],
  });
  const cbPluginCfg = newSequence('ModelPluginConfiguration', {
    kind: 'Callback',
    comment: 'Placeholder callback invoked when loading Result Processing configuration.',
    main: [stmt('Note Plugin Config', 'FileGlobals.LastHook = "ModelPluginConfiguration"')],
  });

  return newSequenceFile({
    path: join(examplesDir, 'Result_Processing_Demo.seq'),
    modelOption: { kind: 'file', path: 'SequentialModel.seq' },
    fileGlobals: container('FileGlobals', [
      num('PreSteps', 0),
      num('PostSteps', 0),
      num('CyclesCompleted', 0),
      str('LastHook', ''),
    ]),
    sequences: [main, cbLoad, cbPreStep, cbPostStep, cbPreMain, cbPostMain, cbPluginOpts, cbPluginCfg],
  });
}

export function buildCustomProcessModelDemoDoc(): SequenceFileDoc {
  const burnInEp = modelSeq('Burn-In Qualification', 'ExecutionEntryPoint', {
    epNameExpr: '"Burn-In Qualification"',
    comment: 'Custom Execution Entry Point running PreBurnIn -> PreMain -> MainSequence -> PostMain -> PostBurnIn.',
    main: [
      callLocal('PreBurnIn', 'PreBurnIn'),
      callLocal('PreMainSequence', 'PreMainSequence'),
      callLocal('MainSequence', 'MainSequence'),
      callLocal('PostMainSequence', 'PostMainSequence'),
      callLocal('PostBurnIn', 'PostBurnIn'),
    ],
  });
  const calEp = modelSeq('Calibration Pass', 'ExecutionEntryPoint', {
    epNameExpr: '"Calibration Pass"',
    comment: 'Custom Execution Entry Point for quick calibration verification.',
    main: [
      callLocal('PreMainSequence', 'PreMainSequence'),
      callLocal('MainSequence', 'MainSequence'),
      callLocal('PostMainSequence', 'PostMainSequence'),
    ],
  });
  const singleEp = modelSeq('Single Pass', 'ExecutionEntryPoint', {
    epNameExpr: '"Single Pass"',
    comment: 'Runs MainSequence once directly.',
    main: [callLocal('MainSequence', 'MainSequence')],
  });
  const cfgLimitsEp = modelSeq('Configure Burn-In Limits', 'ConfigurationEntryPoint', {
    epNameExpr: '"Configure Burn-In Limits"',
    comment: 'Custom Configuration Entry Point example for the Configure menu.',
    main: [op('Configure Burn-In Placeholder', 'Noop')],
  });
  const cbMain = newSequence('MainSequence', { kind: 'Callback', comment: 'Override MainSequence in the client file.' });
  const cbPreBurn = newSequence('PreBurnIn', { kind: 'Callback', comment: 'Override PreBurnIn in the client file to ramp chamber/supplies.' });
  const cbPostBurn = newSequence('PostBurnIn', { kind: 'Callback', comment: 'Override PostBurnIn in the client file to cool down chamber.' });
  const cbPreMain = newSequence('PreMainSequence', { kind: 'Callback' });
  const cbPostMain = newSequence('PostMainSequence', { kind: 'Callback' });

  const doc = newSequenceFile({
    path: join(examplesDir, 'Custom_ProcessModel_Demo.seq'),
    modelOption: { kind: 'none' },
    sequences: [burnInEp, calEp, singleEp, cfgLimitsEp, cbMain, cbPreBurn, cbPostBurn, cbPreMain, cbPostMain],
  });
  doc.props.fields!.push(num('Type', 1), bool('IsProcessModel', true));
  return doc;
}

export function buildCustomModelClientDemoDoc(): SequenceFileDoc {
  const main = newSequence('MainSequence', {
    comment: 'Client sequence bound to Custom_ProcessModel_Demo.seq. Run via Execute > Burn-In Qualification!',
    locals: container('Locals', [num('ChamberTempC', 0), num('RailV', 0)]),
    main: [
      passFail('Verify PreBurnIn Executed', 'FileGlobals.BurnInPrepared'),
      stmt('Sample Burn-In Telemetry', 'Locals.ChamberTempC = 84.5, Locals.RailV = 3.31'),
      numTest('Burn-In Temperature', 'Locals.ChamberTempC', 75, 95, 'C'),
      numTest('Burn-In 3.3V Rail', 'Locals.RailV', 3.15, 3.45, 'V'),
    ],
  });
  const cbPreBurn = newSequence('PreBurnIn', {
    kind: 'Callback',
    comment: 'Overrides Custom_ProcessModel_Demo.seq PreBurnIn callback.',
    main: [stmt('Prepare Burn-In Chamber', 'FileGlobals.BurnInPrepared = True')],
  });
  const cbPostBurn = newSequence('PostBurnIn', {
    kind: 'Callback',
    comment: 'Overrides Custom_ProcessModel_Demo.seq PostBurnIn callback.',
    main: [stmt('Finish Burn-In Cooldown', 'FileGlobals.BurnInFinished = True')],
  });

  return newSequenceFile({
    path: join(examplesDir, 'Custom_Model_Client_Demo.seq'),
    modelOption: { kind: 'file', path: 'Custom_ProcessModel_Demo.seq' },
    fileGlobals: container('FileGlobals', [bool('BurnInPrepared', false), bool('BurnInFinished', false)]),
    sequences: [main, cbPreBurn, cbPostBurn],
  });
}

describe('demo process model sequences', () => {
  it('executes Sequential_Model_Demo.seq cleanly under SequentialModel.seq', async () => {
    const doc = await maybeWriteAndRead('Sequential_Model_Demo.seq', buildSequentialDemoDoc());
    expect(doc.modelOption).toEqual({ kind: 'file', path: 'SequentialModel.seq' });

    const uuts: UutResult[] = [];
    const h = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'uutDone') uuts.push(e.uut);
      },
    });

    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', entryPoint: 'Single Pass' });
    const out = await ex.done;
    expect(out.status).toBe('Passed');
    expect(uuts).toHaveLength(1);
    expect(uuts[0].status).toBe('Passed');

    // Also test Test UUTs loop with 1 mocked serial then Stop.
    let prompted = 0;
    const uuts2: UutResult[] = [];
    let engine2!: ReturnType<typeof harness>['engine'];
    const h2 = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'dialog' && e.kind === 'uutInfo') {
          prompted++;
          queueMicrotask(() => void engine2.handle({ t: 'dialogReply', dialogId: e.dialogId, value: prompted === 1 ? { serialNumber: 'SEQ-DEMO-001' } : { stop: true } }));
        }
        if (e.t === 'uutDone') uuts2.push(e.uut);
      },
    });
    engine2 = h2.engine;
    const ex2 = await h2.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', entryPoint: 'Test UUTs' });
    await ex2.done;
    expect(uuts2).toHaveLength(1);
    expect(uuts2[0].serialNumber).toBe('SEQ-DEMO-001');
    expect(uuts2[0].status).toBe('Passed');
  });

  it('executes Parallel_Model_Demo.seq cleanly across 2 sockets under ParallelModel.seq', async () => {
    const doc = await maybeWriteAndRead('Parallel_Model_Demo.seq', buildParallelDemoDoc());
    expect(doc.modelOption).toEqual({ kind: 'file', path: 'ParallelModel.seq' });

    const uuts: UutResult[] = [];
    const h = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'uutDone') uuts.push(e.uut);
      },
    });

    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', entryPoint: 'Single Pass' });
    const out = await ex.done;
    expect(out.status).toBe('Passed');
    expect(uuts).toHaveLength(2);
    expect(uuts.map((u) => u.socket).sort()).toEqual([0, 1]);
    expect(uuts.every((u) => u.status === 'Passed')).toBe(true);
  });

  it('executes Batch_Model_Demo.seq cleanly across 2 sockets under BatchModel.seq', async () => {
    const doc = await maybeWriteAndRead('Batch_Model_Demo.seq', buildBatchDemoDoc());
    expect(doc.modelOption).toEqual({ kind: 'file', path: 'BatchModel.seq' });

    const uuts: UutResult[] = [];
    const h = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'uutDone') uuts.push(e.uut);
      },
    });

    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', entryPoint: 'Single Pass' });
    const out = await ex.done;
    expect(out.status).toBe('Passed');
    expect(uuts).toHaveLength(2);
    expect(uuts.map((u) => u.socket).sort()).toEqual([0, 1]);
    expect(uuts.every((u) => u.status === 'Passed')).toBe(true);
  });

  it('executes Result_Processing_Demo.seq with Custom_Result_Plugin_Demo.seq hooks', async () => {
    await maybeWriteAndRead('Custom_Result_Plugin_Demo.seq', buildCustomResultPluginDemoDoc());
    const doc = await maybeWriteAndRead('Result_Processing_Demo.seq', buildResultProcessingDemoDoc());
    const pluginPath = join(examplesDir, 'Custom_Result_Plugin_Demo.seq');

    const uuts: UutResult[] = [];
    const h = harness({
      emit: (e: EngineEvent) => {
        if (e.t === 'uutDone') uuts.push(e.uut);
      },
      loadFile: async (p) => (await readSequenceFile(p)).doc,
    });
    h.engine.station.stationGlobals.fields!.push(num('CustomPluginEvents', 0), str('LastPluginHook', ''));
    registerWithEngine(h.engine.plugins);
    h.engine.resultProcessing = {
      name: 'Demo',
      instances: [
        {
          id: 'custom-demo-plugin',
          plugin: 'CustomSeq',
          enabled: true,
          onTheFly: true,
          options: {
            id: 'custom-demo-plugin',
            kind: 'customSeq',
            outputName: 'Custom Demo Plug-In',
            enabled: true,
            options: { sequenceFile: pluginPath, onTheFly: true },
          },
        },
      ],
    };

    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', entryPoint: 'Single Pass' });
    const out = await ex.done;
    expect(out.status).toBe('Passed');
    expect(uuts).toHaveLength(1);
    expect(uuts[0].status).toBe('Passed');
    const eventCount = Number(field(h.engine.station.stationGlobals, 'CustomPluginEvents')?.value ?? 0);
    expect(eventCount).toBeGreaterThanOrEqual(4);
    expect(field(h.engine.station.stationGlobals, 'LastPluginHook')?.value).toBe('End');
  });

  it('extracts custom entry points and executes Custom_Model_Client_Demo.seq via Burn-In Qualification', async () => {
    const modelDoc = await maybeWriteAndRead('Custom_ProcessModel_Demo.seq', buildCustomProcessModelDemoDoc());
    const clientDoc = await maybeWriteAndRead('Custom_Model_Client_Demo.seq', buildCustomModelClientDemoDoc());
    const desc = extractModelDescriptor(modelDoc, modelDoc.path);
    expect(desc.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.label)).toEqual([
      'Burn-In Qualification',
      'Calibration Pass',
      'Single Pass',
    ]);
    expect(desc.configurationEntryPoints.filter((e) => !e.hidden).map((e) => e.label)).toEqual([
      'Configure Burn-In Limits',
    ]);
    expect(desc.callbacks.map((c) => c.name)).toContain('PreBurnIn');
    expect(desc.callbacks.map((c) => c.name)).toContain('PostBurnIn');

    const h = harness({
      loadFile: async (p) => (await readSequenceFile(p)).doc,
    });
    const ex = await h.engine.start({
      t: 'start',
      file: clientDoc,
      sequence: 'MainSequence',
      entryPoint: 'Burn-In Qualification',
      modelPath: join(examplesDir, 'Custom_ProcessModel_Demo.seq'),
    });
    const out = await ex.done;
    expect(out.status).toBe('Passed');
  });
});
