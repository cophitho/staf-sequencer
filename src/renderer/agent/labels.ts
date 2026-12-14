// The one-line labels the chat shows for each tool call (the add-on's toolLabel, in Test Sequencer's words).
type A = Record<string, unknown>;

export function toolLabel(name: string, a: A = {}): string {
  const s = (k: string) => (a[k] === undefined || a[k] === null ? '' : String(a[k]));
  const step = a.step !== undefined ? ` "${s('step')}"` : '';
  switch (name) {
    case 'ts_context': return 'Read Test Sequencer';
    case 'ts_read_file': return 'Read the whole file';
    case 'ts_get': return `Read ${s('target') || 'step'}${step}${a.lookup ? ' ' + s('lookup') : ''}`;
    case 'ts_station': return 'Read the station';
    case 'ts_list_testflow_inserts': return 'Listed TestFlow inserts';
    case 'ts_add_step': return `Added ${s('type') || 'a step'}${a.name ? ' "' + s('name') + '"' : ''}`;
    case 'ts_set_step': return `Changed step${step}`;
    case 'ts_set_property': return `Set ${s('target')} ${s('lookup')}`.trim();
    case 'ts_add_variable': return `Added ${s('scope') || 'Locals'}.${s('name')}`;
    case 'ts_delete_step': return `Deleted step${step}`;
    case 'ts_move_step': return `Moved step${step}`;
    case 'ts_add_sequence': return `Added sequence "${s('name')}"`;
    case 'ts_run': return `Run ${s('entryPoint') || s('sequence') || 'MainSequence'}`;
    case 'ts_delete_sequence': return `Deleted sequence "${s('sequence')}"`;
    case 'ts_save': return 'Save the file';
    case 'ts_get_module': return `Read the code module of${step}`;
    case 'ts_set_module': return `Set the code module of${step}`;
    case 'ts_add_type': return `Added type ${s('name')}`;
    case 'ts_breakpoint': return `${a.on === false ? 'Cleared' : 'Set'} a breakpoint on${step}`;
    case 'ts_list_breakpoints': return 'Listed breakpoints';
    case 'ts_list_callbacks': return 'Listed process model callbacks';
    case 'ts_override_callback': return `Overrode the ${s('name')} callback`;
    case 'ts_add_step_type': return `Added step type ${s('name')}`;
    case 'ts_set_station_option': return `Station option ${s('option')}`;
    case 'ts_run_eval': return 'Read values in the paused run';
    case 'ts_run_status': return 'Checked the run';
    case 'ts_run_results': return 'Read the run results';
    case 'ts_run_control': {
      const act = s('action');
      return `${act ? act[0].toUpperCase() + act.slice(1) : 'Controlled'} the run`;
    }
    case 'ts_files': return 'Listed open files';
    case 'ts_workspace': return 'Read the workspace';
    case 'ts_open_file': return `Opened ${s('path')}`;
    case 'ts_new_file': return `Create ${s('path')}`;
    case 'ts_model': return 'Read the process model';
    case 'ts_set_model': return `Set the process model to ${s('option')}`;
    case 'ts_list_runs': return 'Listed runs';
    case 'ts_read_report': return 'Read a report';
    case 'ts_analyze': return 'Ran the Sequence Analyzer';
    case 'ts_help': return `Looked up "${s('query')}"`;
    case 'ts_watch': return 'Updated the watch list';
    default: return name;
  }
}

/** The change card's symbol for one edit line ("+ ...", "~ ...", "- ...", "> ..."). */
export function editSymbol(line: string): { sym: string; cls: 'add' | 'del' | 'mod'; text: string } {
  const c = String(line).charAt(0);
  return {
    sym: c === '>' ? '→' : c,
    cls: c === '+' ? 'add' : c === '-' ? 'del' : 'mod',
    text: String(line).replace(/^[+~>-]\s*/, ''),
  };
}
