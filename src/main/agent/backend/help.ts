// ts_help answers from STAF Sequencer's own reference (plan A9): the step type catalog plus these topics. Written
// for this product from our own plan and data model; the add-on searched NI's installed API reference instead.
import { stepTypes } from '../../../shared/steps/registry';
import { FLOW_PROPS } from '../../../shared/steps/contracts';
import { cap } from './tree';

export interface HelpEntry { name: string; kind: string; summary: string; remarks?: string }

const TOPICS: HelpEntry[] = [
  { name: 'Step.Precondition', kind: 'Step setting', summary: 'An expression evaluated before the step runs. When it is False the step is skipped (status Skipped). Empty means always run.',
    remarks: 'Set it with ts_set_step settings.precondition, e.g. "RunState.Sequence.Main[\\"Measure Vin\\"].Result.Status == \\"Passed\\"". Refer to another step in the same group by name.' },
  { name: 'Step.RunMode', kind: 'Step setting', summary: 'Normal, Skip, ForcePass or ForceFail. Skip never runs the step; ForcePass and ForceFail run it and override its status.' },
  { name: 'Step.PreExpression / Step.PostExpression', kind: 'Step setting', summary: 'Expressions evaluated before and after the step module. A Statement step keeps its expression in the post-expression.',
    remarks: 'Several assignments are separated by commas: "Locals.Vin = 0, Locals.Iq = 0".' },
  { name: 'Step.StatusExpression', kind: 'Step setting', summary: 'An expression whose string value becomes the step status after it runs. Empty uses the step type default.' },
  { name: 'Step looping (Run Options > Looping)', kind: 'Step setting', summary: 'Repeats one step: fixed iterations, pass/fail count, or custom (loopInitExpression, loopWhileExpression, loopIncExpression, loopStatusExpression).',
    remarks: 'Different from a For step, which repeats a block of steps.' },
  { name: 'Limits and Comp (Numeric Limit Test)', kind: 'Step property', summary: 'Step.Limits.Low, Step.Limits.High and Step.Comp. One-sided comparisons (EQ, NE, GT, GE, LT, LE) use Limits.Low only; two-sided ones (GELE, GELT, GTLE, GTLT, LTGT, LEGE, LEGT, LTGE) use both. LOG only records the value.',
    remarks: 'Units live in Step.Result.Units. The measured value is Step.Result.Numeric, filled from Step.DataSource.' },
  { name: 'Step.DataSource', kind: 'Step property', summary: 'The expression a test step measures, e.g. "Locals.V33". Numeric Limit Test defaults to Step.Result.Numeric, Pass/Fail Test to Step.Result.PassFail, String Value Test to Step.Result.String.' },
  { name: 'Step.Result', kind: 'Step property', summary: 'Status, Error (Occurred, Code, Msg), ReportText and the type values: Numeric and Units, PassFail, String, or Measurement[] for a Multiple Numeric Limit Test.' },
  { name: 'Requirements (Step.TS.Requirements.Links)', kind: 'Step setting', summary: 'The requirement ids a step verifies. Set them with props {"TS.Requirements.Links": "REQ-1, REQ-2"}. The Specifications pane checks that every test cites a row and that its limits are not wider than the spec.' },
  { name: 'Lookup strings', kind: 'Concept', summary: 'Dotted paths into a property tree: Locals.Vin, Step.Limits.Low, Parameters.Channel, FileGlobals.Station, arr[2], arr[1][3], Locals["a b"]. Lookups are case-insensitive.' },
  { name: 'Expressions', kind: 'Concept', summary: 'TestStand expression syntax: arithmetic, comparison (==, !=, <, <=, >, >=), logical (&&, ||, !), assignment (=, +=, -=), string concatenation (+), the ternary ?:, and functions such as Str(), Val(), Round(), Len(). Comma-separated expressions run in order.' },
  { name: 'RunState', kind: 'Expression root', summary: 'The run-time state of the execution: RunState.Sequence, RunState.Step, RunState.LoopIndex, RunState.Root, RunState.Caller, RunState.SequenceFile, RunState.Execution.' },
  { name: 'Locals, Parameters, FileGlobals, StationGlobals', kind: 'Variables', summary: 'Locals belong to one sequence call; Parameters are passed by the caller; FileGlobals are shared by the sequences of one file; StationGlobals are shared by every file on the station and are changed only by the engineer.' },
  { name: 'Flow control', kind: 'Step types', summary: `If, Else If, Else, For, For Each, While, Do While, Select, Case open blocks that an End step closes. If, Else If, While and Do While use ${FLOW_PROPS.condition}. For uses ${FLOW_PROPS.init}, ${FLOW_PROPS.condition} and ${FLOW_PROPS.increment} with ${FLOW_PROPS.useCustomLoop} True, or ${FLOW_PROPS.numLoops} and ${FLOW_PROPS.loopVariable}.`,
    remarks: `For Each uses ${FLOW_PROPS.arrayExpr}, ${FLOW_PROPS.iterationVariable} and ${FLOW_PROPS.offsetVariable}. Select and Case use ${FLOW_PROPS.item}; a default Case sets ${FLOW_PROPS.isDefault}. Goto uses ${FLOW_PROPS.target}. Break and Continue act on the innermost loop.` },
  { name: 'Sequence Call', kind: 'Step type', summary: 'Calls a sequence in this file or another file, on the same thread, a new thread, a new execution or a remote station. Its parameters follow the called sequence\'s Parameters.' },
  { name: 'Process models', kind: 'Concept', summary: 'Sequential, Parallel and Batch. Their execution entry points are Test UUTs (loop over serial numbers) and Single Pass (one UUT, no serial prompt). A file uses the station model, no model, or a specific model file (SequentialModel.seq, ParallelModel.seq, BatchModel.seq bind to ours).' },
  { name: 'Model callbacks', kind: 'Concept', summary: 'Sequences the process model calls and a file can override: MainSequence, PreUUT, PostUUT, PreUUTLoop, PostUUTLoop, PreMainSequence, PostMainSequence, ProcessSetup, ProcessCleanup, ReportOptions, TestReport, and others. ts_override_callback adds the override.' },
  { name: 'Reports', kind: 'Concept', summary: 'Runs through a process model entry point write a report (XML, ATML, HTML, text or PDF) where the report options say; ts_read_report reads the results of a run or a report file.' },
  { name: 'Station options', kind: 'Concept', summary: 'Settings for every file on this station: tracing, breakpoints, the run-time error option, the station process model, search directories. ts_station lists them; ts_set_station_option changes one after the engineer confirms.' },
  { name: 'Breakpoints and Watch', kind: 'Debugging', summary: 'A breakpoint pauses a run before a step, optionally only when a condition is True or after a pass count. While paused, ts_run_eval reads any expression and ts_watch shows a list at every pause.' },
  { name: 'Adapters', kind: 'Concept', summary: 'Code modules: Python, .NET, C/C++ DLL and CVI, ActiveX/COM, LabVIEW, LabFlow, SCPI, executables and sequences. DLL, CVI, ActiveX and .NET Framework modules run on Windows only; a step whose module cannot run here fails with "Module not supported on this platform".' },
  { name: 'Custom data types', kind: 'Types', summary: 'A container type with named fields (ts_add_type). Variables of that type are added with ts_add_variable type: its name.' },
  { name: 'Custom step types', kind: 'Types', summary: 'A step type made from an existing one (ts_add_step_type basedOn). New steps of that type start from its template.' },
  { name: 'Edits and the run lock', kind: 'Concept', summary: 'Every edit from the mouse or the agent is an undoable edit. While a run uses a file, edits to it are refused until the run ends. The agent\'s edits in one turn are one change: Keep or Undo all.' },
];

function index(): HelpEntry[] {
  const steps: HelpEntry[] = stepTypes()
    .filter((t) => !t.unsupported)
    .map((t) => {
      let props = '';
      try {
        props = (t.create().props.fields ?? []).map((f) => f.name).filter((n) => n !== 'Result').join(', ');
      } catch {
        // a type whose template needs more than a name: its description alone
      }
      return { name: `${t.displayName} (${t.type})`, kind: 'Step type', summary: t.description, remarks: props ? `Properties: ${props}.` : undefined };
    });
  return [...TOPICS, ...steps];
}

/** Ranks entries by the query's words: a hit in the name counts three times. */
export function searchHelp(query: string, max = 8, extra: HelpEntry[] = []): { query: string; source: string; results: HelpEntry[] } {
  const terms = String(query || '').toLowerCase().split(/[^a-z0-9_.]+/).filter((t) => t.length > 1);
  if (!terms.length) throw Object.assign(new Error('Give a few words to search for.'), { code: 'bad_request' });
  const scored = [...index(), ...extra]
    .map((e) => {
      const name = e.name.toLowerCase();
      const body = `${e.summary} ${e.remarks ?? ''}`.toLowerCase();
      let score = 0;
      for (const t of terms) {
        if (name.includes(t)) score += 3;
        if (body.includes(t)) score += 1;
      }
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(25, max)));
  return {
    query,
    source: 'STAF Sequencer reference',
    results: scored.map(({ e }) => ({ name: e.name, kind: e.kind, summary: cap(e.summary, 700), ...(e.remarks ? { remarks: cap(e.remarks, 900) } : {}) })),
  };
}
