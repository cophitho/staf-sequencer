// Step Settings pane (Task 43): "Step Settings for <step>", then Module | <type tabs> |
// Properties. Edits go through window.sq.doc.apply; the pane is read-only while a run locks the file.
import { useEffect, useState } from 'react';
import { resolve } from '../../shared/model/property';
import { Empty, PaneTitle, Tabs } from '../dialogs/ui';
import { applyOps, useEditStatus } from './edit';
import { EditTabBody } from './EditTabs';
import { ModuleEditor } from './ModuleEditor';
import { PropertiesTab, type PanelId } from './PropertiesPanels';
import { useCur, useExprScope, useOpenFiles, useSelectedSteps } from './scope';
import { changeAdapterOp, emptyModule } from './stepOps';
import { tabsFor } from './tabs';

export function StepSettingsPane() {
  const { docId, doc, seq, info } = useCur();
  const selected = useSelectedSteps();
  const files = useOpenFiles();
  const scope = useExprScope();
  const error = useEditStatus((s) => s.error);
  const [tab, setTab] = useState('module');
  const [panel, setPanel] = useState<PanelId>('general');

  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<{ panel: PanelId }>).detail?.panel;
      if (id) { setTab('properties'); setPanel(id); }
    };
    window.addEventListener('sq:step-settings-panel', on);
    return () => window.removeEventListener('sq:step-settings-panel', on);
  }, []);

  if (!doc || !seq || !docId || selected.length === 0)
    return <div className="sqe-pane" data-testid="step-settings"><PaneTitle>Step Settings</PaneTitle><Empty>There are no steps selected.</Empty></div>;
  if (selected.length > 1)
    return <div className="sqe-pane" data-testid="step-settings"><PaneTitle>Step Settings</PaneTitle><Empty>{selected.length} steps are selected. Select one step to edit its settings.</Empty></div>;

  const step = selected[0].step;
  const t = tabsFor(step);
  const tabs = [
    ...(t.module ? [{ id: 'module', label: 'Module' }] : []),
    ...t.edit.map((e) => ({ id: e.id, label: e.label })),
    { id: 'properties', label: 'Properties' },
  ];
  const active = tabs.some((x) => x.id === tab) ? tab : tabs[0].id;
  const disabled = !!info?.locked;
  const self = { doc, path: info?.path ?? null };
  const editTab = t.edit.find((e) => e.id === active);

  return (
    <div className="sqe-pane" data-testid="step-settings">
      <PaneTitle>Step Settings for {step.name}</PaneTitle>
      <Tabs tabs={tabs} active={active} onChange={setTab} />
      {disabled ? <div className="sqe-banner" role="status">This file is running. Stop the run to edit it.</div> : null}
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}
      <div className="sqe-pane-body">
        {active === 'module' ? (
          <ModuleEditor
            adapter={step.adapter}
            module={step.module ?? emptyModule(step.adapter)}
            onChange={(m) => void applyOps(docId, [{ op: 'setModule', stepId: step.id, adapter: step.adapter, module: m }], `Edit module of ${step.name}`)}
            onAdapter={t.info?.fixedAdapter ? undefined : (a) => void applyOps(docId, [changeAdapterOp(step, a)], 'Change adapter')}
            self={self}
            openFiles={files}
            hasInBuf={!!resolve(step.props, 'InBuf')}
            disabled={disabled}
          />
        ) : null}
        {editTab ? <EditTabBody docId={docId} step={step} tab={editTab} flow={t.flow} seq={seq} disabled={disabled} /> : null}
        {active === 'properties' ? <PropertiesTab docId={docId} step={step} seq={seq} scope={scope} disabled={disabled} panel={panel} onPanel={setPanel} /> : null}
      </div>
    </div>
  );
}
