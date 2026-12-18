// The 37px toolbar: customizable buttons, Execution & Process Model control strip, and AI Agent button.
import { COMMANDS, formatAccel } from '../../shared/commands';
import { useCurrent, useDocs } from '../store/docs';
import { useRun } from '../run/store';
import { saveStationOptions, useStation } from '../variables/stationStore';
import { cmdStatus, invoke } from './commandState';
import { dock } from './dock';
import { Icon } from './icons';
import { showContextMenu, type MenuItem } from './overlays';
import { notify, useShell } from './store';
import { openCustomize } from './Customize';
import agentMark24 from '../agent/mark-24.png';
import agentMark48 from '../agent/mark-48.png';

const base = (p: string) => (p.split(/[\\/]/).pop() ?? p).replace(/\.seq$/i, '');

export function Toolbar() {
  const toolbar = useShell((s) => s.toolbar);
  const platform = useShell((s) => s.platform);
  const locked = useShell((s) => s.lock.toolbars);
  const stationModel = useShell((s) => s.stationModel);
  const activeModel = useStation((s) => s.activeModel);
  const { doc, seq } = useCurrent();
  // Re-render on any document, shell or run state change so enabled states stay current.
  useDocs((s) => s);
  useShell((s) => s);
  const activeRun = useRun((s) => (s.active ? s.execs[s.active] : undefined));
  const running = !!activeRun && activeRun.state !== 'Completed';
  const paused = activeRun?.state === 'Paused';

  const modelLabel = !doc
    ? base(stationModel || 'Sequential')
    : doc.modelOption.kind === 'none'
      ? 'No Model'
      : doc.modelOption.kind === 'file' && doc.modelOption.path
        ? base(doc.modelOption.path)
        : activeModel?.displayName || base(stationModel || 'Sequential');
  const noModel = doc?.modelOption.kind === 'none';

  const testUuts = cmdStatus('execute.testUuts');
  const singlePass = cmdStatus('execute.singlePass');
  const runSeq = cmdStatus('execute.runSequence');
  const tracing = cmdStatus('execute.tracingEnabled');

  const execEps = activeModel?.executionEntryPoints.filter((e) => !e.hidden) ?? [];
  const primaryEp = execEps[0];

  const openModelFile = async () => {
    const path = doc?.modelOption.kind === 'file' ? doc.modelOption.path : undefined;
    const r = await window.sq?.editor?.openModelFile?.(path);
    if (r?.error) notify(r.error);
  };

  const switchStationModel = (modelFile: string) => {
    const opts = useStation.getState().options;
    void saveStationOptions({ ...opts, model: { ...opts.model, stationModel: modelFile } }).then((err) => {
      if (err) notify(err);
      else notify(`Station Process Model set to ${base(modelFile)}.`);
    });
  };

  const browseStationModel = async () => {
    const picked = await window.sq?.editor?.pickFiles?.({ title: 'Select Process Model File', extensions: ['seq'] });
    if (picked?.[0]) switchStationModel(picked[0]);
  };

  const openModelMenu = (e: React.MouseEvent) => {
    const cfgEps = activeModel?.configurationEntryPoints.filter((ep) => !ep.hidden && ep.name !== 'Configure Model Options' && ep.name !== 'Configure Result Processing') ?? [];
    const curLower = (stationModel || 'SequentialModel.seq').toLowerCase();
    const items: MenuItem[] = [
      {
        label: 'Switch Station Process Model',
        icon: 'sequenceFile',
        items: [
          { label: 'Sequential Model', checked: curLower.endsWith('sequentialmodel.seq'), onClick: () => switchStationModel('SequentialModel.seq') },
          { label: 'Parallel Model', checked: curLower.endsWith('parallelmodel.seq'), onClick: () => switchStationModel('ParallelModel.seq') },
          { label: 'Batch Model', checked: curLower.endsWith('batchmodel.seq'), onClick: () => switchStationModel('BatchModel.seq') },
          'separator',
          { label: 'Browse Custom Model (.seq)...', onClick: () => void browseStationModel() },
        ],
      },
      'separator',
      { label: 'Model Options...', icon: 'gear', onClick: () => invoke('configure.modelOptions') },
      { label: 'Result Processing...', icon: 'paneReport', onClick: () => invoke('configure.resultProcessing') },
      ...cfgEps.map((ep): MenuItem => ({
        label: ep.label,
        icon: 'gear',
        disabled: doc ? false : 'Open a sequence file first.',
        onClick: () => { void import('../run/commands').then((m) => m.startCurrent(ep.name)); },
      })),
      'separator',
      { label: 'Open Process Model in Editor', icon: 'sequenceFile', disabled: noModel ? 'This file uses no model.' : false, onClick: () => void openModelFile() },
      { label: 'Station Model Settings...', icon: 'gear', onClick: () => invoke('configure.stationOptions') },
    ];
    showContextMenu(e, items);
  };

  const openEntryMenu = (e: React.MouseEvent) => {
    const epItems: MenuItem[] = execEps.length
      ? execEps.map((ep): MenuItem => ({
          label: ep.label,
          icon: 'run',
          disabled: doc ? false : 'Open a sequence file first.',
          onClick: () => { void import('../run/commands').then((m) => m.startCurrent(ep.name)); },
        }))
      : [
          { label: 'Test UUTs', icon: 'run', disabled: testUuts.enabled ? false : testUuts.reason, onClick: () => invoke('execute.testUuts') },
          { label: 'Single Pass', icon: 'run', disabled: singlePass.enabled ? false : singlePass.reason, onClick: () => invoke('execute.singlePass') },
        ];
    showContextMenu(e, [
      ...epItems,
      'separator',
      { label: `Run ${seq?.name ?? 'MainSequence'}`, icon: 'run', disabled: runSeq.enabled ? false : runSeq.reason, onClick: () => invoke('execute.runSequence') },
    ]);
  };

  const runPrimary = () => {
    if (noModel || !primaryEp) {
      invoke(testUuts.enabled && !noModel ? 'execute.testUuts' : 'execute.runSequence');
      return;
    }
    if (primaryEp.name === 'Test UUTs') invoke('execute.testUuts');
    else if (primaryEp.name === 'Single Pass') invoke('execute.singlePass');
    else void import('../run/commands').then((m) => m.startCurrent(primaryEp.name));
  };

  return (
    <div
      className="sq-toolbar"
      role="toolbar"
      data-testid="sq-toolbar"
      data-parity="toolbar"
      onContextMenu={(e) => showContextMenu(e, [{ label: 'Customize...', disabled: locked ? 'Toolbars are locked.' : false, onClick: () => openCustomize('toolbar') }])}
    >
      {toolbar.map((id, i) => {
        if (id === '|') return <span key={`sep${i}`} className="sq-toolbar-sep" />;
        const def = COMMANDS[id];
        if (!def) return null;
        const st = cmdStatus(id);
        const accel = formatAccel(def.accel, platform);
        const tip = st.enabled ? `${def.tip ?? def.label.replace(/\.\.\.$/, '')}${accel ? ` (${accel})` : ''}` : `${def.tip ?? def.label.replace(/\.\.\.$/, '')}: ${st.reason}`;
        return (
          <button
            key={`${id}${i}`}
            type="button"
            className={st.checked ? 'sq-tool is-checked' : 'sq-tool'}
            data-testid={`sq-tool-${id}`}
            aria-disabled={!st.enabled}
            title={tip}
            onClick={() => invoke(id)}
          >
            <Icon name={def.icon ?? 'dot'} mono={!st.enabled} className={st.enabled ? undefined : 'is-disabled'} />
          </button>
        );
      })}

      <span className="sq-toolbar-sep" />

      <div className="sq-execbar" data-testid="sq-execbar">
        <button
          type="button"
          className="sq-model-pill"
          title="Process Model options and configuration"
          data-testid="sq-toolbar-model"
          onClick={openModelMenu}
        >
          <span className={`sq-model-pill-dot${noModel ? ' is-none' : ''}`} />
          <span>{modelLabel}</span>
          <Icon name="caretDown" size={10} />
        </button>

        <div className="sq-run-split">
          <button
            type="button"
            className="sq-run-main"
            disabled={(!testUuts.enabled && !runSeq.enabled) || !doc}
            title={noModel ? 'Run Sequence' : `${primaryEp?.label ?? 'Test UUTs'} (Ctrl+F5)`}
            data-testid="sq-toolbar-run-uut"
            onClick={runPrimary}
          >
            <Icon name="run" size={12} />
            <span>{noModel ? 'Run' : (primaryEp?.label ?? 'Test UUTs')}</span>
          </button>
          <button
            type="button"
            className="sq-run-drop"
            disabled={!doc}
            title="Choose Entry Point or Sequence to run"
            data-testid="sq-toolbar-run-menu"
            onClick={openEntryMenu}
          >
            <Icon name="caretDown" size={10} />
          </button>
        </div>

        <button
          type="button"
          className="sq-exec-btn"
          disabled={!singlePass.enabled || noModel}
          title={noModel ? 'File uses no process model.' : singlePass.enabled ? 'Single Pass' : singlePass.reason}
          data-testid="sq-toolbar-single-pass"
          onClick={() => invoke('execute.singlePass')}
        >
          <Icon name="run" size={12} />
          <span>Single Pass</span>
        </button>

        {running ? (
          <>
            <button
              type="button"
              className="sq-exec-btn"
              title={paused ? 'Resume (F5)' : 'Break'}
              onClick={() => invoke(paused ? 'debug.resume' : 'debug.break')}
            >
              <Icon name={paused ? 'run' : 'pause'} size={12} />
              <span>{paused ? 'Resume' : 'Break'}</span>
            </button>
            {paused ? (
              <>
                <button type="button" className="sq-tool" title="Step Over (F10)" onClick={() => invoke('debug.stepOver')}><Icon name="stepOver" size={14} /></button>
                <button type="button" className="sq-tool" title="Step Into (F8)" onClick={() => invoke('debug.stepInto')}><Icon name="stepInto" size={14} /></button>
                <button type="button" className="sq-tool" title="Step Out (Shift+F8)" onClick={() => invoke('debug.stepOut')}><Icon name="stepOut" size={14} /></button>
              </>
            ) : null}
            <button type="button" className="sq-tool" title="Terminate Execution" onClick={() => invoke('debug.terminate')}><Icon name="stop" size={14} /></button>
          </>
        ) : null}

        <button
          type="button"
          className={`sq-exec-btn${tracing.checked ? ' is-active' : ''}`}
          title="Toggle Execution Tracing"
          data-testid="sq-toolbar-tracing"
          onClick={() => invoke('execute.tracingEnabled')}
        >
          <span>Trace</span>
        </button>
      </div>

      <span className="sq-toolbar-fill" />
      {useShell.getState().mode === 'run' ? (
        <button
          type="button"
          className="sq-exec-btn"
          data-testid="sq-toolbar-return-edit"
          title="Return to Edit Mode (restores Step Settings, Sequences, and Palette)"
          onClick={() => dock.setMode('edit')}
        >
          <Icon name="paneStepSettings" size={13} />
          <span>Edit Mode</span>
        </button>
      ) : (useShell.getState().closed.edit.includes('editor.stepSettings') || useShell.getState().hidden.edit.some((h) => h.id === 'editor.stepSettings')) ? (
        <button
          type="button"
          className="sq-exec-btn"
          data-testid="sq-toolbar-step-settings"
          title="Show Step Settings / Properties pane"
          onClick={() => dock.openPanel('editor.stepSettings')}
        >
          <Icon name="paneStepSettings" size={13} />
          <span>Step Settings</span>
        </button>
      ) : null}
      <button
        type="button"
        className="sq-tool-agent"
        data-testid="sq-tool-agent"
        title="AI Agent: build, run and change tests by asking"
        onClick={() => invoke('view.testflowAgent')}
      >
        <img src={agentMark24} srcSet={`${agentMark24} 1x, ${agentMark48} 2x`} width={16} height={16} alt="" />
        <span>AI Agent</span>
      </button>
    </div>
  );
}
