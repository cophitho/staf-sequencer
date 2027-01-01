// Editor-panes lane registrations (Tasks 43-47): Step Settings, Variables, Workspace, Windows, Find
// Results, Station Globals, Types, Sequence Hierarchy, and the Find, Rename and options dialogs.
import '../dialogs/editor.css';
import { mountDialogHost } from '../dialogs/host';
import { installEditorPreview } from '../settings/preview';
import { StepSettingsPane } from '../settings/StepSettingsPane';
import { TypesWindow } from '../types/TypesWindow';
import { startStationMirror } from '../variables/stationStore';
import { StationGlobalsWindow, VariablesPane } from '../variables/VariablesPane';
import { openEditPaths } from '../find/EditPaths';
import { openFindInFiles, openFindReplace } from '../find/FindDialogs';
import { FindResults1, FindResults2 } from '../find/FindResultsPane';
import { step, useFind } from '../find/findStore';
import { openAdapterConfiguration, openDebugOptions, openExternalViewers, openFileFormatOptions, openSequenceEditorOptions } from '../dialogs/EditorOptions';
import { openAdditionalResults } from '../dialogs/AdditionalResultsDialog';
import { openCreateEnumTypeDialog } from '../dialogs/CreateEnumTypeDialog';
import { openDataLinkSqlBuilder } from '../dialogs/DataLinkSqlDialog';
import { openExamplesDialog } from '../dialogs/ExamplesDialog';
import { openFeatureCallsDialog } from '../dialogs/FeatureCallsDialog';
import { openSequenceFileProperties, openSequencePropertiesFull } from '../dialogs/FileProperties';
import { openFrameworkWizard } from '../dialogs/FrameworkWizardDialog';
import { openImportExportProperties } from '../dialogs/ImportExportProperties';
import { openIoConfigDialog } from '../dialogs/IoConfigDialog';
import { openMcpServerDialog } from '../dialogs/McpServerDialog';
import { openModelOptions } from '../dialogs/ModelOptionsDialog';
import { openPluginCreator } from '../dialogs/PluginCreatorDialog';
import { openPrototypeDiff } from '../dialogs/PrototypeDiffDialog';
import { openQuickDrop } from '../dialogs/QuickDrop';
import { openSequenceFileCallbacks } from '../dialogs/SequenceFileCallbacks';
import { openSmartRename } from '../dialogs/SmartRename';
import { openStationConfigTransfer } from '../dialogs/StationConfigTransfer';
import { openStationOptions } from '../dialogs/StationOptions';
import { openStepColumnsDialog } from '../dialogs/StepColumnsDialog';
import { openStepTypeProperties } from '../dialogs/StepTypePropertiesDialog';
import { openTestDistributionDialog } from '../dialogs/TestDistributionDialog';
import { openTypeConflictResolver } from '../dialogs/TypeConflictDialog';
import { openWebMonitorDialog } from '../dialogs/WebMonitorDialog';
import { useUniqueIdsInFile } from '../dialogs/UseUniqueIds';
import { HierarchyWindow } from '../hierarchy/HierarchyWindow';
import { TraceReplayPanel } from '../run/TraceReplayPanel';
import { SpcPanel } from '../station/SpcPanel';
import { WindowsPane } from '../workspace/WindowsPane';
import { addCurrentFileToWorkspace, closeWorkspace, newWorkspace, useWorkspace, WorkspacePane } from '../workspace/WorkspacePane';
import { replaceCustomFeatureCalls } from '../../shared/steps/feature-calls';
import { useDocs } from '../store/docs';
import { hasCommand, registerCommand, registerPanel } from './registry';

/** Shows a registered pane through the docking shell (lazy: the shell imports this module). */
export function showPanel(id: string): void {
  void import('../shell/dock').then((m) => m.dock.openPanel(id)).catch(() => undefined);
}

registerPanel({ id: 'editor.stepSettings', title: 'Step Settings', area: 'bottom', mode: 'both', openIn: ['edit'], component: StepSettingsPane, order: 10, initiallyOpen: true, icon: 'paneStepSettings', command: 'view.stepSettings' });
registerPanel({ id: 'editor.variables', title: 'Variables', area: 'right', mode: 'both', component: VariablesPane, order: 20, initiallyOpen: true, icon: 'paneVariables', command: 'view.variables' });
registerPanel({ id: 'editor.stationGlobals', title: 'Station Globals', area: 'window', mode: 'both', component: StationGlobalsWindow, order: 60, icon: 'stationGlobals', command: 'view.stationGlobals' });
registerPanel({ id: 'editor.types', title: 'Types', area: 'window', mode: 'edit', component: TypesWindow, order: 61, icon: 'types', command: 'view.types' });
registerPanel({ id: 'editor.workspace', title: 'Workspace', area: 'left', mode: 'edit', component: WorkspacePane, order: 30, icon: 'paneWorkspace', command: 'view.workspace' });
registerPanel({ id: 'editor.windows', title: 'Windows', area: 'left', mode: 'both', component: WindowsPane, order: 31, icon: 'paneWindows', command: 'view.windows', openIn: ['run'] });
registerPanel({ id: 'editor.hierarchy', title: 'Sequence Hierarchy', area: 'window', mode: 'edit', component: HierarchyWindow, order: 62, icon: 'paneHierarchy', command: 'view.displayFileHierarchy' });
registerPanel({ id: 'tools.spcAnalytics', title: 'SPC & Yield Analytics', area: 'window', mode: 'both', component: SpcPanel, order: 84, icon: 'profiler' });
registerPanel({ id: 'tools.traceReplay', title: 'Time-Travel Trace & Golden Diff', area: 'window', mode: 'both', component: TraceReplayPanel, order: 85, icon: 'stepSequenceCall' });

registerPanel({ id: 'editor.findResults1', title: 'Find Results 1', area: 'bottom', mode: 'both', component: FindResults1, order: 40, icon: 'paneFindResults', command: 'view.findResults1' });
registerPanel({ id: 'editor.findResults2', title: 'Find Results 2', area: 'bottom', mode: 'both', component: FindResults2, order: 41, icon: 'paneFindResults', command: 'view.findResults2' });

const noResults = () => (useFind.getState().sets[useFind.getState().active].hits.length ? true : 'Find something first.');
registerCommand('edit.findReplace', () => openFindReplace());
registerCommand('edit.findReplaceInFiles', () => openFindInFiles());
registerCommand('edit.findNext', () => { step(useFind.getState().active, 1); }, noResults);
registerCommand('edit.findPrevious', () => { step(useFind.getState().active, -1); }, noResults);
// Not in the shell's menu model yet (reported): Edit Paths for the current file, and in all open files.
registerCommand('edit.paths', () => openEditPaths(useDocs.getState().selection.docId ?? undefined), () => (useDocs.getState().selection.docId ? true : 'Open a sequence file first.'));
registerCommand('edit.pathsInFiles', () => openEditPaths());
// Smart Rename of the selected step (one) or the current sequence; variables use the Variables pane menu.
registerCommand('edit.smartRename', async () => {
  const { selection: sel, docs } = useDocs.getState();
  if (!sel.docId) return;
  const seq = docs[sel.docId]?.sequences.find((x) => x.name === sel.sequence);
  const stepDoc = sel.stepIds.length === 1 && seq ? [...seq.setup, ...seq.main, ...seq.cleanup].find((x) => x.id === sel.stepIds[0]) : undefined;
  if (stepDoc) await openSmartRename({ kind: 'step', docId: sel.docId, stepId: stepDoc.id, name: stepDoc.name });
  else if (seq) await openSmartRename({ kind: 'sequence', docId: sel.docId, name: seq.name });
}, () => (useDocs.getState().selection.sequence ? true : 'Select a step or sequence first.'));
registerCommand('edit.useUniqueIds', () => { const d = useDocs.getState().selection.docId; if (d) void useUniqueIdsInFile(d); }, () => (useDocs.getState().selection.docId ? true : 'Open a sequence file first.'));
// Configure menu and the options dialog boxes (Task 47).
const hasDoc = () => (useDocs.getState().selection.docId ? true : 'Open a sequence file first.');
registerCommand('configure.stationOptions', async () => { await openStationOptions(); });
registerCommand('configure.searchDirectories', async () => { await openStationOptions('searchDirectories'); });
registerCommand('configure.sequenceEditorOptions', () => openSequenceEditorOptions());
registerCommand('configure.externalViewers', () => openExternalViewers());
registerCommand('configure.adapters', () => openAdapterConfiguration());
registerCommand('configure.modelOptions', async () => { await openModelOptions(); });
registerCommand('configure.ioConfiguration', () => openIoConfigDialog());
registerCommand('configure.additionalResults', () => openAdditionalResults(), () => (useDocs.getState().selection.stepIds.length ? true : 'Select a step first.'));
registerCommand('view.quickDrop', () => openQuickDrop());
registerCommand('file.importExportStationConfig', () => openStationConfigTransfer());
registerCommand('tools.importExportProperties', () => openImportExportProperties(), hasDoc);
registerCommand('tools.resolveTypeConflicts', () => openTypeConflictResolver(), hasDoc);
registerCommand('tools.resolvePrototypeDiff', () => openPrototypeDiff(), () => (useDocs.getState().selection.stepIds.length ? true : 'Select a step first.'));
registerCommand('tools.dataLinkSqlBuilder', async () => { await openDataLinkSqlBuilder(); });
registerCommand('tools.stepTypeProperties', () => openStepTypeProperties());
registerCommand('tools.createEnumType', () => openCreateEnumTypeDialog(), hasDoc);
registerCommand('view.stepColumns', () => openStepColumnsDialog());
registerCommand('tools.spcAnalytics', () => showPanel('tools.spcAnalytics'));
registerCommand('tools.traceReplay', () => showPanel('tools.traceReplay'));
registerCommand('tools.featureCalls', () => openFeatureCallsDialog());
registerCommand('tools.createPlugin', () => openPluginCreator());
registerCommand('tools.newFrameworkProject', () => openFrameworkWizard());
registerCommand('file.newFrameworkProject', () => openFrameworkWizard());
registerCommand('tools.buildDistribution', () => openTestDistributionDialog());
registerCommand('tools.webMonitor', () => openWebMonitorDialog());
registerCommand('tools.mcpServer', () => openMcpServerDialog());
registerCommand('help.findExamples', () => openExamplesDialog());
registerCommand('edit.sequenceFileProperties', () => openSequenceFileProperties(), hasDoc);
registerCommand('edit.sequenceFileCallbacks', () => openSequenceFileCallbacks(), hasDoc);
// Not in the shell's menu model yet (reported): Debug Options, File Format Options, full Sequence Properties.
registerCommand('configure.debugOptions', () => openDebugOptions());
registerCommand('edit.fileFormatOptions', () => { const s = useDocs.getState(); return openFileFormatOptions(s.selection.docId ? s.infos[s.selection.docId]?.path : null); });
registerCommand('edit.sequencePropertiesFull', () => openSequencePropertiesFull(), () => (useDocs.getState().selection.sequence ? true : 'No sequence is selected.'));
// The steps lane owns the basic Sequence Properties dialog; fill the command only when it is absent.
if (!hasCommand('edit.sequenceProperties')) registerCommand('edit.sequenceProperties', () => openSequencePropertiesFull(), () => (useDocs.getState().selection.sequence ? true : 'No sequence is selected.'));
registerCommand('view.callGraph', () => showPanel('editor.hierarchy'));
registerCommand('file.newWorkspaceFile', async () => { await newWorkspace(); showPanel('editor.workspace'); });
registerCommand('file.closeWorkspace', () => closeWorkspace(), () => (useWorkspace.getState().doc ? true : 'No workspace is open.'));
registerCommand('file.addToWorkspace', async () => {
  const s = useDocs.getState();
  await addCurrentFileToWorkspace(s.selection.docId ? s.infos[s.selection.docId]?.path : null);
  showPanel('editor.workspace');
});

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  mountDialogHost();
  startStationMirror();
  installEditorPreview();
  void window.sq?.editor?.featureCalls?.list?.()
    .then((defs) => { if (Array.isArray(defs)) replaceCustomFeatureCalls(defs); })
    .catch(() => undefined);
}
