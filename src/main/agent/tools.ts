// Ported from TestFlow ni-addon/host/src/teststand-tools.js (feat/teststand-panel). Every tool name, description and
// input schema is the add-on's (plan A9; tools.schema.test.ts compares them). The one swap: the add-on's
// live.request (a pipe into NI's Sequence Editor) is backend.request, the SequencerBackend (backend-sequencer.ts)
// in Test Sequencer, so the same operation names and arguments reach our documents and engine.
/**
 * The agent's `teststand` MCP server (in process). Reads see anything in the open file and on the station; edits go
 * into the open file inside one CHANGE per turn, which the engineer keeps or undoes as one from the pane's card.
 * Nothing here saves the file, runs it, or changes station settings without the engineer's yes (the harness asks).
 */
import { z as zod } from 'zod';
import { SERVER_NAME } from './tool-names';

export { CONFIRM_TOOLS, EDIT_TOOLS, FILE_TOOLS, READ_TOOLS, RUN_TOOLS, SERVER_NAME, TOOL_NAMES, type ToolName } from './tool-names';

export const NOT_ATTACHED = 'No sequence file is open in Test Sequencer. Ask the engineer to open their sequence file (File > Open) or create one.';

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

/** What the tools call: the backend's operation dispatch, the gateway's contract. Errors carry a code. */
export interface BackendLike {
  request(op: string, args: Record<string, unknown>): Promise<any>;
}

/** The part of the Claude Agent SDK module the server uses (the real module, or a fake in tests). */
export interface ToolSdk {
  tool(name: string, description: string, schema: Record<string, unknown>, handler: (args: any, extra?: unknown) => Promise<ToolResult>,
    extras?: { annotations?: Record<string, boolean> }): unknown;
  createSdkMcpServer(o: { name: string; version?: string; instructions?: string; tools: any[]; alwaysLoad?: boolean }): any;
}

const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });
const json = (o: unknown): ToolResult => text(JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));

/** A backend error as the model should read it: the backend's own sentence, never a stack. */
function failure(e: unknown): ToolResult {
  const err = e as { code?: string; message?: string } | null;
  if (err && err.code === 'no_gateway') return text(NOT_ATTACHED);
  return { ...text(`Test Sequencer refused: ${(err && err.message) || 'unknown error'}${err && err.code ? ` (${err.code})` : ''}`), isError: true };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** An input as the audit log keeps it: long strings cut, so the log stays readable. */
export function auditInput(a: unknown): Record<string, unknown> {
  try {
    return JSON.parse(JSON.stringify(a || {}, (_k, v) => (typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : v)));
  } catch {
    return {};
  }
}

export interface ServerOptions {
  sdk: ToolSdk;
  /** zod, as the harness passes it (kept for parity with the add-on); defaults to our own import. */
  z?: typeof zod;
  backend: BackendLike;
  /** Opens (once per turn) the change the edits go into and returns its id; null = read-only mode. */
  changes?: { ensure(): Promise<string> } | null;
  onEdit?: (e: { op: string; result: unknown }) => void;
  /** The watch list ts_run_status evaluates while a run is paused, kept by the harness across turns. */
  watches?: Set<string>;
  audit?: (entry: { kind: string } & Record<string, unknown>) => void;
  track?: (event: string, props?: Record<string, unknown>) => void;
  /** Poll interval for ts_run_status and ts_analyze (tests shorten it). */
  pollMs?: number;
}

/** The input schemas, built once per zod instance; exported so the schema test can compare them with the add-on's. */
export function toolSchemas(z: typeof zod) {
  const where = {
    sequence: z.string().optional().describe('Sequence name; default: the sequence on screen.'),
    group: z.enum(['Setup', 'Main', 'Cleanup']).optional().describe('Step group; default Main.'),
  };
  const stepRef = z.union([z.string(), z.number().int()]).describe('The step: its exact name, or its index in the group.');
  const settings = z
    .object({
      name: z.string(),
      precondition: z.string(),
      preExpression: z.string(),
      postExpression: z.string(),
      statusExpression: z.string(),
      runMode: z.string(),
      loopInitExpression: z.string(),
      loopIncExpression: z.string(),
      loopWhileExpression: z.string(),
      loopStatusExpression: z.string(),
      comment: z.string(),
    })
    .partial()
    .optional()
    .describe('Step settings that are not lookup strings. Expressions are TestStand expressions, e.g. "Locals.Vin > 11".');
  const props = z
    .record(z.string(), z.union([z.number(), z.string(), z.boolean()]))
    .optional()
    .describe('Properties by TestStand lookup string on the step, e.g. {"Limits.Low": 4.9, "Limits.High": 5.1, "Comp": "GELE", "Result.Units": "V", "TS.LoopType"…}. Read the step with ts_get first to see its property names.');
  return {
    ts_context: {},
    ts_read_file: {},
    ts_get: {
      target: z.enum(['step', 'sequence', 'locals', 'parameters', 'fileglobals', 'stationglobals', 'file']).default('step'),
      ...where,
      step: stepRef.optional(),
      lookup: z.string().optional().describe('e.g. "Limits", "Result", "TS"; empty = the whole object.'),
      depth: z.number().int().min(0).max(4).optional(),
    },
    ts_station: {},
    ts_list_testflow_inserts: {},
    ts_add_step: {
      type: z.string(),
      name: z.string().optional(),
      ...where,
      after: stepRef.optional(),
      index: z.number().int().optional(),
      calls: z.string().optional().describe('SequenceCall only: the sequence in this file to call.'),
      adapter: z.string().optional().describe('Code module adapter for Action/test steps (e.g. "LabVIEW", "DotNet", "Python"); default: no module.'),
      settings,
      props,
    },
    ts_set_step: { ...where, step: stepRef, settings, props },
    ts_set_property: {
      target: z.enum(['step', 'locals', 'parameters', 'fileglobals', 'sequence']),
      ...where,
      step: stepRef.optional(),
      lookup: z.string(),
      value: z.union([z.number(), z.string(), z.boolean()]),
    },
    ts_add_variable: {
      scope: z.enum(['Locals', 'Parameters', 'FileGlobals']),
      sequence: where.sequence,
      name: z.string(),
      type: z.string().describe('Number, String, Boolean, or the name of a data type in the file (ts_add_type) or on the station.'),
      value: z.union([z.number(), z.string(), z.boolean()]).optional().describe('Number, String and Boolean only.'),
    },
    ts_delete_step: { ...where, step: stepRef },
    ts_move_step: { ...where, step: stepRef, toGroup: z.enum(['Setup', 'Main', 'Cleanup']).optional(), after: stepRef.optional(), toIndex: z.number().int().optional() },
    ts_add_sequence: { name: z.string(), comment: z.string().optional() },
    ts_get_module: { ...where, step: stepRef },
    ts_set_module: {
      ...where,
      step: stepRef,
      python: z
        .object({
          modulePath: z.string().optional(),
          function: z.string().optional(),
          className: z.string().optional(),
          parameters: z.array(z.object({ name: z.string(), value: z.string().optional(), category: z.string().optional() })).optional(),
        })
        .optional(),
      dotnet: z.object({ assembly: z.string(), className: z.string(), method: z.string(), parameters: z.record(z.string(), z.string()).optional() }).optional(),
      labview: z.object({ viPath: z.string() }).optional(),
    },
    ts_add_type: { name: z.string(), fields: z.array(z.object({ name: z.string(), type: z.enum(['Number', 'String', 'Boolean']) })).optional() },
    ts_list_callbacks: {},
    ts_override_callback: { name: z.string(), copyDefaultSteps: z.boolean().optional() },
    ts_add_step_type: { name: z.string(), basedOn: z.string(), description: z.string().optional() },
    ts_set_station_option: { option: z.string(), value: z.union([z.boolean(), z.number(), z.string()]) },
    ts_breakpoint: { ...where, step: stepRef, on: z.boolean().optional(), condition: z.string().optional(), passCount: z.number().int().optional() },
    ts_list_breakpoints: {},
    ts_run_eval: { executionId: z.number().int().optional(), expressions: z.array(z.string()) },
    ts_delete_sequence: { sequence: z.string() },
    ts_save: {},
    ts_run: {
      entryPoint: z.enum(['Single Pass', 'Test UUTs']).optional(),
      sequence: z.string().optional(),
      breakAtFirstStep: z.boolean().optional(),
    },
    ts_run_status: { executionId: z.number().int().optional(), waitSeconds: z.number().min(0).max(120).optional() },
    ts_run_results: { executionId: z.number().int().optional() },
    ts_run_control: { executionId: z.number().int().optional(), action: z.enum(['break', 'resume', 'terminate', 'abort']) },
    ts_files: {},
    ts_workspace: { path: z.string().optional() },
    ts_open_file: { path: z.string().describe('A file name the editor has open (e.g. "PSU_EOL.seq"), or a full path to a .seq file.') },
    ts_new_file: { path: z.string().describe('Full path of the new .seq file, in a folder that exists.'), comment: z.string().optional() },
    ts_model: {},
    ts_set_model: { option: z.enum(['station', 'none', 'specific']), path: z.string().optional() },
    ts_list_runs: {},
    ts_read_report: { executionId: z.number().int().optional(), path: z.string().optional() },
    ts_analyze: {},
    ts_help: { query: z.string().describe('A few words or a name, e.g. "Step Precondition", "RunState.Root", "report location".'), max: z.number().int().min(1).max(25).optional() },
    ts_watch: { add: z.array(z.string()).optional(), remove: z.array(z.string()).optional(), clear: z.boolean().optional() },
  };
}

/** The add-on's descriptions, word for word except where a sentence named NI's editor or NI's tools. */
export const DESCRIPTIONS: Record<string, string> = {
  ts_context: 'Reads, live from the NI TestStand Sequence Editor, what is open now: the attached .seq file (path, name, saved, modified, read-only, executing), the sequence on screen and its steps (name, type, limits as TestStand applies them, post-expression, called sequence, comment), the selected step, and whether TestStand is executing. Call it first when the user says "this sequence", "this step" or "my file".',
  ts_read_file: 'Reads the whole attached .seq file: every sequence with its parameters, locals and steps, the FileGlobals, the custom data types the file carries, the process model option and whether the file has unsaved changes.',
  ts_get: 'Reads any property tree by TestStand lookup string: a step (with its precondition, expressions, run mode and loop settings), a sequence, its Locals or Parameters, FileGlobals, StationGlobals or the file. depth 0-4 (default 1) controls how far sub-properties are listed. Use it to see a step\'s exact property names before setting them.',
  ts_station: 'Reads the station: TestStand version, station options (process model, report and database settings, search directories, user login, and so on), the adapters installed and the step types available.',
  ts_list_testflow_inserts: 'Lists the sequences TestFlow inserted into the attached file (bench-proven or draft TestFlow tests), with the steps that call them.',
  ts_add_step: 'Adds a native TestStand step to the open file (unsaved; the user keeps or undoes the turn\'s changes as one). Types: NumericLimitTest, PassFailTest, StringValueTest, MultipleNumericLimitTest, Action, Statement, Label, MessagePopup, Wait, CallExecutable, PropertyLoader, SequenceCall (with calls: a sequence in this file), Goto, and flow control (If, ElseIf, Else, For, ForEach, While, DoWhile, Break, Continue, Select, Case, End: add the matching End yourself). Place it with after (a step) or index; default: end of the group.',
  ts_set_step: 'Changes an existing step in the open file: its settings (name, precondition, expressions, run mode, loop expressions, comment) and/or any properties by lookup string (limits, comparison, units, …). Unsaved; undoable with the turn\'s change.',
  ts_set_property: 'Sets one property by lookup string on a step, a sequence\'s Locals or Parameters, or the FileGlobals (e.g. target "locals", lookup "Vin", value 12). StationGlobals and station options are not changed by the agent.',
  ts_add_variable: 'Adds a Number, String or Boolean variable to a sequence\'s Locals or Parameters, or to the FileGlobals, with an optional value.',
  ts_delete_step: 'Deletes a step from the open file (undoable with the turn\'s change).',
  ts_move_step: 'Moves a step within its sequence, to another position or group.',
  ts_add_sequence: 'Adds a new, empty sequence to the open file. Then add its steps with ts_add_step (sequence: its name), and call it from another sequence with a SequenceCall step.',
  ts_get_module: "Reads a step's code module: Python (module path, function, parameters with their value expressions), .NET (assembly, class, method, parameters), LabVIEW (VI path) or Sequence Call (sequence, parameters).",
  ts_set_module: "Points a step's code module at code (the step must use that adapter: add it with ts_add_step adapter 'Python', 'DotNet' or 'LabVIEW'). python: {modulePath, function, className?, parameters: [{name, value, category?}] by name, e.g. {name: 'Return Value', value: 'Locals.Iq'} for where the function's result goes, or an argument's name and the expression passed}; dotnet: {assembly (path), className, method, parameters: {name: expression}}; labview: {viPath}. Undoable with the turn's change.",
  ts_add_type: 'Adds a custom data type (a container of Number, String and Boolean fields) to the open file; then ts_add_variable can use its name as the type. Undoable with the turn\'s change.',
  ts_list_callbacks: "Lists the process model's callbacks this file can override (PreUUT, PostUUT, ProcessSetup, ...) and the ones it already overrides.",
  ts_override_callback: "Overrides a process-model callback in the open file: adds the callback sequence (empty, or with the model's default steps when copyDefaultSteps). Add its steps with ts_add_step (sequence: the callback's name). Undoable with the turn's change.",
  ts_add_step_type: "Adds a custom step type to the open file, made from an existing one (basedOn: NumericLimitTest, PassFailTest, Action, ...). Steps of that type can then be added with ts_add_step type: its name. Undoable with the turn's change.",
  ts_set_station_option: 'Changes one station option (the names ts_station lists, e.g. TracingEnabled, BreakpointsEnabled, RTEOption). It affects every sequence on this PC, so the engineer confirms first. Not for users or privileges.',
  ts_breakpoint: "Sets or clears a breakpoint on a step (the editor's own breakpoint: a run pauses there). on false clears it; condition is a TestStand expression (break only when true).",
  ts_list_breakpoints: 'Lists the breakpoints set in the open file.',
  ts_run_eval: 'While a run is paused (a breakpoint, or break), evaluates TestStand expressions in its current step\'s frame: Locals.x, Parameters.y, Step.Result.Numeric, RunState.Sequence.Name...',
  ts_delete_sequence: 'Deletes a whole sequence from the open file (undoable with the turn\'s change). Delete the steps that call it too.',
  ts_save: 'Saves the open file to its path, after the engineer confirms. Only when the engineer asks to save; the turn\'s change must be kept or undone first (the card), so ask them to choose on the card before saving.',
  ts_run: "Runs the attached file in TestStand, after the engineer confirms in the pane (instruments may move). entryPoint 'Single Pass' or 'Test UUTs' runs through the station's process model (reports, callbacks); without it, a sequence runs directly (default MainSequence). breakAtFirstStep pauses before the first step. Returns the executionId; then follow it with ts_run_status and read ts_run_results.",
  ts_run_status: "The state of a run (one started here, or the engineer's own: ts_list_runs; default the newest): Running, Paused, Stopped, where it is (sequence, step) with that frame's Locals while paused, its result status and error, and the watch list's values while paused (ts_watch). waitSeconds (up to 120) waits until it stops or pauses.",
  ts_run_results: 'Every step result of a run (started here or by the engineer; default the newest), flattened through Sequence Calls: step, status (Passed, Failed, Error, Skipped, Done), measured value, limits as applied, error message, and the report file when the process model wrote one. Use it to explain a failure.',
  ts_run_control: 'Breaks (pauses), resumes, terminates or aborts a run (started here or by the engineer). Resume asks the engineer first.',
  ts_files: 'Lists every sequence file open in the Sequence Editor (path, unsaved changes, which one you work on) and the open workspace. Use ts_open_file to work on another one.',
  ts_workspace: "Reads the workspace: its projects, folders and files. Without path, the workspace open in the editor; with path, a .tsw file on disk (read only, it doesn't change the editor's workspace).",
  ts_open_file: 'Makes another sequence file the one you read and edit: a file open in the editor (by name or path), or a .seq on disk, which the editor opens. Keep or undo the open change first. Every other tool then works on that file.',
  ts_new_file: 'Creates a new, empty sequence file (MainSequence with Setup, Main and Cleanup) at path, saved there, opened in the editor and made the file you work on. The engineer confirms first. Then add steps with ts_add_step.',
  ts_model: "The open file's process model: station model, none, or a specific model file; the model file it resolves to; the station's model; and the model's entry points (Test UUTs, Single Pass...).",
  ts_set_model: "Sets the open file's process model: option station (use the station's model), none (no model), or specific with path (e.g. SequentialModel.seq, BatchModel.seq, ParallelModel.seq). Undoable with the turn's change.",
  ts_list_runs: "Lists every execution the Sequence Editor shows, the engineer's own runs included: id, name, state, result status and its report file. Pass an id to ts_run_results, ts_run_status or ts_read_report.",
  ts_read_report: "Reads a TestStand report: the report of an execution (executionId; default the newest) or a report file by path (XML, ATML or HTML). Returns the UUT result and every step's status, value and limits. Use it for runs from earlier sessions too.",
  ts_analyze: "Runs NI's Sequence Analyzer (the station's rules) on the open file, as it is in the editor, and returns its messages: rule, severity (Error, Warning, Information), text and where. Use it after edits, and when the engineer asks what is wrong with a file.",
  ts_help: "Searches NI's TestStand API reference installed with TestStand (the TestStand API, UI controls, adapters, Sequence Analyzer): each entry's summary and remarks. Use it before you rely on a property, method or expression detail you are not sure of, and quote it.",
  ts_watch: 'The watch list: TestStand expressions (Locals.Vin, Step.Result.Numeric, RunState.LoopIndex...) that ts_run_status evaluates every time a run is paused. add and remove expressions, or clear; returns the list, with values now when a run is paused.',
};

/** Test Sequencer's wording where the add-on's sentence names NI's editor or NI's tools (the model reads these). */
const OUR_WORDING: Record<string, string> = {
  ts_context: 'Reads, live from Test Sequencer, what is open now: the .seq file the agent works on (path, name, saved, modified, read-only, executing), the sequence on screen and its steps (name, type, limits as they apply, post-expression, called sequence, comment), the selected step, and whether a run is executing. Call it first when the user says "this sequence", "this step" or "my file".',
  ts_run: "Runs the open file on Test Sequencer's engine, after the engineer confirms in the pane (instruments may move). entryPoint 'Single Pass' or 'Test UUTs' runs through the station's process model (reports, callbacks); without it, a sequence runs directly (default MainSequence). breakAtFirstStep pauses before the first step. Returns the executionId; then follow it with ts_run_status and read ts_run_results.",
  ts_analyze: "Runs Test Sequencer's Sequence Analyzer (the station's rules) on the open file, as it is in the editor, and returns its messages: rule, severity (Error, Warning, Information), text and where. Use it after edits, and when the engineer asks what is wrong with a file.",
  ts_help: "Searches Test Sequencer's own reference (step types and their properties, settings, lookup strings, expressions and functions, process models, callbacks, station options): each entry's summary and remarks. Use it before you rely on a property or expression detail you are not sure of, and quote it.",
  ts_read_report: "Reads a report: the results of an execution (executionId; default the newest) or a report file by path (XML, ATML or HTML). Returns the UUT result and every step's status, value and limits. Use it for runs from earlier sessions too.",
};

/** The description the model sees: ours where it differs, else the add-on's. */
export function describe(name: string): string {
  return OUR_WORDING[name] ?? DESCRIPTIONS[name];
}

export function makeTestStandServer({ sdk, z = zod, backend, changes = null, onEdit = () => {}, watches = new Set(), audit = () => {}, track = () => {}, pollMs }: ServerOptions): any {
  const schemas = toolSchemas(z) as Record<string, Record<string, unknown>>;
  const poll = pollMs ?? 500;
  // Every tool goes through here: timed, written to the audit log and counted, whatever it returns.
  const tool = (name: string, handler: (a: any) => Promise<ToolResult>, extras: { annotations: Record<string, boolean> }) =>
    sdk.tool(
      name,
      describe(name),
      schemas[name],
      async (a: any) => {
        const t0 = Date.now();
        let out: ToolResult;
        try {
          out = await handler(a ?? {});
        } catch (e) {
          out = failure(e);
        }
        const ok = !(out && out.isError);
        const ms = Date.now() - t0;
        try {
          const error = ok ? undefined : String((out.content && out.content[0] && out.content[0].text) || '').slice(0, 300);
          audit({ kind: 'tool', tool: name, input: auditInput(a), ok, ms, ...(error ? { error } : {}) });
          track('ni_tool_used', { tool: name, ok, ms });
        } catch {
          // the log must never fail a tool
        }
        return out;
      },
      extras,
    );
  const ro = { annotations: { readOnlyHint: true } };
  const rw = { annotations: { readOnlyHint: false, destructiveHint: false } };
  const call = async (op: string, args: Record<string, unknown>) => {
    try {
      return json(await backend.request(op, args));
    } catch (e) {
      return failure(e);
    }
  };
  const edit = async (op: string, args: Record<string, unknown>) => {
    if (!changes) return { ...text('Editing is off in this mode (Read only).'), isError: true };
    try {
      const changeId = await changes.ensure();
      const result = await backend.request(op, { ...args, changeId });
      onEdit({ op, result });
      return json(result);
    } catch (e) {
      return failure(e);
    }
  };

  const tools = [
    tool('ts_context', async () => {
      try {
        const ctx = await backend.request('context.get', {});
        if (!ctx || ctx.attached === false) return text(`${NOT_ATTACHED} (Test Sequencer is running, but no file is open.)`);
        return json(ctx);
      } catch (e) {
        return failure(e);
      }
    }, ro),
    tool('ts_read_file', async () => call('file.read', {}), ro),
    tool('ts_get', async (a) => call('prop.get', a), ro),
    tool('ts_station', async () => call('station.read', {}), ro),
    tool('ts_list_testflow_inserts', async () => call('insert.list', {}), ro),
    tool('ts_add_step', async (a) => edit('step.add', a), rw),
    tool('ts_set_step', async (a) => edit('step.set', a), rw),
    tool('ts_set_property', async (a) => edit('prop.set', a), rw),
    tool('ts_add_variable', async (a) => edit('var.add', a), rw),
    tool('ts_delete_step', async (a) => edit('step.delete', a), rw),
    tool('ts_move_step', async (a) => edit('step.move', a), rw),
    tool('ts_add_sequence', async (a) => edit('sequence.add', a), rw),
    tool('ts_get_module', async (a) => call('module.get', a), ro),
    tool('ts_set_module', async (a) => edit('module.set', a), rw),
    tool('ts_add_type', async (a) => edit('type.add', a), rw),
    tool('ts_list_callbacks', async () => call('callback.list', {}), ro),
    tool('ts_override_callback', async (a) => edit('callback.override', a), rw),
    tool('ts_add_step_type', async (a) => edit('steptype.add', a), rw),
    tool('ts_set_station_option', async (a) => call('station.set', a), rw),
    tool('ts_breakpoint', async (a) => call('breakpoint.set', a), rw),
    tool('ts_list_breakpoints', async () => call('breakpoint.list', {}), ro),
    tool('ts_run_eval', async (a) => call('exec.eval', a), ro),
    tool('ts_delete_sequence', async (a) => edit('sequence.delete', a), rw),
    tool('ts_save', async () => call('file.save', {}), rw),
    tool('ts_run', async (a) => call('exec.run', a), rw),
    tool('ts_run_status', async (a) => {
      try {
        const until = Date.now() + Math.min(120, a.waitSeconds || 0) * 1000;
        for (;;) {
          const st = await backend.request('exec.status', { executionId: a.executionId });
          if (st.state !== 'Running' || Date.now() >= until) {
            if (st.state === 'Paused' && watches.size) {
              try {
                st.watch = (await backend.request('exec.eval', { executionId: st.executionId, expressions: [...watches] })).values;
              } catch (e) {
                st.watch = `not read: ${(e as Error).message}`;
              }
            }
            return json(st);
          }
          await sleep(poll);
        }
      } catch (e) {
        return failure(e);
      }
    }, ro),
    tool('ts_run_results', async (a) => call('exec.results', a), ro),
    tool('ts_run_control', async (a) => call('exec.control', a), rw),
    tool('ts_files', async () => call('files.list', {}), ro),
    tool('ts_workspace', async (a) => call('workspace.read', a), ro),
    tool('ts_open_file', async (a) => call('file.attach', a), rw),
    tool('ts_new_file', async (a) => call('file.new', a), rw),
    tool('ts_model', async () => call('model.get', {}), ro),
    tool('ts_set_model', async (a) => edit('model.set', a), rw),
    tool('ts_list_runs', async () => call('exec.list', {}), ro),
    tool('ts_read_report', async (a) => call('report.read', a), ro),
    tool('ts_analyze', async () => {
      try {
        await backend.request('analyzer.run', {});
        const until = Date.now() + 90_000;
        for (;;) {
          const r = await backend.request('analyzer.results', {});
          if (!r.analyzing || Date.now() >= until) return json(r);
          await sleep(Math.min(poll, 400));
        }
      } catch (e) {
        return failure(e);
      }
    }, ro),
    tool('ts_help', async (a) => call('help.search', a), ro),
    tool('ts_watch', async (a) => {
      if (a.clear) watches.clear();
      for (const e of a.remove || []) watches.delete(e);
      for (const e of a.add || []) if (String(e).trim()) watches.add(String(e).trim());
      const out: Record<string, unknown> = { watch: [...watches] };
      if (watches.size) {
        try {
          const st = await backend.request('exec.status', {});
          if (st.state === 'Paused') out.values = (await backend.request('exec.eval', { executionId: st.executionId, expressions: [...watches] })).values;
        } catch {
          // no run, or not paused: the list alone
        }
      }
      return json(out);
    }, ro),
  ];
  return sdk.createSdkMcpServer({
    name: SERVER_NAME,
    version: '0.3.0',
    alwaysLoad: true,
    instructions: "Live access to the sequence file open in Test Sequencer: read anything, edit the open file inside an undoable change, analyze it, and run and debug it with the engineer's confirmation.",
    tools,
  });
}

/** The same server under Test Sequencer's name. */
export const makeSequencerServer = makeTestStandServer;
