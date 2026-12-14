// The variables tree an expression can see (Expression Browser, Variables pane): Locals, Parameters,
// FileGlobals, StationGlobals, ThisContext, RunState and Step, built from the open document.
import type { SequenceDoc, SequenceFileDoc, StepDoc, StepGroupName } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import type { PropertyObject } from '../../shared/model/property';
import { container } from '../../shared/model/property';
import type { TreeRoot } from '../variables/tree';

/** RunState sub-properties from NI's RunState Subproperties page (shape only; values exist at run time). */
export const RUNSTATE_FIELDS = [
  'Engine', 'Root', 'Main', 'ThisContext', 'Caller', 'CallingStep', 'InitialSelection', 'Report', 'Execution', 'Thread',
  'TestSockets', 'SequenceFile', 'Sequence', 'PreviousStep', 'Step', 'NextStep', 'SequenceError', 'ErrorReported',
  'IsProcessModel', 'Tracing', 'SequenceFailed', 'GotoCleanup', 'StepGroup', 'CallStackDepth', 'PreviousStepIndex',
  'StepIndex', 'NextStepIndex', 'LoopIndex', 'NumStepsExecuted', 'LoopNumPassed', 'LoopNumFailed', 'LoopNumIterations',
  'ProcessModelClient', 'IsEditor',
];

const NUMBERS = new Set(['CallStackDepth', 'PreviousStepIndex', 'StepIndex', 'NextStepIndex', 'LoopIndex', 'NumStepsExecuted', 'LoopNumPassed', 'LoopNumFailed', 'LoopNumIterations']);
const BOOLS = new Set(['ErrorReported', 'IsProcessModel', 'Tracing', 'SequenceFailed', 'GotoCleanup', 'IsEditor']);
const groupKey = (g: StepGroupName) => (g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup') as 'setup' | 'main' | 'cleanup';

/** RunState.Sequence.Main[...] lists the sequence's steps, so a step can be inserted into an expression. */
function sequenceShape(seq: SequenceDoc | undefined): PropertyObject {
  const groups = STEP_GROUPS.map((g): PropertyObject => ({
    name: g, kind: 'Array', flags: 0, elementType: { kind: 'Container', typeName: 'Step' },
    lowerBounds: [0], upperBounds: [(seq?.[groupKey(g)].length ?? 0) - 1],
    elements: (seq?.[groupKey(g)] ?? []).map((s) => ({ ...s.props, name: s.name, typeName: s.type })),
  }));
  return container('Sequence', [...groups, container('Locals'), container('Parameters')], 'Sequence');
}

export function runStateShape(seq?: SequenceDoc): PropertyObject {
  return container('RunState', RUNSTATE_FIELDS.map((n): PropertyObject => {
    if (n === 'Sequence') return sequenceShape(seq);
    if (NUMBERS.has(n)) return { name: n, kind: 'Number', value: 0, flags: 0 };
    if (BOOLS.has(n)) return { name: n, kind: 'Boolean', value: false, flags: 0 };
    if (n === 'StepGroup') return { name: n, kind: 'String', value: 'Main', flags: 0 };
    return { name: n, kind: 'Reference', value: null, flags: 0 };
  }));
}

export interface ExprScope { doc?: SequenceFileDoc; seq?: SequenceDoc; step?: StepDoc; stationGlobals?: PropertyObject; fileName?: string }

export function contextRoots(s: ExprScope): TreeRoot[] {
  const roots: TreeRoot[] = [];
  if (s.seq) {
    roots.push({ key: 'Locals', label: `Locals ('${s.seq.name}')`, prop: s.seq.locals, lookup: 'Locals' });
    roots.push({ key: 'Parameters', label: `Parameters ('${s.seq.name}')`, prop: s.seq.parameters, lookup: 'Parameters' });
  }
  if (s.doc) roots.push({ key: 'FileGlobals', label: `FileGlobals ('${s.fileName ?? 'Sequence File'}')`, prop: s.doc.fileGlobals, lookup: 'FileGlobals' });
  roots.push({ key: 'StationGlobals', label: 'StationGlobals', prop: s.stationGlobals ?? container('StationGlobals'), lookup: 'StationGlobals' });
  roots.push({ key: 'ThisContext', label: 'ThisContext', prop: { name: 'ThisContext', kind: 'Reference', value: null, flags: 0 }, lookup: 'ThisContext' });
  roots.push({ key: 'RunState', label: 'RunState', prop: runStateShape(s.seq), lookup: 'RunState' });
  if (s.step) roots.push({ key: 'Step', label: `Step ('${s.step.name}')`, prop: s.step.props, lookup: 'Step' });
  return roots;
}

/** Context container for expression checking (roots by their lookup names). */
export function contextContainer(s: ExprScope): PropertyObject {
  return container('Context', contextRoots(s).map((r) => ({ ...r.prop, name: r.lookup })));
}

/** True when a lookup addresses a step by name inside RunState.Sequence, so Use Unique IDs applies. */
export function stepNameInLookup(lookup: string): { group: StepGroupName; name: string } | null {
  const m = /^RunState\.Sequence\.(Setup|Main|Cleanup)\[(\d+)\]/.exec(lookup);
  return m ? { group: m[1] as StepGroupName, name: m[2] } : null;
}
