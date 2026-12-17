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

export function extractEntryPointInfo(seq: SequenceDoc): EntryPointInfo | null {
  if (seq.kind !== 'ExecutionEntryPoint' && seq.kind !== 'ConfigurationEntryPoint') return null;
  const hiddenProp = boolVal(field(seq.props, 'Hidden')) || boolVal(rtsField(seq, 'EntryPointHide'));
  const hiddenExpr = strVal(rtsField(seq, 'EntryPointHiddenExpr'));
  const nameExpr = strVal(rtsField(seq, 'EntryPointNameExpr'));
  const enabledExpr = strVal(rtsField(seq, 'EntryPointEnabledExpr'));
  const ignoreClientFile = boolVal(rtsField(seq, 'EntryPointIgnoreClientFile'));
  const showForAllWindows = boolVal(rtsField(seq, 'EntryPointShowForAllWindows'));
  const description = strVal(rtsField(seq, 'Description')) ?? (seq.comment || undefined);
  const literalLabel = stripQuotes(nameExpr);
  return {
    name: seq.name,
    label: literalLabel || seq.name,
    kind: seq.kind,
    hidden: hiddenProp || /Test Socket Entry Point$/i.test(seq.name),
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

/** Creates an empty override SequenceDoc for a Model or Engine callback with its parameters populated. */
export function buildCallbackOverrideSequence(cb: CallbackInfo, modelSeq?: SequenceDoc): SequenceDoc {
  const params = modelSeq
    ? structuredClone(modelSeq.parameters)
    : container(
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
  return {
    name: cb.name,
    kind: 'Callback',
    comment: cb.description,
    parameters: params,
    locals: container('Locals'),
    setup: [],
    main: [],
    cleanup: [],
    props: container('Sequence', [num('RecordResults', 1), container('RTS', [num('Type', 1)])]),
  };
}
