// Report lane registrations (Tasks 49-51): Database Viewer and Offline Results Processing Utility windows,
// Configure > Result Processing, Tools > Database Viewer. Report file paths from the plug-ins are attached
// to their execution so the Report tab can open them.
import { hasCommand, registerCommand, registerPanel } from '../panels/registry';
import { dock } from '../shell/dock';
import { notify } from '../shell/store';
import { DatabaseViewer } from './DatabaseViewer';
import { OfflineUtility } from './OfflineUtility';
import { openResultProcessing } from './ResultProcessingDialog';
import { useRun } from '../run/store';

registerPanel({ id: 'results.databaseViewer', title: 'Database Viewer', area: 'window', mode: 'both', component: DatabaseViewer, order: 80, icon: 'stepDb' });
registerPanel({ id: 'results.offlineUtility', title: 'Offline Results Processing Utility', area: 'window', mode: 'both', component: OfflineUtility, order: 81, icon: 'folder' });

if (!hasCommand('configure.resultProcessing')) registerCommand('configure.resultProcessing', async () => { await openResultProcessing(); });
if (!hasCommand('tools.databaseViewer')) registerCommand('tools.databaseViewer', () => dock.openPanel('results.databaseViewer'));

if (typeof window !== 'undefined' && window.sq?.results) {
  window.sq.results.onOutput((o) => {
    if (o.t === 'error') {
      notify(o.message);
      const execId = (o as { executionId?: string }).executionId;
      useRun.setState((s) => {
        const targetId = (execId && s.execs[execId] ? execId : s.active) ?? undefined;
        if (!targetId || !s.execs[targetId]) return {};
        const e = s.execs[targetId];
        const prev = e.pluginWarnings ?? [];
        if (prev.some((w) => w.message === o.message)) return {};
        return {
          execs: {
            ...s.execs,
            [targetId]: {
              ...e,
              pluginWarnings: [...prev, { instanceId: o.instanceId ?? 'plugin', message: o.message, timestamp: Date.now() }].slice(-10),
            },
          },
        };
      });
      return;
    }
    if (o.t !== 'report' || !o.executionId) return;
    const add = (id: string) => useRun.setState((s) => {
      const e = s.execs[id];
      if (!e || e.reports.some((r) => r.path === o.path)) return {};
      return { execs: { ...s.execs, [id]: { ...e, reports: [...e.reports, { path: o.path, format: o.format }] } } };
    });
    add(o.executionId);
    const parent = useRun.getState().execs[o.executionId]?.parentId;
    if (parent) add(parent);
  });
}
