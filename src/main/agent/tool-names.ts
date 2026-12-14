// The 39 tool names, unchanged from TestFlow ni-addon/host/src/teststand-tools.js (plan A9). The harness builds
// ALLOWED_TOOLS from this list, so the model can call these and nothing else.

export const READ_TOOLS = [
  'ts_context', 'ts_read_file', 'ts_get', 'ts_station', 'ts_list_testflow_inserts', 'ts_get_module', 'ts_list_breakpoints', 'ts_list_callbacks',
  'ts_files', 'ts_workspace', 'ts_model', 'ts_list_runs', 'ts_read_report', 'ts_analyze', 'ts_help',
] as const;
export const EDIT_TOOLS = [
  'ts_add_step', 'ts_set_step', 'ts_set_property', 'ts_add_variable', 'ts_delete_step', 'ts_move_step', 'ts_add_sequence', 'ts_delete_sequence',
  'ts_set_module', 'ts_add_type', 'ts_override_callback', 'ts_add_step_type', 'ts_set_model',
] as const;
// Runs drive instruments: the harness asks the engineer before ts_run and before a resume (CONFIRM_TOOLS).
export const RUN_TOOLS = ['ts_run', 'ts_run_status', 'ts_run_results', 'ts_run_control', 'ts_save', 'ts_breakpoint', 'ts_run_eval', 'ts_set_station_option', 'ts_watch'] as const;
// Files: switching the file the agent works on, and making a new one on disk (the engineer confirms).
export const FILE_TOOLS = ['ts_open_file', 'ts_new_file'] as const;
export const CONFIRM_TOOLS = ['ts_run', 'ts_run_control', 'ts_save', 'ts_set_station_option', 'ts_new_file'] as const;

export type ToolName = (typeof READ_TOOLS)[number] | (typeof EDIT_TOOLS)[number] | (typeof RUN_TOOLS)[number] | (typeof FILE_TOOLS)[number];
export const TOOL_NAMES: readonly ToolName[] = [...READ_TOOLS, ...EDIT_TOOLS, ...RUN_TOOLS, ...FILE_TOOLS];

/** The MCP server name: the same as the add-on's, so tool ids (mcp__teststand__ts_*) are equal in both products. */
export const SERVER_NAME = 'teststand';
