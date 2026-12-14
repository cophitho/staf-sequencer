// Action step types of the steps lane (Task 16): Message Popup, Call Executable, Additional Results,
// FTP Files. (Action, Sequence Call, Statement and Label belong to the engine lane.)
// Property names follow NI's step reference (NI docs: steps/*-step.txt).
import { register } from '../catalog';
import { array, bool, container, num, str } from '../../model/property';
import { defineStepType, exprProp } from './custom';

export const MESSAGE_POPUP = defineStepType({
  type: 'MessagePopup', displayName: 'Message Popup', category: 'Message Popup',
  description: 'Shows a message to the operator and records the button clicked and any response text.',
  editTabs: ['Text and Buttons', 'Options', 'Layout'],
  result: () => [num('ButtonHit', 0), str('Response')],
  props: () => [
    exprProp('TitleExpr', '"Message"'), exprProp('MessageExpr', '""'), container('MessageFontData'),
    exprProp('Button1Label', '"OK"'), exprProp('Button2Label', '""'), exprProp('Button3Label', '""'),
    exprProp('Button4Label', '""'), exprProp('Button5Label', '""'), exprProp('Button6Label', '""'),
    container('ButtonFontData'),
    bool('ShowResponse', false), num('NumberLines', 1), num('MaxResponseLength', 0), container('RespFontData'),
    exprProp('DefaultResponseExpr', '""'),
    container('FileData', [bool('Enabled', false), str('Path'), bool('IsUrl', false)]),
    // ActiveCtrl/DefaultButton/CancelButton/TimerButton: 0 = none, 1-6 = button, 7 = response box (ActiveCtrl).
    num('ActiveCtrl', 1), num('DefaultButton', 1), num('CancelButton', 0),
    num('TimerButton', 0), exprProp('TimeToWait', '10'),
    container('Position', [num('Top', 0), num('Left', 0)]),
    bool('CenterDialog', true), bool('Modal', true), bool('Floating', true),
    num('CtrlArrangement', 0), num('ButtonLocation', 0), num('ButtonAlignment', 0), bool('ResizeDialog', false),
  ],
});

/** Enumerations stored by number (orders as NI's docs list them). */
export const CALL_EXE = {
  wait: { NoWait: 0, WaitForExit: 1, WaitForTime: 2 },
  exitAction: { None: 0, LessThanZero: 1, GreaterThanZero: 2, EqualZero: 3, NotEqualZero: 4 },
  stdin: { NoInput: 0, String: 1, Expression: 2, LocalFile: 3, RemoteFile: 4 },
  stdout: { Ignore: 0, Store: 1, LocalFile: 2, RemoteFile: 3 },
  workingDir: { Current: 0, Executable: 1, SequenceFile: 2, Specific: 3 },
  stderrAction: { None: 0, Fail: 1, Error: 2 },
} as const;

export const CALL_EXECUTABLE = defineStepType({
  type: 'CallExecutable', displayName: 'Call Executable', category: 'Call Executable', adapter: 'Executable',
  description: 'Launches an application or runs a system command.',
  editTabs: ['Call Settings', 'Wait Options', 'Standard Input', 'Standard Output/Error'],
  result: () => [num('ExitCode', 0)],
  props: () => [
    str('Executable'), exprProp('ExecutableExpr'), bool('SpecifyExeByExpr', false), str('ExecutableCalled'),
    exprProp('Arguments', '""'),
    num('WaitCondition', CALL_EXE.wait.WaitForExit), exprProp('TimeToWait', '10'),
    num('InitialWindowState', 0), bool('TerminateOnAbort', true),
    bool('StoreProcessHandle', false), exprProp('ProcessHandleExpr', 'Step.ProcessHandlePtr'), num('ProcessHandle', 0), num('ProcessHandlePtr', 0),
    num('ExitCodeStatusAction', CALL_EXE.exitAction.None), num('ExitCodeErrorAction', CALL_EXE.exitAction.None),
    bool('SetErrorCodeToExitCode', false),
    container('RemoteSettings', [bool('Enabled', false), str('Host'), bool('HostByExpr', false), num('Port', 0), str('Password'), bool('PasswordByExpr', false)]),
    container('StdInput', [num('Type', CALL_EXE.stdin.NoInput), str('Source'), bool('IsExpr', false)]),
    container('StdOutput', [num('Dest', CALL_EXE.stdout.Ignore), str('Expr', 'Step.StdOutput.Text'), bool('IsExpr', false), str('Text')]),
    container('WorkingDir', [num('Source', CALL_EXE.workingDir.Current), str('Expr'), bool('IsExpr', false)]),
    container('StdError', [num('Dest', CALL_EXE.stdout.Ignore), str('Expr', 'Step.StdError.Text'), bool('IsExpr', false), str('Text')]),
    num('Action', CALL_EXE.stderrAction.None),
  ],
});

export const ADDITIONAL_RESULTS = defineStepType({
  type: 'NI_AdditionalResults', displayName: 'Additional Results', category: 'Additional Results',
  description: 'Adds values to the result list outside the context of one test step.',
  editTabs: ['Additional Results'],
});

/** Step.FilesToFTP element. Direction 0 = Download to Remote System (put), 1 = Upload from Remote System (get). */
export function ftpFileEntry(direction: 0 | 1, localPath: string, remotePath: string, overwrite = true) {
  return container('[0]', [num('Direction', direction), bool('Overwrite', overwrite), str('LocalPath', localPath), str('RemotePath', remotePath)], 'NI_FTPFile');
}

export const FTP_FILES = defineStepType({
  type: 'NI_FTPFiles', displayName: 'FTP Files', category: 'FTP Files',
  description: 'Downloads files to and uploads files from a remote system over FTP.',
  editTabs: ['FTP Files'],
  props: () => [
    str('RemoteHost'), bool('RemoteHostByExpr', false), str('FTPUsername', 'anonymous'), str('FTPPassword'),
    array('FilesToFTP', { kind: 'Container', typeName: 'NI_FTPFile' }, []),
  ],
});

register(MESSAGE_POPUP, CALL_EXECUTABLE, ADDITIONAL_RESULTS, FTP_FILES);
