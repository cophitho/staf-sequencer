// Every editor command id, label, shortcut and menu position (Tasks 3 and 40). Shared by the renderer menu
// bar, the toolbar, the macOS native menu (src/main/menu.ts) and the keyboard handler.
//
// Ids are `<menu>.<camelCase>`. Handlers are registered in the renderer with registerCommand(id, ...) from
// src/renderer/panels/registry.ts; a command with no handler renders disabled with its `pending` reason.
//
// Shortcuts follow NI's documented ones (NI docs: Toolbar_Buttons_and_Shortcuts.txt, Edit_Menu.txt,
// Configuring_Keyboard_Shortcuts.txt). Accelerators use Electron syntax; CmdOrCtrl is Ctrl on Windows/Linux.
// Documented conflicts and how we resolve them:
//   - Ctrl+G is Station Globals on the toolbar page and Find Next on the Edit menu page. The toolbar page
//     wins (it is the shortcut table); Find Next and Find Previous get no accelerator.
//   - F5 and Ctrl+F5 are shared by Test UUTs, Restart and Resume in NI's defaults. We give Ctrl+F5 to Test UUTs
//     and F5 to Resume; Restart has none, so one key never runs two commands.

export type MenuId =
  | 'file' | 'edit' | 'view' | 'execute' | 'debug' | 'configure' | 'sourceControl' | 'tools' | 'window' | 'help';

export interface CommandDef {
  id: string;
  label: string;
  /** Electron accelerator, e.g. 'CmdOrCtrl+S'. */
  accel?: string;
  icon?: string;
  /** Shown as the disabled tooltip until a lane registers a handler. */
  pending: string;
  /** Renders with a check mark; the handler's enabled() returns 'checked' style state via isChecked. */
  checkable?: boolean;
  /** Short tooltip for the toolbar (defaults to the label). */
  tip?: string;
}

const pendingSoon = (what: string) => `${what} is not available in this build yet.`;
const RUN = pendingSoon('Running sequences');
const DEBUG = 'Available while an execution is paused.';
const NA = (why: string) => `Not applicable in STAF Sequencer: ${why}`;

function c(id: string, label: string, pending: string, extra: Partial<CommandDef> = {}): CommandDef {
  return { id, label, pending, ...extra };
}

const LIST: CommandDef[] = [
  // ---- File ----
  c('file.login', 'Login...', pendingSoon('User login')),
  c('file.logout', 'Logout', pendingSoon('User login')),
  c('file.newSequenceFile', 'Sequence File', 'Opening documents failed.', { accel: 'CmdOrCtrl+N', icon: 'new', tip: 'New Sequence File' }),
  c('file.newWorkspaceFile', 'Workspace File', pendingSoon('Workspaces')),
  c('file.newAnalyzerProject', 'Analyzer Project', pendingSoon('The Sequence Analyzer')),
  c('file.newFrameworkProject', 'Framework Project...', pendingSoon('Reference Framework Wizard'), { icon: 'sequenceFile' }),
  c('file.open', 'Open File...', 'Opening documents failed.', { accel: 'CmdOrCtrl+O', icon: 'open' }),
  c('file.close', 'Close', 'No file is open.', { accel: 'CmdOrCtrl+W' }),
  c('file.closeWorkspace', 'Close Workspace File', pendingSoon('Workspaces')),
  c('file.addToWorkspace', 'Add File to Workspace', pendingSoon('Workspaces')),
  c('file.save', 'Save', 'No file is open.', { accel: 'CmdOrCtrl+S', icon: 'save' }),
  c('file.saveAs', 'Save As...', 'No file is open.'),
  c('file.saveAll', 'Save All', 'No file is open.', { accel: 'CmdOrCtrl+Shift+S', icon: 'saveAll' }),
  c('file.importExportStationConfig', 'Import/Export Station Config (Cfg)...', pendingSoon('Station Config Transfer')),
  c('file.unloadAllModules', 'Unload All Modules', RUN),
  c('file.mruSequenceFiles', 'Most Recently Used Sequence Files', pendingSoon('The recent files list')),
  c('file.mruWorkspaceFiles', 'Most Recently Used Workspace Files', pendingSoon('Workspaces')),
  c('file.exit', 'Exit', 'Exit failed.', { icon: 'exit' }),

  // ---- Edit ----
  c('edit.undo', 'Undo', 'Nothing to undo.', { accel: 'CmdOrCtrl+Z', icon: 'undo' }),
  c('edit.redo', 'Redo', 'Nothing to redo.', { accel: 'CmdOrCtrl+Y', icon: 'redo' }),
  c('edit.cut', 'Cut', 'Select steps first.', { accel: 'CmdOrCtrl+X', icon: 'cut' }),
  c('edit.copy', 'Copy', 'Select steps first.', { accel: 'CmdOrCtrl+C', icon: 'copy' }),
  c('edit.paste', 'Paste', 'The clipboard is empty.', { accel: 'CmdOrCtrl+V', icon: 'paste' }),
  c('edit.delete', 'Delete', 'Select steps first.', { accel: 'Delete', icon: 'delete' }),
  c('edit.rename', 'Rename', 'Select one step or sequence first.', { accel: 'F2', icon: 'rename' }),
  c('edit.selectAll', 'Select All', 'No file is open.', { accel: 'CmdOrCtrl+A' }),
  c('edit.diffSequenceFileAgainst', 'Diff Sequence File Against...', pendingSoon('File Diff and Merge')),
  c('edit.diffAgainstSavedVersion', 'Diff Against Saved Version', pendingSoon('File Diff and Merge')),
  c('edit.findReplace', 'Find/Replace...', pendingSoon('Find/Replace'), { accel: 'CmdOrCtrl+F', icon: 'find' }),
  c('edit.findReplaceInFiles', 'Find/Replace in Files...', pendingSoon('Find/Replace in Files'), { accel: 'CmdOrCtrl+Shift+F' }),
  c('edit.findPrevious', 'Find Previous', pendingSoon('Find Results')),
  c('edit.findNext', 'Find Next', pendingSoon('Find Results')),
  c('edit.sequenceProperties', 'Sequence Properties...', 'No sequence is selected.'),
  c('edit.sequenceFileProperties', 'Sequence File Properties...', pendingSoon('Sequence File Properties')),
  c('edit.sequenceFileCallbacks', 'Sequence File Callbacks...', pendingSoon('Sequence File Callbacks')),

  // ---- View ----
  c('view.back', 'Back', 'No earlier view.', { accel: 'Alt+Left', icon: 'back' }),
  c('view.forward', 'Forward', 'No later view.', { accel: 'Alt+Right', icon: 'forward' }),
  c('view.steps', 'Steps', 'No file is open.', { icon: 'paneSteps' }),
  c('view.sequences', 'Sequences', 'The Sequences pane is not available.', { icon: 'paneSequences' }),
  c('view.variables', 'Variables', pendingSoon('The Variables pane'), { icon: 'paneVariables' }),
  c('view.fileTypes', 'Types', pendingSoon('The Types window'), { icon: 'types' }),
  c('view.displayFileHierarchy', 'Display File Hierarchy', pendingSoon('The Sequence Hierarchy window'), { icon: 'paneHierarchy' }),
  c('view.executionSteps', 'Steps', 'Open an execution first.'),
  c('view.executionVariables', 'Variables', 'Open an execution first.'),
  c('view.report', 'Report', 'Open an execution first.', { icon: 'paneReport' }),
  c('view.callGraph', 'Call Graph', 'Open the Sequence Hierarchy window first.'),
  c('view.legend', 'Legend', 'Open the Sequence Hierarchy window first.'),
  c('view.overview', 'Overview', 'Open the Sequence Hierarchy window first.'),
  c('view.analyzerRules', 'Rules', 'Open an analyzer project first.'),
  c('view.analyzerOptions', 'Options', 'Open an analyzer project first.'),
  c('view.analyzerFiles', 'Files', 'Open an analyzer project first.'),
  c('view.stepSettings', 'Step Settings', pendingSoon('The Step Settings pane'), { icon: 'paneStepSettings' }),
  c('view.callStack', 'Call Stack', pendingSoon('The Call Stack pane'), { icon: 'paneCallStack' }),
  c('view.threads', 'Threads', pendingSoon('The Threads pane'), { icon: 'paneThreads' }),
  c('view.watchView', 'Watch View', pendingSoon('The Watch View pane'), { icon: 'paneWatch' }),
  c('view.insertionPalette', 'Insertion Palette', 'The Insertion Palette is not available.', { icon: 'paneInsertionPalette' }),
  c('view.quickDrop', 'Quick Drop...', pendingSoon('Quick Drop'), { accel: 'CmdOrCtrl+K', icon: 'find' }),
  c('view.output', 'Output', pendingSoon('The Output pane'), { icon: 'paneOutput' }),
  c('view.workspace', 'Workspace', pendingSoon('The Workspace pane'), { icon: 'workspace', tip: 'Workspace' }),
  c('view.windows', 'Windows', pendingSoon('The Windows pane'), { icon: 'paneWindows' }),
  c('view.git', 'Git', pendingSoon('The Git pane'), { icon: 'paneGit' }),
  c('view.findResults1', 'Find Results 1', pendingSoon('Find Results'), { icon: 'paneFindResults' }),
  c('view.findResults2', 'Find Results 2', pendingSoon('Find Results'), { icon: 'paneFindResults' }),
  c('view.analysisResults', 'Analysis Results', pendingSoon('The Sequence Analyzer'), { icon: 'paneAnalysisResults' }),
  c('view.specifications', 'Specifications', pendingSoon('The Specifications pane'), { icon: 'paneSpecifications' }),
  c('view.testflowAgent', 'AI Agent', pendingSoon('The AI Agent'), { icon: 'paneAgent' }),
  c('view.customize', 'Customize Toolbars/Menus...', 'Toolbars and menus are locked.', { icon: 'customize' }),
  c('view.lockUi', 'Lock/Unlock UI Configuration', 'Lock is not available.', { icon: 'lock', checkable: true }),
  c('view.resetUi', 'Reset UI Configuration', 'The UI configuration is locked.', { icon: 'reset' }),
  c('view.stationGlobals', 'Station Globals', pendingSoon('The Station Globals window'), { accel: 'CmdOrCtrl+G', icon: 'stationGlobals' }),
  c('view.types', 'Types', pendingSoon('The Types window'), { accel: 'CmdOrCtrl+T', icon: 'types', tip: 'Types' }),
  c('view.userManager', 'User Manager', pendingSoon('The User Manager window'), { accel: 'CmdOrCtrl+U', icon: 'userManager' }),
  c('view.themeDark', 'Graphite Dark', 'Themes are not available.', { checkable: true }),
  c('view.themeClassic', 'Classic Light', 'Themes are not available.', { checkable: true }),
  c('view.editMode', 'Edit Mode Layout', 'Layouts are not available.'),
  c('view.runMode', 'Run Mode Layout', 'Layouts are not available.'),

  // ---- Execute ----
  c('execute.testUuts', 'Test UUTs', RUN, { accel: 'CmdOrCtrl+F5', icon: 'run' }),
  c('execute.singlePass', 'Single Pass', RUN, { icon: 'run' }),
  c('execute.runSequence', 'Run Sequence', RUN, { icon: 'run' }),
  c('execute.restart', 'Restart', 'Open a finished execution first.'),
  c('execute.runSelectedSteps', 'Run Selected Steps', RUN),
  c('execute.runSelectedStepsUsing', 'Run Selected Steps Using...', RUN),
  c('execute.loopOnSelectedSteps', 'Loop On Selected Steps...', RUN),
  c('execute.loopOnSelectedStepsUsing', 'Loop On Selected Steps Using...', RUN),
  c('execute.breakOnFirstStep', 'Break on First Step', RUN, { checkable: true }),
  c('execute.breakOnStepFailure', 'Break on Step Failure', RUN, { checkable: true }),
  c('execute.breakOnSequenceFailure', 'Break on Sequence Failure', RUN, { checkable: true }),
  c('execute.tracingEnabled', 'Tracing Enabled', RUN, { checkable: true }),
  c('execute.clearCacheForSequenceFile', 'Clear Cache for Sequence File', pendingSoon('The LabVIEW builder cache')),
  c('execute.clearCacheGlobally', 'Globally', pendingSoon('The LabVIEW builder cache')),

  // ---- Debug ----
  c('debug.toggleBreakpoint', 'Toggle Breakpoint', pendingSoon('Breakpoints'), { accel: 'F9', icon: 'breakpoint' }),
  c('debug.runModeForcePass', 'Force to Pass', 'Select steps first.'),
  c('debug.runModeForceFail', 'Force to Fail', 'Select steps first.'),
  c('debug.runModeSkip', 'Skip', 'Select steps first.'),
  c('debug.runModeNormal', 'Normal', 'Select steps first.'),
  c('debug.resume', 'Resume', DEBUG, { accel: 'F5', icon: 'run' }),
  c('debug.stepInto', 'Step Into', DEBUG, { accel: 'F8', icon: 'stepInto' }),
  c('debug.stepOver', 'Step Over', DEBUG, { accel: 'F10', icon: 'stepOver' }),
  c('debug.stepOut', 'Step Out', DEBUG, { accel: 'Shift+F8', icon: 'stepOut' }),
  c('debug.setNextStepToCursor', 'Set Next Step to Cursor', DEBUG),
  c('debug.break', 'Break', 'No execution is running.', { icon: 'pause' }),
  c('debug.breakAll', 'Break All', 'No execution is running.'),
  c('debug.terminate', 'Terminate Execution', 'No execution is running.', { icon: 'stop' }),
  c('debug.abort', 'Abort (no cleanup)', 'No execution is running.'),
  c('debug.terminateAll', 'Terminate All', 'No execution is running.'),
  c('debug.abortAll', 'Abort All (no cleanup)', 'No execution is running.'),
  c('debug.resumeAll', 'Resume All', 'No execution is paused.'),
  c('debug.breakpointsWatches', 'Breakpoints/Watches...', pendingSoon('Breakpoints and watches')),
  c('debug.analyze', 'Analyze File', pendingSoon('The Sequence Analyzer'), { icon: 'analyzer' }),
  c('debug.stopAllAnalysis', 'Stop All Analysis', pendingSoon('The Sequence Analyzer')),
  c('debug.toggleAnalyzeBeforeExecuting', 'Toggle Analyze File Before Executing', pendingSoon('The Sequence Analyzer'), { checkable: true }),
  c('debug.currentAnalyzerProject', 'Current Sequence Analyzer Project', pendingSoon('The Sequence Analyzer'), { icon: 'analyzer', tip: 'Current Sequence Analyzer Project' }),
  c('debug.analyzerOptions', 'Sequence Analyzer Options...', pendingSoon('The Sequence Analyzer')),

  // ---- Configure ----
  c('configure.sequenceEditorOptions', 'Sequence Editor Options...', pendingSoon('Sequence Editor Options')),
  c('configure.stationOptions', 'Station Options...', pendingSoon('Station Options'), { icon: 'gear' }),
  c('configure.searchDirectories', 'Search Directories...', pendingSoon('Search Directories')),
  c('configure.externalViewers', 'External Viewers...', pendingSoon('External Viewers')),
  c('configure.adapters', 'Adapters...', pendingSoon('Adapter Configuration')),
  c('configure.modelOptions', 'Model Options...', pendingSoon('Model Options'), { icon: 'gear' }),
  c('configure.resultProcessing', 'Result Processing...', pendingSoon('Result Processing')),
  c('configure.additionalResults', 'Additional Results...', pendingSoon('Additional Results')),
  c('configure.ioConfiguration', 'Instruments / IO Configuration...', pendingSoon('IO Configuration'), { icon: 'stepIoConfig' }),

  // ---- Source Control ----
  c('sourceControl.getLatestVersion', 'Get Latest Version', pendingSoon('Source control')),
  c('sourceControl.checkOut', 'Check Out', pendingSoon('Source control')),
  c('sourceControl.checkIn', 'Check In', pendingSoon('Source control')),
  c('sourceControl.undoCheckOut', 'Undo Check Out', pendingSoon('Source control')),
  c('sourceControl.addToSourceControl', 'Add to Source Code Control', pendingSoon('Source control')),
  c('sourceControl.removeFromSourceControl', 'Remove from Source Code Control', pendingSoon('Source control')),
  c('sourceControl.showHistory', 'Show History', pendingSoon('Source control')),
  c('sourceControl.showDifferences', 'Show Differences', pendingSoon('Source control')),
  c('sourceControl.sccProperties', 'SCC Properties', pendingSoon('Source control')),
  c('sourceControl.refreshAllStatus', 'Refresh All Status', pendingSoon('Source control')),
  c('sourceControl.sccProviderOptions', 'SCC Provider Options...', pendingSoon('Source control')),
  c('sourceControl.runScc', 'Run SCC', pendingSoon('Source control')),

  // ---- Tools ----
  c('tools.measurementAutomationExplorer', 'Measurement and Automation Explorer', NA('MAX is an NI application.')),
  c('tools.deploy', 'Deploy STAF Sequencer System...', pendingSoon('The Deployment Utility')),
  c('tools.sequenceFileDocumentation', 'Sequence File Documentation...', pendingSoon('Sequence file documentation')),
  c('tools.workspaceDocumentation', 'Workspace File Documentation...', pendingSoon('Workspace documentation')),
  c('tools.packageXmlHtml', 'Package XML/HTML Files for Distribution...', pendingSoon('Report packaging')),
  c('tools.profileExecution', 'Profile Execution', pendingSoon('The Execution Profiler'), { icon: 'profiler', tip: 'Execution Profiler' }),
  c('tools.databaseViewer', 'Database Viewer', pendingSoon('The Database Viewer')),
  c('tools.importExportProperties', 'Import/Export Properties...', pendingSoon('Import/Export Properties')),
  c('tools.resolveTypeConflicts', 'Resolve Type Conflicts...', pendingSoon('Type Conflict Resolver')),
  c('tools.resolvePrototypeDiff', 'Resolve Module Prototype Diff...', pendingSoon('Prototype Diff Resolver')),
  c('tools.dataLinkSqlBuilder', 'Data Link / SQL Query Builder...', pendingSoon('Data Link Builder')),
  c('tools.stepTypeProperties', 'Step Type Properties...', pendingSoon('Step Type Properties')),
  c('tools.createEnumType', 'Create Enum Type from Code...', pendingSoon('Enum Type Importer')),
  c('view.stepColumns', 'Step List Columns...', pendingSoon('Step List Columns')),
  c('tools.importFromScm', 'Import/Update from Specification Compliance Manager...', NA('Specification Compliance Manager is an NI product. Use the Specifications pane.')),
  c('tools.updateSequenceFiles', 'Update Sequence Files...', pendingSoon('The Sequence File Converter')),
  c('tools.updateAutomationIdentifiers', 'Update Automation Identifiers...', pendingSoon('ActiveX early binding')),
  c('tools.updateViCalls', 'Update VI Calls...', pendingSoon('Update VI Calls')),
  c('tools.openUiBuilder', 'Operator Interface Builder...', pendingSoon('Operator Interface Builder'), { icon: 'customize' }),
  c('tools.spcAnalytics', 'SPC & Yield Analytics...', pendingSoon('SPC Analytics'), { icon: 'profiler' }),
  c('tools.traceReplay', 'Time-Travel Trace & Golden Diff...', pendingSoon('Trace Replay'), { icon: 'stepSequenceCall' }),
  c('tools.buildDistribution', 'Build Portable Test Distribution...', pendingSoon('Test Distribution'), { icon: 'sequenceFile' }),
  c('tools.featureCalls', 'Feature Calls...', pendingSoon('Feature Calls Manager'), { icon: 'stepSequenceCall' }),
  c('tools.createPlugin', 'Create Plug-In...', pendingSoon('Plug-In Creator Wizard'), { icon: 'customize' }),
  c('tools.newFrameworkProject', 'New Reference Framework...', pendingSoon('Reference Framework Wizard'), { icon: 'sequenceFile' }),
  c('tools.webMonitor', 'Web Station Monitor...', pendingSoon('Web Station Monitor'), { icon: 'stationGlobals' }),
  c('tools.mcpServer', 'MCP Server (AI Agent Bridge)...', pendingSoon('MCP Server'), { icon: 'paneAgent' }),
  c('station.openProductionOperatorInterface', 'Production Operator Interface', pendingSoon('Production Operator Interface'), { icon: 'run' }),
  c('tools.customize', 'Customize...', pendingSoon('Customize Tools Menu')),

  // ---- Window ----
  c('window.cascade', 'Cascade', 'No windows are open.', { icon: 'cascade' }),
  c('window.tile', 'Tile', 'No windows are open.', { icon: 'tile' }),
  c('window.closeAll', 'Close All Windows', 'No windows are open.'),
  c('window.closeCompletedExecutions', 'Close Completed Executions', 'No execution has finished.'),

  // ---- Help ----
  c('help.testSequencerHelp', 'STAF Sequencer Help', pendingSoon('Help'), { accel: 'CmdOrCtrl+F1', icon: 'help', tip: 'STAF Sequencer Help' }),
  c('help.helpTopic', 'Help Topic', pendingSoon('Help'), { accel: 'F1' }),
  c('help.guideToDocumentation', 'Guide to Documentation', pendingSoon('Help')),
  c('help.gettingStarted', 'Getting Started', pendingSoon('Help')),
  c('help.findExamples', 'Find Examples...', pendingSoon('The examples browser')),
  c('help.checkForUpdates', 'Check for Updates...', 'The update check failed.'),
  c('help.webResources', 'Web Resources', pendingSoon('Web resources')),
  c('help.discussionForum', 'Discussion Forum', pendingSoon('The forum link')),
  c('help.patents', 'Patents', NA('STAF Sequencer lists no patents.')),
  c('help.about', 'About STAF Sequencer', 'About failed.'),
];

export const COMMANDS: Record<string, CommandDef> = Object.fromEntries(LIST.map((d) => [d.id, d]));

export function commandDef(id: string): CommandDef | undefined {
  return COMMANDS[id];
}

// ---- menus ----

export type MenuEntry =
  | { kind: 'cmd'; id: string }
  | { kind: 'sep' }
  | { kind: 'sub'; label: string; items: MenuEntry[] };

export interface MenuDef { id: MenuId; label: string; items: MenuEntry[] }

const cmd = (id: string): MenuEntry => ({ kind: 'cmd', id });
const sep: MenuEntry = { kind: 'sep' };
const sub = (label: string, ids: (string | MenuEntry)[]): MenuEntry => ({
  kind: 'sub', label, items: ids.map((x) => (typeof x === 'string' ? (x === '-' ? sep : cmd(x)) : x)),
});
const items = (ids: (string | MenuEntry)[]): MenuEntry[] => ids.map((x) => (typeof x === 'string' ? (x === '-' ? sep : cmd(x)) : x));

/** The ten menus, in TestStand's order. Items follow NI's menu pages in NI docs: pages. */
export const DEFAULT_MENUS: MenuDef[] = [
  { id: 'file', label: 'File', items: items([
    'file.login', 'file.logout', '-',
    sub('New', ['file.newSequenceFile', 'file.newWorkspaceFile', 'file.newAnalyzerProject', '-', 'file.newFrameworkProject']),
    'file.open', 'file.close', 'file.closeWorkspace', 'file.addToWorkspace', '-',
    'file.save', 'file.saveAs', 'file.saveAll', '-', 'file.importExportStationConfig', 'file.unloadAllModules', '-',
    'file.mruSequenceFiles', 'file.mruWorkspaceFiles', '-', 'file.exit',
  ]) },
  { id: 'edit', label: 'Edit', items: items([
    'edit.undo', 'edit.redo', '-', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.delete', 'edit.rename', 'edit.selectAll', '-',
    'edit.diffSequenceFileAgainst', 'edit.diffAgainstSavedVersion', '-',
    'edit.findReplace', 'edit.findReplaceInFiles', 'edit.findPrevious', 'edit.findNext', '-',
    'edit.sequenceProperties', 'edit.sequenceFileProperties', 'edit.sequenceFileCallbacks',
  ]) },
  { id: 'view', label: 'View', items: items([
    sub('Sequence File', ['view.steps', 'view.sequences', 'view.variables', 'view.fileTypes', '-', 'view.displayFileHierarchy']),
    sub('Execution', ['view.executionSteps', 'view.executionVariables', 'view.report']),
    sub('Hierarchy', ['view.callGraph', 'view.legend', 'view.overview']),
    sub('Sequence Analyzer', ['view.analyzerRules', 'view.analyzerOptions', 'view.analyzerFiles']),
    'view.stepSettings',
    sub('Debug', ['view.callStack', 'view.threads', 'view.watchView']),
    'view.insertionPalette', 'view.quickDrop', 'view.output', 'view.workspace', 'view.windows', 'view.git',
    'view.findResults1', 'view.findResults2', 'view.analysisResults', 'view.specifications', 'view.testflowAgent', '-',
    'view.back', 'view.forward', 'view.editMode', 'view.runMode', '-',
    sub('Theme', ['view.themeDark', 'view.themeClassic']), '-',
    'view.customize', 'view.lockUi', 'view.resetUi', '-',
    'view.stationGlobals', 'view.types', 'view.userManager',
  ]) },
  { id: 'execute', label: 'Execute', items: items([
    'execute.testUuts', 'execute.singlePass', 'execute.runSequence', 'execute.restart', '-',
    'execute.runSelectedSteps', 'execute.runSelectedStepsUsing', 'execute.loopOnSelectedSteps', 'execute.loopOnSelectedStepsUsing', '-',
    'execute.breakOnFirstStep', 'execute.breakOnStepFailure', 'execute.breakOnSequenceFailure', 'execute.tracingEnabled', '-',
    sub('Clear LabVIEW Builder Cache', ['execute.clearCacheForSequenceFile', 'execute.clearCacheGlobally']),
  ]) },
  { id: 'debug', label: 'Debug', items: items([
    'debug.toggleBreakpoint',
    sub('Run Mode', ['debug.runModeForcePass', 'debug.runModeForceFail', 'debug.runModeSkip', 'debug.runModeNormal']), '-',
    'debug.resume', 'debug.stepInto', 'debug.stepOver', 'debug.stepOut', 'debug.setNextStepToCursor', '-',
    'debug.break', 'debug.breakAll', 'debug.terminate', 'debug.abort', 'debug.terminateAll', 'debug.abortAll', 'debug.resumeAll', '-',
    'debug.breakpointsWatches',
    sub('Sequence Analyzer', ['debug.analyze', 'debug.stopAllAnalysis', 'debug.toggleAnalyzeBeforeExecuting', '-', 'debug.currentAnalyzerProject', 'debug.analyzerOptions']),
  ]) },
  { id: 'configure', label: 'Configure', items: items([
    'configure.sequenceEditorOptions', 'configure.stationOptions', 'configure.searchDirectories', 'configure.externalViewers',
    'configure.adapters', 'configure.modelOptions', 'configure.resultProcessing', 'configure.additionalResults', 'configure.ioConfiguration',
  ]) },
  { id: 'sourceControl', label: 'Source Control', items: items([
    'sourceControl.getLatestVersion', 'sourceControl.checkOut', 'sourceControl.checkIn', 'sourceControl.undoCheckOut', '-',
    'sourceControl.addToSourceControl', 'sourceControl.removeFromSourceControl', '-',
    'sourceControl.showHistory', 'sourceControl.showDifferences', 'sourceControl.sccProperties', '-',
    'sourceControl.refreshAllStatus', 'sourceControl.sccProviderOptions', 'sourceControl.runScc',
  ]) },
  { id: 'tools', label: 'Tools', items: items([
    'tools.openUiBuilder', 'station.openProductionOperatorInterface', 'tools.webMonitor', 'tools.mcpServer', '-',
    'tools.spcAnalytics', 'tools.traceReplay', 'tools.buildDistribution', '-',
    'tools.featureCalls', 'tools.createPlugin', 'tools.newFrameworkProject', '-',
    'tools.measurementAutomationExplorer', 'tools.deploy', '-',
    'tools.sequenceFileDocumentation', 'tools.workspaceDocumentation', 'tools.packageXmlHtml', '-',
    'tools.profileExecution', 'tools.databaseViewer', 'tools.dataLinkSqlBuilder', 'tools.importExportProperties',
    'tools.resolveTypeConflicts', 'tools.resolvePrototypeDiff', 'tools.stepTypeProperties', 'tools.createEnumType', 'view.stepColumns', 'tools.importFromScm', '-',
    'tools.updateSequenceFiles', 'tools.updateAutomationIdentifiers', 'tools.updateViCalls', '-', 'tools.customize',
  ]) },
  { id: 'window', label: 'Window', items: items([
    'window.cascade', 'window.tile', '-', 'window.closeAll', 'window.closeCompletedExecutions',
  ]) },
  { id: 'help', label: 'Help', items: items([
    'help.testSequencerHelp', 'help.helpTopic', 'help.guideToDocumentation', 'help.gettingStarted', 'help.findExamples', '-',
    'help.checkForUpdates', 'help.webResources', 'help.discussionForum', '-', 'help.patents', 'help.about',
  ]) },
];

export const MENU_ORDER: MenuId[] = DEFAULT_MENUS.map((m) => m.id);

/** The 37px toolbar (A5): Back, Forward, New, Open, Save, Save All, Undo, Redo, Station Globals, Types,
 *  Workspace, User Manager, Profiler, Analyzer, Help. '|' is a separator. */
export const DEFAULT_TOOLBAR: string[] = [
  'view.back', 'view.forward', '|', 'file.newSequenceFile', 'file.open', 'file.save', 'file.saveAll', '|',
  'edit.undo', 'edit.redo', '|', 'view.stationGlobals', 'view.types', 'view.workspace', 'view.userManager',
  'tools.profileExecution', 'debug.currentAnalyzerProject', '|', 'help.testSequencerHelp',
];

/** Every command id reachable from a menu tree (submenus included). */
export function menuCommandIds(menus: MenuDef[] = DEFAULT_MENUS): string[] {
  const out: string[] = [];
  const walk = (list: MenuEntry[]) => {
    for (const e of list) {
      if (e.kind === 'cmd') out.push(e.id);
      else if (e.kind === 'sub') walk(e.items);
    }
  };
  for (const m of menus) walk(m.items);
  return out;
}

/** Applies saved menu customizations (per-menu item lists) over the defaults; unknown ids are dropped. */
export function effectiveMenus(custom: Partial<Record<MenuId, MenuEntry[]>> | undefined): MenuDef[] {
  if (!custom) return DEFAULT_MENUS;
  const valid = (list: MenuEntry[]): MenuEntry[] =>
    list.flatMap((e): MenuEntry[] => (e.kind === 'cmd' ? (COMMANDS[e.id] ? [e] : []) : e.kind === 'sub' ? [{ ...e, items: valid(e.items) }] : [e]));
  return DEFAULT_MENUS.map((m) => (custom[m.id] ? { ...m, items: valid(custom[m.id]!) } : m));
}

/** Display form of an accelerator for the current platform: 'CmdOrCtrl+S' becomes 'Ctrl+S' or '⌘S'. */
export function formatAccel(accel: string | undefined, platform: string): string {
  if (!accel) return '';
  const mac = platform === 'darwin';
  const parts = accel.split('+').map((p) => {
    if (p === 'CmdOrCtrl') return mac ? '⌘' : 'Ctrl';
    if (p === 'Shift') return mac ? '⇧' : 'Shift';
    if (p === 'Alt') return mac ? '⌥' : 'Alt';
    if (p === 'Left') return mac ? '←' : 'Left';
    if (p === 'Right') return mac ? '→' : 'Right';
    return p;
  });
  return mac ? parts.join('') : parts.join('+');
}

/** Matches a keyboard event to an accelerator (renderer-side shortcuts on Windows and Linux). */
export function accelMatches(accel: string, e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, platform: string): boolean {
  const parts = accel.split('+');
  const key = parts[parts.length - 1];
  const want = { ctrl: false, shift: false, alt: false };
  for (const p of parts.slice(0, -1)) {
    if (p === 'CmdOrCtrl' || p === 'Ctrl') want.ctrl = true;
    else if (p === 'Shift') want.shift = true;
    else if (p === 'Alt') want.alt = true;
  }
  const ctrl = platform === 'darwin' ? e.metaKey : e.ctrlKey;
  if (ctrl !== want.ctrl || e.shiftKey !== want.shift || e.altKey !== want.alt) return false;
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const map: Record<string, string> = { Left: 'ArrowLeft', Right: 'ArrowRight', Delete: 'Delete' };
  return k === (map[key] ?? key);
}
