// Process model metadata extraction, Entry Points, and Model/Engine Callback catalogs.
import type { SequenceDoc, SequenceFileDoc } from './doc';
import { container, field, num, str, type PropertyObject } from './property';

export interface EntryPointInfo {
  name: string;
  label: string;
  kind: 'ExecutionEntryPoint' | 'ConfigurationEntryPoint';
  hidden: boolean;
  enabledExpr?: string;
  hiddenExpr?: string;
  nameExpr?: string;
  ignoreClientFile?: boolean;
  showForAllWindows?: boolean;
  description?: string;
  params: string[];
}

export interface CallbackParamInfo {
  name: string;
  kind: string;
  typeName?: string;
}

export interface CallbackInfo {
  name: string;
  category: 'model' | 'engine';
  description: string;
  params: CallbackParamInfo[];
  hasDefaultSteps: boolean;
}

export interface ModelDescriptor {
  path: string | null;
  displayName: string;
  kind: 'Sequential' | 'Parallel' | 'Batch' | 'Custom' | 'None';
  executionEntryPoints: EntryPointInfo[];
  configurationEntryPoints: EntryPointInfo[];
  callbacks: CallbackInfo[];
  isBuiltin: boolean;
}

const MODEL_CALLBACK_DESCRIPTIONS: Record<string, string> = {
  MainSequence: 'The client sequence file entry point invoked by the process model for each UUT.',
  PreMainSequence: 'Runs immediately before MainSequence for every UUT.',
  PostMainSequence: 'Runs immediately after MainSequence for every UUT (even on failure).',
  PreUUT: 'Prompt or identify the next UUT before testing starts (serial number, ContinueTesting).',
  PostUUT: 'Runs after UUT testing completes (display pass/fail banner, unload fixture).',
  PreUUTLoop: 'Runs once before the UUT loop begins in Test UUTs.',
  PostUUTLoop: 'Runs once after the UUT loop exits in Test UUTs.',
  ProcessSetup: 'Runs once at the start of an execution before any UUTs or batches.',
  ProcessCleanup: 'Runs once in the model Cleanup group at the end of an execution.',
  PreBatch: 'Runs before each batch round (Batch process model) to collect batch/socket serial numbers.',
  PostBatch: 'Runs after each batch round completes (Batch process model).',
  PreBatchLoop: 'Runs once before the batch loop begins (Batch process model).',
  PostBatchLoop: 'Runs once after the batch loop exits (Batch process model).',
  BatchReport: 'Generates the combined batch test report (Batch process model).',
  ModifyBatchReportHeader: 'Customizes or appends fields to the batch report header before writing.',
  ModifyBatchReportEntry: 'Customizes individual socket entries added to the batch report.',
  ModifyBatchReportFooter: 'Customizes or appends fields to the batch report footer.',
  PreBurnIn: 'Runs before Burn-In Qualification begins (custom process model callback).',
  PostBurnIn: 'Runs after Burn-In Qualification completes (custom process model callback).',
  ReportOptions: 'Overrides report plug-in options dynamically for this sequence file.',
  DatabaseOptions: 'Overrides database logging options dynamically for this sequence file.',
  ModelOptions: 'Overrides process model options (e.g. NumTestSockets) at execution start.',
  TestReport: 'Legacy/custom report generation callback invoked by the model.',
  ModifyReportHeader: 'Customizes or appends fields to the report header before writing.',
  ModifyReportEntry: 'Customizes individual step entries added to the report.',
  ModifyReportFooter: 'Customizes or appends fields to the report footer.',
  GetReportFilePath: 'Overrides the output report file path computed by the model.',
  LogToDatabase: 'Customizes database logging behavior for this sequence file.',
  ModelPluginOptions: 'Overrides model plug-in instance options at execution start.',
  ModelPluginConfiguration: 'Selects or modifies the active Result Processing plug-in configuration.',
};

export const ENGINE_CALLBACK_CATALOG: CallbackInfo[] = [
  {
    name: 'SequenceFileLoad',
    category: 'engine',
    description: 'Runs automatically when the sequence file is loaded into memory.',
    params: [],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFileUnload',
    category: 'engine',
    description: 'Runs automatically before the sequence file is unloaded from memory.',
    params: [],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePreStep',
    category: 'engine',
    description: 'Runs before every step in this sequence file executes.',
    params: [{ name: 'Step', kind: 'Reference' }],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePostStep',
    category: 'engine',
    description: 'Runs after every step in this sequence file executes.',
    params: [{ name: 'Step', kind: 'Reference' }],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePostStepFailure',
    category: 'engine',
    description: 'Runs whenever a step in this sequence file finishes with status Failed.',
    params: [{ name: 'Step', kind: 'Reference' }],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePostStepRuntimeError',
    category: 'engine',
    description: 'Runs whenever a step in this sequence file raises a run-time error.',
    params: [{ name: 'Step', kind: 'Reference' }],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePreInteractive',
    category: 'engine',
    description: 'Runs before executing selected steps interactively.',
    params: [],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePostInteractive',
    category: 'engine',
    description: 'Runs after executing selected steps interactively.',
    params: [],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePostResultListEntry',
    category: 'engine',
    description: 'Runs immediately after a step result entry is appended to Locals.ResultList.',
    params: [{ name: 'Result', kind: 'Container' }],
    hasDefaultSteps: false,
  },
  {
    name: 'SequenceFilePostResults',
    category: 'engine',
    description: 'Runs when step results are flushed to result processing.',
    params: [{ name: 'ResultList', kind: 'Array' }],
    hasDefaultSteps: false,
  },
];

function strVal(p: PropertyObject | undefined): string | undefined {
  if (!p || p.value === undefined || p.value === null) return undefined;
  const s = String(p.value).trim();
  return s || undefined;
}

function boolVal(p: PropertyObject | undefined): boolean {
  return Boolean(p?.value);
}

function rtsField(seq: SequenceDoc, name: string): PropertyObject | undefined {
  const rts = field(seq.props, 'RTS');
  return rts ? field(rts, name) : undefined;
}

function stripQuotes(expr: string | undefined): string | undefined {
  if (!expr) return undefined;
  const m = /^"(.*)"$/.exec(expr.trim());
  return m ? m[1] : undefined;
}

function inferModelKind(path: string | null): ModelDescriptor['kind'] {
  if (!path) return 'None';
  const base = path.replace(/^.*[\\/]/, '').toLowerCase();
  if (base === 'sequentialmodel.seq' || base === 'sequential.seq') return 'Sequential';
  if (base === 'parallelmodel.seq' || base === 'parallel.seq') return 'Parallel';
  if (base === 'batchmodel.seq' || base === 'batch.seq') return 'Batch';
  return 'Custom';
}

function isBuiltinPath(path: string | null): boolean {
  if (!path) return false;
  const base = path.replace(/^.*[\\/]/, '').toLowerCase();
  return [
    'sequentialmodel.seq', 'sequential.seq',
    'parallelmodel.seq', 'parallel.seq',
    'batchmodel.seq', 'batch.seq',
  ].includes(base);
}

const NI_MODEL_RES_STRINGS: Record<string, string> = {
  TEST_UUTS: 'Test UUTs',
  SINGLE_PASS: 'Single Pass',
  CONFIGURE_MODEL_OPTIONS: 'Configure Model Options',
  CONFIGURE_RESULT_PROCESSING: 'Configure Result Processing',
};

function decodeNameExpr(expr: string | undefined): string | undefined {
  if (!expr) return undefined;
  const trimmed = expr.trim();
  const literal = stripQuotes(trimmed);
  if (literal !== undefined) return literal;
  const res = /^ResStr\s*\(\s*"MODEL"\s*,\s*"([^"]+)"\s*\)$/i.exec(trimmed);
  if (res) return NI_MODEL_RES_STRINGS[res[1].toUpperCase()] ?? undefined;
  return undefined;
}

export function extractEntryPointInfo(seq: SequenceDoc): EntryPointInfo | null {
  if (seq.kind !== 'ExecutionEntryPoint' && seq.kind !== 'ConfigurationEntryPoint') return null;
  const rts = field(seq.props, 'RTS');
  const nameExpr = strVal(rtsField(seq, 'EPNameExpr')) ?? strVal(rtsField(seq, 'EntryPointNameExpr'));
  const enabledExpr = strVal(rtsField(seq, 'EPEnabledExpr')) ?? strVal(rtsField(seq, 'EntryPointEnabledExpr'));
  const hiddenExpr = strVal(rtsField(seq, 'EntryPointHiddenExpr'));
  const ignoreClientFile = boolVal(rtsField(seq, 'EPIgnoreClient')) || boolVal(rtsField(seq, 'EntryPointIgnoreClientFile'));
  const showForAllWindows = boolVal(rtsField(seq, 'ShowEPAlways')) || boolVal(rtsField(seq, 'EntryPointShowForAllWindows'));
  const description = strVal(rtsField(seq, 'Description')) ?? strVal(rtsField(seq, 'EPMenuHint')) ?? (seq.comment || undefined);
  const literalLabel = decodeNameExpr(nameExpr);

  // NI TestStand marks internal helper entry points (e.g. "Test UUTs -- Test Socket Entry Point")
  // with ShowEPForFileWin=false, ShowEPForExeWin!=true, ShowEPAlways!=true, or EPNameExpr="Internal Use Only".
  const showFileWinProp = rts ? field(rts, 'ShowEPForFileWin') : undefined;
  const showExeWin = boolVal(rtsField(seq, 'ShowEPForExeWin'));
  const niHidden = showFileWinProp !== undefined && !boolVal(showFileWinProp) && !showExeWin && !showForAllWindows;
  const hiddenProp = boolVal(field(seq.props, 'Hidden')) || boolVal(rtsField(seq, 'EntryPointHide'));

  return {
    name: seq.name,
    label: literalLabel || seq.name,
    kind: seq.kind,
    hidden: hiddenProp || niHidden || literalLabel === 'Internal Use Only' || /Test Socket Entry Point$/i.test(seq.name),
    ...(enabledExpr ? { enabledExpr } : {}),
    ...(hiddenExpr ? { hiddenExpr } : {}),
    ...(nameExpr ? { nameExpr } : {}),
    ...(ignoreClientFile ? { ignoreClientFile } : {}),
    ...(showForAllWindows ? { showForAllWindows } : {}),
    ...(description ? { description } : {}),
    params: (seq.parameters.fields ?? []).map((f) => f.name),
  };
}

/** Extracts entry points and callbacks from any loaded Process Model sequence file. */
export function extractModelDescriptor(doc: SequenceFileDoc | null, path: string | null): ModelDescriptor {
  if (!doc || !path) {
    return {
      path: null,
      displayName: 'No Model',
      kind: 'None',
      executionEntryPoints: [],
      configurationEntryPoints: [],
      callbacks: [],
      isBuiltin: false,
    };
  }
  const kind = inferModelKind(path);
  const base = path.replace(/^.*[\\/]/, '').replace(/\.seq$/i, '');
  const displayName = kind === 'Custom' ? base : `${kind} Model`;
  const executionEntryPoints: EntryPointInfo[] = [];
  const configurationEntryPoints: EntryPointInfo[] = [];
  const callbacks: CallbackInfo[] = [];

  for (const seq of doc.sequences) {
    if (seq.kind === 'ExecutionEntryPoint') {
      const info = extractEntryPointInfo(seq);
      if (info) executionEntryPoints.push(info);
    } else if (seq.kind === 'ConfigurationEntryPoint') {
      const info = extractEntryPointInfo(seq);
      if (info) configurationEntryPoints.push(info);
    } else if (seq.kind === 'Callback') {
      callbacks.push({
        name: seq.name,
        category: 'model',
        description: seq.comment || MODEL_CALLBACK_DESCRIPTIONS[seq.name] || `Process model callback "${seq.name}".`,
        params: (seq.parameters.fields ?? []).map((f) => ({
          name: f.name,
          kind: f.kind,
          ...(f.typeName ? { typeName: f.typeName } : {}),
        })),
        hasDefaultSteps: seq.setup.length + seq.main.length + seq.cleanup.length > 0,
      });
    }
  }

  return {
    path,
    displayName,
    kind,
    executionEntryPoints,
    configurationEntryPoints,
    callbacks,
    isBuiltin: isBuiltinPath(path),
  };
}

/** Creates an override SequenceDoc for a Model or Engine callback with standard parameters populated. */
export function buildCallbackOverrideSequence(cb: CallbackInfo, modelSeq?: SequenceDoc): SequenceDoc {
  const makeDefaultParams = (): PropertyObject => {
    if (cb.name === 'PreUUT') {
      return container('Parameters', [
        container('UUT', [
          str('SerialNumber'),
          str('BatchSerialNumber'),
          str('PartNumber'),
          num('TestSocketIndex', -1),
          num('UUTLoopIndex', 0),
        ], 'UUT'),
        { name: 'ContinueTesting', kind: 'Boolean', flags: 0, value: true },
      ]);
    }
    if (cb.name === 'ModelOptions') {
      return container('Parameters', [
        container('ModelOptions', [
          num('NumTestSockets', 2),
          { name: 'ParallelModel_ShowUUTDlg', kind: 'Boolean', flags: 0, value: true },
        ], 'ModelOptions'),
      ]);
    }
    return container(
      'Parameters',
      cb.params.map((p): PropertyObject => {
        if (p.kind === 'Boolean') return { name: p.name, kind: 'Boolean', flags: 0, value: true };
        if (p.kind === 'Number') return num(p.name, 0);
        if (p.kind === 'Reference') return { name: p.name, kind: 'Reference', flags: 0, value: null };
        if (p.kind === 'Array') return { name: p.name, kind: 'Array', flags: 0, elementType: { kind: 'Container' }, lowerBounds: [0], upperBounds: [-1], elements: [] };
        if (p.kind === 'Container') return container(p.name, [], p.typeName);
        return str(p.name, '');
      }),
    );
  };

  const params = modelSeq ? structuredClone(modelSeq.parameters) : makeDefaultParams();
  const rtsType = cb.category === 'engine' ? 7 : 1;

  // Provide a safe starter Statement when overriding PreUUT so loops do not accidentally halt or hang.
  const mainSteps: SequenceDoc['main'] = cb.name === 'PreUUT' && !modelSeq
    ? [{
        id: `ID#:preuut_starter_${Date.now().toString(36)}`,
        name: 'Continue Testing (Customize Serial Acquisition)',
        type: 'Statement',
        adapter: 'None',
        comment: 'Set Parameters.UUT.SerialNumber and set Parameters.ContinueTesting = False when no more UUTs remain.',
        props: container('Step', [
          container('Result', [
            container('Error', [num('Code', 0), str('Msg'), { name: 'Occurred', kind: 'Boolean', flags: 0, value: false }]),
            str('Status'),
            str('ReportText'),
            container('Common', [], 'CommonResults'),
          ]),
        ]),
        settings: {
          precondition: '',
          runMode: 'Normal',
          recordResult: false,
          ignoreRunTimeErrors: false,
          preExpression: '',
          postExpression: 'Parameters.ContinueTesting = True',
          statusExpression: '',
          looping: { type: 'None' },
          onPass: { kind: 'next' },
          onFail: { kind: 'next' },
          stepFailureCausesSequenceFailure: true,
          requirements: [],
          additionalResults: [],
        },
      }]
    : [];

  return {
    name: cb.name,
    kind: 'Callback',
    comment: cb.description,
    parameters: params,
    locals: container('Locals'),
    setup: [],
    main: mainSteps,
    cleanup: [],
    props: container('Sequence', [num('RecordResults', 1), container('RTS', [num('Type', rtsType)])]),
  };
}
