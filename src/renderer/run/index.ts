// Run lane registrations (Task 48): the Execution window (centre, run mode) and the run panes. Also loads
// the report lane's panels and dialogs (src/renderer/report).
import { registerCommand, registerPanel } from '../panels/registry';
import '../report/index';
import { dock } from '../shell/dock';
import { useShell } from '../shell/store';
import { loadDebugSettings, registerRunCommands, showExecutionWindow } from './commands';
import { installQuitGuard, installRunDialogs } from './dialogs';
import { ExecutionPanel } from './ExecutionPanel';
import { AnalysisResultsPane, CallStackPane, OutputPane, ThreadsPane, WatchPane } from './panes';
import { ProfilerWindow } from './ProfilerWindow';
import { installBridge, onRunEvent } from './store';

registerPanel({ id: 'run.execution', title: 'Execution', area: 'center', mode: 'run', component: ExecutionPanel, order: 10, initiallyOpen: true, icon: 'paneExecution', command: 'view.executionSteps' });
registerPanel({ id: 'run.callStack', title: 'Call Stack', area: 'bottom', mode: 'run', component: CallStackPane, order: 10, initiallyOpen: true, group: 'stack', icon: 'paneCallStack', command: 'view.callStack' });
registerPanel({ id: 'run.threads', title: 'Threads', area: 'bottom', mode: 'run', component: ThreadsPane, order: 20, initiallyOpen: true, group: 'stack', defaultActive: true, icon: 'paneThreads', command: 'view.threads' });
registerPanel({ id: 'run.watch', title: 'Watch View', area: 'bottom', mode: 'run', component: WatchPane, order: 30, initiallyOpen: true, group: 'watch', icon: 'paneWatch', command: 'view.watchView' });
registerPanel({ id: 'run.output', title: 'Output', area: 'bottom', mode: 'both', component: OutputPane, order: 40, initiallyOpen: true, group: 'watch', icon: 'paneOutput', command: 'view.output' });
registerPanel({ id: 'run.analysisResults', title: 'Analysis Results', area: 'bottom', mode: 'both', component: AnalysisResultsPane, order: 50, group: 'watch', icon: 'paneAnalysisResults', command: 'view.analysisResults' });
registerPanel({ id: 'run.profiler', title: 'Execution Profiler', area: 'window', mode: 'both', component: ProfilerWindow, order: 82, icon: 'profiler' });
registerCommand('tools.profileExecution', () => dock.openPanel('run.profiler'));

registerRunCommands();
if (typeof window !== 'undefined' && window.sq) {
  installBridge();
  // Like TestStand, a new execution opens its Execution window (runs started by the agent or an API too).
  onRunEvent((e) => { if (e.t === 'executionStarted' && !e.parentId) showExecutionWindow(); });
  installRunDialogs();
  installQuitGuard();
  // Breakpoints and watches persist in shell settings, loaded once the shell is ready.
  if (useShell.getState().ready) loadDebugSettings();
  else { const off = useShell.subscribe((s) => { if (s.ready) { off(); loadDebugSettings(); } }); }
}
