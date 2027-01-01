// Step Settings pane (Task 43): compact header, adapter-badged Module tab with right-aligned
// Adapter selector, and clean full-bleed Module | <type tabs> | Properties body.
import { useEffect, useState } from 'react';
import { resolve } from '../../shared/model/property';
import { Empty, PaneTitle, Select, Tabs } from '../dialogs/ui';
import { ADAPTERS } from './adapters';
import { applyOps, useEditStatus } from './edit';
import { EditTabBody } from './EditTabs';
import { ModuleEditor } from './ModuleEditor';
import { PropertiesTab, type PanelId } from './PropertiesPanels';
import { useCur, useExprScope, useOpenFiles, useSelectedSteps } from './scope';
import { changeAdapterOp, emptyModule } from './stepOps';
import { tabsFor } from './tabs';

function moduleTabLabel(adapter: string): string {
  switch (adapter) {
    case 'DotNet': return '.N Module';
    case 'Python': return 'Py Module';
    case 'DLL':
    case 'CVI': return 'C Module';
    case 'LabVIEW': return 'LV Module';
    case 'ActiveX': return 'COM Module';
    case 'Sequence': return 'Seq Module';
    case 'SCPI': return 'SCPI Module';
    case 'Executable': return 'EXE Module';
    default: return 'Module';
  }
}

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
    ...(t.module ? [{ id: 'module', label: moduleTabLabel(step.adapter) }] : []),
    ...t.edit.map((e) => ({ id: e.id, label: e.label })),
    { id: 'properties', label: 'Properties' },
  ];
  const active = tabs.some((x) => x.id === tab) ? tab : tabs[0].id;
  const disabled = !!info?.locked;
  const self = { doc, path: info?.path ?? null };
  const editTab = t.edit.find((e) => e.id === active);
  const showTabAdapter = active === 'module' && !t.info?.fixedAdapter;

  return (
    <div className="sqe-pane" data-testid="step-settings">
      <div className="sqe-pane-title is-compact">
        <span className="sqe-pane-title-text">Step Settings for {step.name}</span>
      </div>
      <div className="sqe-tabs-bar">
        <Tabs tabs={tabs} active={active} onChange={setTab} />
        {showTabAdapter ? (
          <span className="sqe-tabs-adapter">
            <span className="sqe-tabs-adapter-label">Adapter:</span>
            <Select
              value={step.adapter}
              options={ADAPTERS.map((a) => ({ value: a.id, label: a.label }))}
              onChange={(a) => void applyOps(docId, [changeAdapterOp(step, a)], 'Change adapter')}
              disabled={disabled}
              ariaLabel="Adapter"
            />
          </span>
        ) : null}
      </div>
      {disabled ? <div className="sqe-banner" role="status">This file is running. Stop the run to edit it.</div> : null}
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}
      <div className="sqe-pane-body is-compact">
        {active === 'module' ? (
          <ModuleEditor
            adapter={step.adapter}
            module={step.module ?? emptyModule(step.adapter)}
            onChange={(m) => void applyOps(docId, [{ op: 'setModule', stepId: step.id, adapter: step.adapter, module: m }], `Edit module of ${step.name}`)}
            onAdapter={t.info?.fixedAdapter ? undefined : (a) => void applyOps(docId, [changeAdapterOp(step, a)], 'Change adapter')}
            hideAdapterRow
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
