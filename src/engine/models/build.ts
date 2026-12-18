// Helpers that author process model files as SequenceFileDoc data (Task 27). The models are ordinary
// sequence files: Sequence Call steps to model callbacks (a client file overrides them), flow control for
// the UUT and batch loops, and Action steps on the engine's model adapter for the operations TestStand
// implements in its support DLL (UUT dialogs, socket executions, plug-in dispatch, batch sync points).
import { bool, container, field, num, str, type PropertyObject } from '../../shared/model/property';
import { newSequence, newSequenceFile } from '../../shared/model/factory';
import type { ModuleParam, SequenceDoc, SequenceFileDoc, SequenceKind, StepDoc } from '../../shared/model/doc';
import { makeStep } from '../../shared/steps/builtins/core';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/flow';
import { FLOW_PROPS } from '../../shared/steps/contracts';

/** Engine-internal adapter id for model operations. */
export const MODEL_ADAPTER = 'TSModel';

export const uutContainer = (name = 'UUT') => container(name, [
  str('SerialNumber'), str('BatchSerialNumber'), str('PartNumber'), num('TestSocketIndex', -1), num('UUTLoopIndex', 0),
], 'UUT');
export const modelOptionsContainer = (sockets: number) => container('ModelOptions', [num('NumTestSockets', sockets), bool('ParallelModel_ShowUUTDlg', true)], 'ModelOptions');

/** A Sequence Call step to a sequence in the same file; args are (param, expression) pairs. */
export function call(seq: string, args: [string, string][] = [], record = false): StepDoc {
  const params: ModuleParam[] = args.map(([name, valueExpr]) => ({ name, valueExpr, direction: 'inout' }));
  // The client's MainSequence may end in a run-time error; the model records it as the UUT's Error verdict and
  // goes on (PostMainSequence, UUT Done, the report) instead of leaving the UUT without a verdict.
  const ignoreRunTimeErrors = seq === 'MainSequence';
  const s = makeStep('SequenceCall', seq, [], { recordResult: record, ignoreRunTimeErrors }, {
    adapter: 'Sequence',
    module: { adapter: 'Sequence', path: '', entry: seq, params, seqCall: { useCurrentFile: true, executionMode: 'sameThread' } },
  });
  return s;
}

/** A model operation step (Action on the engine's model adapter). */
export function op(name: string, entry: string, extra?: Record<string, unknown>): StepDoc {
  return makeStep('Action', name, [], { recordResult: false }, {
    adapter: MODEL_ADAPTER,
    module: { adapter: MODEL_ADAPTER, entry, params: [], ...(extra ? { extra } : {}) },
  });
}

/** A flow control step with its FLOW_PROPS set. */
export function flow(type: string, name: string, props: Record<string, string | number | boolean> = {}): StepDoc {
  const s = getStepType(type)!.create(name);
  for (const [k, v] of Object.entries(props)) {
    const p = field(s.props, k);
    if (p) p.value = v;
  }
  return s;
}

export const whileLoop = (name: string, cond: string) => flow('While', name, { [FLOW_PROPS.condition]: cond });
export const ifStep = (name: string, cond: string) => flow('If', name, { [FLOW_PROPS.condition]: cond });
export const end = (name = 'End') => flow('End', name);
export const breakStep = (name = 'Break') => flow('Break', name);

export function seq(name: string, kind: SequenceKind, opts: { params?: PropertyObject[]; locals?: PropertyObject[]; main?: StepDoc[]; cleanup?: StepDoc[]; setup?: StepDoc[]; hidden?: boolean; comment?: string; epNameExpr?: string; ignoreClient?: boolean; showAlways?: boolean } = {}): SequenceDoc {
  const s = newSequence(name, { kind });
  if (opts.params) s.parameters.fields = opts.params;
  if (opts.locals) s.locals.fields = opts.locals;
  s.setup = opts.setup ?? [];
  s.main = opts.main ?? [];
  s.cleanup = opts.cleanup ?? [];
  if (opts.hidden) s.props.fields!.push(bool('Hidden', true));
  if (kind === 'ExecutionEntryPoint' || kind === 'ConfigurationEntryPoint') {
    const isCfg = kind === 'ConfigurationEntryPoint';
    const rtsFields: PropertyObject[] = [
      num('Type', isCfg ? 5 : 3),
      str('EPNameExpr', opts.epNameExpr ?? (opts.hidden ? '"Internal Use Only"' : `"${name}"`)),
      str('EPEnabledExpr', 'True'),
      bool('EPIgnoreClient', opts.ignoreClient ?? isCfg),
      bool('ShowEPForFileWin', !opts.hidden && !isCfg),
      bool('ShowEPForExeWin', false),
      bool('ShowEPAlways', opts.showAlways ?? (!opts.hidden && isCfg)),
      bool('CopyStepsOnOverriding', true),
    ];
    const existing = s.props.fields!.find((f) => f.name === 'RTS');
    if (existing) existing.fields = rtsFields;
    else s.props.fields!.push(container('RTS', rtsFields));
  }
  if (opts.comment) s.comment = opts.comment;
  return s;
}

/** An empty model callback the client file may override. */
export const callback = (name: string, params: PropertyObject[] = [], main: StepDoc[] = []) => seq(name, 'Callback', { params, main });

export function modelFile(path: string, sequences: SequenceDoc[], comment: string): SequenceFileDoc {
  const f = newSequenceFile({ path, sequences, modelOption: { kind: 'none' } });
  f.props.fields!.push(str('Comment', comment), bool('IsProcessModel', true));
  return f;
}

/** The plug-in utility sequences TestStand keeps in ModelSupport.seq (Plug-in_Utility_Sequences.txt). */
export function supportSequences(): SequenceDoc[] {
  const plug = (entry: string, params: PropertyObject[] = []) =>
    seq(`Model Plugins – ${entry}`, 'Normal', { params, main: [op(`Model Plugins – ${entry}`, `Plugins.${entry.replace(/ /g, '')}`)] });
  return [
    seq('Initialize Execution Entry Point', 'Normal', {
      params: [modelOptionsContainer(1)],
      main: [
        op('Read Model Options', 'ReadModelOptions'),
        call('ModelOptions', [['ModelOptions', 'Parameters.ModelOptions']]),
        op('Apply Model Options', 'ApplyModelOptions'),
        op('Load Model Plugins', 'LoadPlugins'),
        call('ModelPluginConfiguration'),
        call('ModelPluginOptions'),
      ],
    }),
    plug('Begin'),
    plug('Pre UUT', [uutContainer(), bool('ContinueTesting', true)]),
    plug('UUT Start', [uutContainer()]),
    plug('OnTheFly Step Results', [container('ResultList')]),
    plug('UUT Done', [uutContainer()]),
    plug('Post UUT', [uutContainer()]),
    plug('Pre Batch', [bool('ContinueTesting', true)]),
    plug('Batch Start'),
    plug('Batch Done'),
    plug('Post Batch'),
    plug('End'),
    seq('ProcessModelPostResults', 'Normal', {
      comment: 'Called periodically by the engine when on-the-fly result processing is active.',
      params: [container('ResultList')],
      main: [op('On-The-Fly Results Placeholder', 'Noop')],
    }),
  ];
}

/** Model callbacks common to all three models (Model_Callbacks_in_the_Sequential_Process_Model.txt). */
export function commonCallbacks(preUUT: StepDoc[], postUUT: StepDoc[]): SequenceDoc[] {
  const uutParams = () => [uutContainer(), bool('ContinueTesting', true)];
  return [
    callback('MainSequence'),
    callback('PreMainSequence'),
    callback('PostMainSequence'),
    callback('PreUUT', uutParams(), preUUT),
    callback('PostUUT', [uutContainer()], postUUT),
    callback('PreUUTLoop'),
    callback('PostUUTLoop'),
    callback('ProcessSetup'),
    callback('ProcessCleanup'),
    callback('ReportOptions'),
    callback('DatabaseOptions'),
    callback('ModelOptions', [modelOptionsContainer(1)]),
    callback('TestReport'),
    callback('ModifyReportHeader'),
    callback('ModifyReportEntry'),
    callback('ModifyReportFooter'),
    callback('GetReportFilePath'),
    callback('LogToDatabase'),
    callback('ModelPluginOptions'),
    callback('ModelPluginConfiguration'),
  ];
}

export function configEntryPoints(): SequenceDoc[] {
  return [
    seq('Configure Result Processing', 'ConfigurationEntryPoint', { main: [op('Result Processing', 'Config.ResultProcessing')] }),
    seq('Configure Model Options', 'ConfigurationEntryPoint', { main: [op('Model Options', 'Config.ModelOptions')] }),
  ];
}

/** The UUT body of Test UUTs (and the socket entry points): the documented order, inside the UUT loop. */
export function uutLoopBody(): StepDoc[] {
  return [
    call('PreUUT', [['UUT', 'Locals.UUT'], ['ContinueTesting', 'Locals.ContinueTesting']]),
    call('Model Plugins – Pre UUT', [['UUT', 'Locals.UUT'], ['ContinueTesting', 'Locals.ContinueTesting']]),
    ifStep('No More UUTs', '!Locals.ContinueTesting'),
    breakStep('Leave UUT Loop'),
    end(),
    call('Model Plugins – UUT Start', [['UUT', 'Locals.UUT']]),
    call('PreMainSequence'),
    call('MainSequence', [], true),
    call('PostMainSequence'),
    call('Model Plugins – UUT Done', [['UUT', 'Locals.UUT']]),
    call('Model Plugins – Post UUT', [['UUT', 'Locals.UUT']]),
    call('PostUUT', [['UUT', 'Locals.UUT']]),
  ];
}

/** Single Pass body: the same order without the UUT loop or the serial number prompt. */
export function singlePassBody(): StepDoc[] {
  return [
    call('Model Plugins – Pre UUT', [['UUT', 'Locals.UUT'], ['ContinueTesting', 'Locals.ContinueTesting']]),
    call('Model Plugins – UUT Start', [['UUT', 'Locals.UUT']]),
    call('PreMainSequence'),
    call('MainSequence', [], true),
    call('PostMainSequence'),
    call('Model Plugins – UUT Done', [['UUT', 'Locals.UUT']]),
    call('Model Plugins – Post UUT', [['UUT', 'Locals.UUT']]),
  ];
}

export const entryLocals = (sockets: number) => [uutContainer(), bool('ContinueTesting', true), modelOptionsContainer(sockets)];
export const initCall = () => call('Initialize Execution Entry Point', [['ModelOptions', 'Locals.ModelOptions']]);
