// Which privilege each engine request and UI command needs (Task 52 "Enforcement"). Main checks these on
// every engine request and IPC command (src/main/users.ts guard); the renderer uses the same table to grey
// out commands. Names follow NI's "User and Group Privileges" page.
import type { EngineRequest } from '../../engine/contracts';

export class PrivilegeError extends Error {
  constructor(public privilege: string, public user: string | null) {
    super(user
      ? `${user} does not have the ${privilege} privilege. Log in as a user who has it.`
      : `Log in to do this. It needs the ${privilege} privilege.`);
    this.name = 'PrivilegeError';
  }
}

/** Entry points that need more than Operate.Execute. */
const SINGLE_PASS = /^single pass/i;

/**
 * Privileges an engine request needs, all of which must be granted. An empty list means anyone may send it
 * (answering a dialog the run is waiting on, reading values).
 */
export function engineRequestPrivileges(req: EngineRequest): string[] {
  switch (req.t) {
    case 'start': {
      const need = ['Operate.Execute'];
      if (req.interactive) need.push(req.interactive.loopCount ? 'Debug.LoopSelectedSteps' : 'Debug.RunSelectedTests');
      else if (!req.entryPoint) need.push('Debug.RunAnySequence');
      else if (SINGLE_PASS.test(req.entryPoint)) need.push('Debug.SinglePass');
      if (req.breakOnFirstStep) need.push('Debug.ControlExecFlow');
      return need;
    }
    case 'terminate': case 'terminateAll': return ['Operate.Terminate'];
    case 'abort': case 'abortAll': return ['Operate.Abort'];
    case 'pause': case 'resume': case 'stepOver': case 'stepInto': case 'stepOut': case 'setNextStep':
    case 'breakAll': case 'resumeAll': case 'setBreakpoints': case 'setWatches': case 'setTracing':
      return ['Debug.ControlExecFlow'];
    case 'evaluate':
      // Reading is free; an assignment changes run-time variables.
      return /(^|[^=!<>])=($|[^=])/.test(req.expr) ? ['Debug.EditRuntimeVariables'] : [];
    case 'uutInfo': case 'dialogReply': case 'profiler':
      return [];
    default:
      return [];
  }
}

/**
 * UI command ids (renderer/panels/registry.ts registerCommand) mapped to the privilege they need.
 * Lanes registering a command with one of these ids get enforcement for free through canRunCommand().
 * Prefix rules ("edit.") cover a whole family.
 */
export const COMMAND_PRIVILEGES: Record<string, string> = {
  'file.save': 'Develop.SaveSequenceFiles',
  'file.saveAs': 'Develop.SaveSequenceFiles',
  'file.saveAll': 'Develop.SaveSequenceFiles',
  'file.new': 'Develop.EditSequenceFiles',
  'edit.': 'Develop.EditSequenceFiles',
  'step.': 'Develop.EditSequenceFiles',
  'sequence.': 'Develop.EditSequenceFiles',
  'workspace.edit': 'Develop.EditWorkspace',
  'git.': 'Develop.UseSourceControl',
  'execute.testUuts': 'Operate.Execute',
  'execute.singlePass': 'Debug.SinglePass',
  'execute.run': 'Debug.RunAnySequence',
  'execute.runSelected': 'Debug.RunSelectedTests',
  'execute.loopSelected': 'Debug.LoopSelectedSteps',
  'debug.': 'Debug.ControlExecFlow',
  'execute.terminate': 'Operate.Terminate',
  'execute.terminateAll': 'Operate.Terminate',
  'execute.abort': 'Operate.Abort',
  'execute.abortAll': 'Operate.Abort',
  'view.stationGlobals.edit': 'Debug.EditStationGlobals',
  'types.edit': 'Configure.EditTypes',
  'templates.edit': 'Configure.EditTemplates',
  'configure.stationOptions': 'Configure.ConfigEngine',
  'configure.searchDirectories': 'Configure.ConfigEngine',
  'configure.adapters': 'Configure.ConfigAdapter',
  'configure.reportOptions': 'Configure.ConfigReport',
  'configure.databaseOptions': 'Configure.ConfigDatabase',
  'configure.modelOptions': 'Configure.ConfigModel',
  'configure.editorOptions': 'Configure.ConfigApp',
  'configure.environment': 'Configure.ConfigEngine',
  'tools.customize': 'Configure.ConfigEngine',
  'users.edit': 'Configure.EditUsers',
};

/** The privilege a command id needs, or null when it needs none. Exact ids win over prefix rules. */
export function commandPrivilege(id: string): string | null {
  if (COMMAND_PRIVILEGES[id]) return COMMAND_PRIVILEGES[id];
  let best: string | null = null;
  for (const k of Object.keys(COMMAND_PRIVILEGES)) {
    if (k.endsWith('.') && id.startsWith(k) && (!best || k.length > best.length)) best = k;
  }
  return best ? COMMAND_PRIVILEGES[best] : null;
}

/** Saving or editing a process model file also needs EditProcessModelFiles. */
export function docEditPrivileges(isModelFile: boolean, save: boolean): string[] {
  const need = [save ? 'Develop.SaveSequenceFiles' : 'Develop.EditSequenceFiles'];
  if (isModelFile) need.push('Configure.EditProcessModelFiles');
  return need;
}
