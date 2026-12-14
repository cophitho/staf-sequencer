// The Full-featured Operator Interface (Task 54), laid out as measured in-5: a top bar with tabs,
// Open/Close File, a status chip, the user, Logout and the theme toggle; a Sequences / Executions side pane
// min(20%, 280px) that becomes a drawer below 600px; the 13-button execution toolbar; the paused overlay
// and the run-time error dialog. Unlike NI's, Logout stays on screen at 480px.
import { useState } from 'react';
import { canNow, useUsers } from '../../users/store';
import { Icon } from './Icon';
import { LoginHost, MessageLine, PopupDialog, RuntimeErrorDialog, SerialPrompt, VerdictBanner, useClock } from './Common';
import { Wc } from './Wc';
import {
  activeFile, closeExecution, closeFile, control, displayText, execute, logout, openFile, selectFile, selectSequence,
  selectedExecution, t, toggleTheme, useOi,
} from './store';

function Btn({ icon, label, onClick, disabled, className, testId }: { icon: string; label: string; onClick: () => void; disabled?: boolean; className?: string; testId?: string }) {
  return (
    <button className={`oi-btn ghost ${className ?? ''}`} title={label} aria-label={label} disabled={disabled} onClick={onClick} data-testid={testId}>
      <Icon name={icon} /><span className="lbl">{label}</span>
    </button>
  );
}

function TopBar() {
  const view = useOi((s) => s.view);
  const executions = useOi((s) => s.executions);
  const file = useOi(activeFile);
  const user = useUsers((s) => s.state?.user);
  useUsers((s) => s.state?.privileges);
  const running = executions.some((e) => e.state !== 'Completed');
  return (
    <header className="oi-top" data-testid="oi-topbar">
      <div className="oi-top-left">
        <button className="oi-btn ghost oi-menu" aria-label={t('MENU', 'Menu')} title={t('MENU', 'Menu')} onClick={() => useOi.setState({ drawerOpen: !useOi.getState().drawerOpen })}><Icon name="menu" /></button>
        <div className="oi-tabs" role="tablist">
          <button role="tab" aria-selected={view === 'sequences'} className={`oi-tab${view === 'sequences' ? ' on' : ''}`} onClick={() => useOi.setState({ view: 'sequences' })}>{t('SEQUENCES', 'Sequences')}</button>
          <button role="tab" aria-selected={view === 'executions'} className={`oi-tab${view === 'executions' ? ' on' : ''}`} onClick={() => useOi.setState({ view: 'executions' })}>{t('EXECUTIONS', 'Executions')}</button>
        </div>
        <Btn icon="folder" label={t('OPEN_FILE', 'Open File')} disabled={!user} onClick={() => void openFile()} />
        <Btn icon="closeFile" label={t('CLOSE_FILE', 'Close File')} disabled={!file} onClick={() => void closeFile()} />
        <span className="oi-divider" />
        <span className="oi-chip" data-testid="top-chip">
          {view === 'executions' ? <><Icon name={running ? 'spinner' : 'lines'} className={running ? 'spin info' : 'info'} /><span>{(t('EXECUTIONS_N', 'Executions (%1)')).replace('%1', String(executions.length))}</span></>
            : <><Icon name="lines" /><span>{file?.name ?? t('SEQUENCE_FILE', 'Sequence File')}</span></>}
        </span>
      </div>
      <div className="oi-top-right">
        {user ? <>
          <span className="oi-user" title={user.fullName || user.loginName}><Icon name="user" /><span className="name">{user.loginName}</span></span>
          <span className="oi-divider" />
          <button className="oi-btn ghost" data-testid="logout" aria-label={t('LOGOUT', 'Logout')} title={t('LOGOUT', 'Logout')} onClick={() => void logout()}><Icon name="logout" /><span className="lbl">{t('LOGOUT', 'Logout')}</span></button>
        </> : <button className="oi-btn outline" data-testid="login" onClick={() => useOi.setState({ loginOpen: true })}><Icon name="login" /><span>{t('LOGIN', 'Login')}</span></button>}
        <button className="oi-btn ghost" aria-label={t('TOGGLE_THEME', 'Toggle Theme')} title={t('TOGGLE_THEME', 'Toggle Theme')} onClick={toggleTheme}><Icon name="theme" /></button>
      </div>
    </header>
  );
}

function SidePane() {
  const view = useOi((s) => s.view);
  const drawer = useOi((s) => s.drawerOpen);
  const file = useOi(activeFile);
  const files = useOi((s) => s.files);
  const seq = useOi((s) => s.activeSequence);
  const executions = useOi((s) => s.executions);
  const sel = useOi((s) => s.selectedExecId);
  const [menu, setMenu] = useState(false);
  return (
    <>
      {drawer && <div className="oi-drawer-scrim" onClick={() => useOi.setState({ drawerOpen: false })} />}
      <aside className={`oi-side${drawer ? ' open' : ''}`} data-testid="side-pane">
        <div className="oi-side-title">
          <h4>{view === 'sequences' ? t('SEQUENCES', 'Sequences') : t('EXECUTIONS', 'Executions')}</h4>
          {view === 'executions' && (
            <span className="oi-menu-wrap">
              <button className="oi-btn ghost" aria-label="More" onClick={() => setMenu(!menu)}>...</button>
              {menu && <div className="oi-popup-menu"><button onClick={() => { setMenu(false); void closeExecution('completed'); }}>{t('CLOSE_COMPLETED', 'Close Completed Executions')}</button></div>}
            </span>
          )}
        </div>
        <div className="oi-tree">
          {view === 'sequences' && files.length > 1 && files.map((f) => <div key={f.fileId} className={`oi-item file${f.fileId === file?.fileId ? ' sel' : ''}`} onClick={() => void selectFile(f.fileId)}>{f.name}</div>)}
          {view === 'sequences' && file?.sequences.map((s) => (
            <div key={s.name} className={`oi-item${s.name === seq ? ' sel' : ''}`} onClick={() => void selectSequence(s.name)}><Icon name="lines" /><span>{s.name}</span></div>
          ))}
          {view === 'executions' && executions.map((e) => (
            <div key={e.executionId} className={`oi-item${e.executionId === sel ? ' sel' : ''}`} data-testid="exec-item" onClick={() => useOi.setState({ selectedExecId: e.executionId, drawerOpen: false })}>
              <Icon name={e.state === 'Completed' ? (e.result === 'Passed' ? 'check' : 'cross') : e.state === 'Paused' ? 'pause' : 'spinner'} className={e.state === 'Completed' ? (e.result === 'Passed' ? 'pass' : 'fail') : e.state === 'Paused' ? 'warn' : 'spin run'} />
              <span title={displayText(e)}>{displayText(e)}</span>
            </div>
          ))}
          {view === 'executions' && !executions.length && <div className="oi-empty-small">{t('NO_EXECUTIONS', 'No executions found')}</div>}
        </div>
      </aside>
    </>
  );
}

function SequencesView() {
  const file = useOi(activeFile);
  const steps = useOi((s) => s.steps);
  const seq = useOi((s) => s.activeSequence);
  const starting = useOi((s) => s.starting);
  const strings = useOi((s) => s.strings);
  const user = useUsers((s) => s.state?.user);
  useUsers((s) => s.state?.privileges);
  const [menu, setMenu] = useState(false);
  if (!file) {
    return (
      <div className="oi-empty">
        <div className="oi-empty-circle"><Icon name="lines" /></div>
        <div>{t('NO_FILE', 'No sequence file is open currently')}</div>
        <button className="oi-btn primary block" disabled={!user} onClick={() => void openFile()}>{t('OPEN_SEQUENCE_FILE', 'Open Sequence File')}</button>
      </div>
    );
  }
  const can = (p: string) => canNow(p);
  const items: { label: string; ep: string | null; seq?: string; ok: boolean }[] = [
    ...file.entryPoints.map((ep) => ({ label: `${ep} (${file.model ?? ''}Model.seq)`, ep, ok: can('Operate.Execute') && (!/single pass/i.test(ep) || can('Debug.SinglePass')) })),
    { label: `Run ${seq}`, ep: null, seq, ok: can('Operate.Execute') && can('Debug.RunAnySequence') },
  ];
  return (
    <section className="oi-main">
      <div className="oi-toolbar seq">
        <input className="oi-filename" readOnly value={file.path ?? file.name} aria-label={t('SEQUENCE_FILE', 'Sequence File')} />
        <span className="oi-menu-wrap">
          <button className="oi-btn execute" aria-label={t('EXECUTE', 'Execute')} title={t('EXECUTE', 'Execute')} data-testid="execute" onClick={() => setMenu(!menu)}><Icon name="play" className="pass" /></button>
          {menu && (
            <div className="oi-popup-menu" role="menu">
              {items.map((i) => <button key={i.label} role="menuitem" disabled={!i.ok} onClick={() => { setMenu(false); void execute(i.ep, i.seq); }}>{i.label}</button>)}
            </div>
          )}
        </span>
        {starting && <span className="oi-chip"><Icon name="spinner" className="spin run" /><span>{t('EXECUTING', 'Executing')}</span></span>}
      </div>
      <Wc tag="sq-sequence-view" className="oi-table" props={{ steps, showStatus: false, strings }} />
    </section>
  );
}

function ExecutionsView() {
  const exec = useOi(selectedExecution);
  const all = useOi((s) => s.executions);
  const strings = useOi((s) => s.strings);
  const showReport = useOi((s) => s.showReport);
  useUsers((s) => s.state?.privileges);
  const clock = useClock(exec);
  if (!all.length) return <div className="oi-empty"><div className="oi-empty-circle"><Icon name="lines" /></div><div>{t('NO_EXECUTIONS', 'No executions found')}</div></div>;
  const done = exec?.state === 'Completed';
  const paused = exec?.state === 'Paused';
  const flow = canNow('Debug.ControlExecFlow');
  const anyRunning = all.some((e) => e.state !== 'Completed');
  const state = !exec ? '' : done ? exec.result ?? 'Completed' : exec.state;
  const stateCls = state === 'Passed' ? 'pass' : ['Failed', 'Error', 'Terminated', 'Aborted'].includes(state) ? 'fail' : state === 'Paused' ? 'warn' : 'run';
  return (
    <section className="oi-main">
      <div className="oi-toolbar exec" role="toolbar" data-testid="exec-toolbar">
        <Btn icon="restart" label={t('RESTART', 'Restart')} className="pass" disabled={!exec || !done || !canNow('Operate.Execute')} onClick={() => void control('restart')} />
        <Btn icon="play" label={t('RESUME', 'Resume')} className="pass" disabled={!exec || !paused || !flow} onClick={() => void control('resume')} />
        <Btn icon="pause" label={t('BREAK', 'Break')} disabled={!exec || done || paused || !flow} onClick={() => void control('break')} />
        <Btn icon="stop" label={t('TERMINATE', 'Terminate')} className="fail" disabled={!exec || done || !canNow('Operate.Terminate')} onClick={() => void control('terminate')} />
        <span className="oi-divider" />
        <Btn icon="stepInto" label={t('STEP_INTO', 'Step Into')} disabled={!paused || !flow} onClick={() => void control('stepInto')} />
        <Btn icon="stepOver" label={t('STEP_OVER', 'Step Over')} disabled={!paused || !flow} onClick={() => void control('stepOver')} />
        <Btn icon="stepOut" label={t('STEP_OUT', 'Step Out')} disabled={!paused || !flow} onClick={() => void control('stepOut')} />
        <span className="oi-divider" />
        <Btn icon="resumeAll" label={t('RESUME_ALL', 'Resume All')} disabled={!all.some((e) => e.state === 'Paused') || !flow} onClick={() => void control('resumeAll')} />
        <Btn icon="breakAll" label={t('BREAK_ALL', 'Break All')} disabled={!anyRunning || !flow} onClick={() => void control('breakAll')} />
        <Btn icon="terminateAll" label={t('TERMINATE_ALL', 'Terminate All')} disabled={!anyRunning || !canNow('Operate.Terminate')} onClick={() => void control('terminateAll')} />
        <span className="oi-spacer" />
        <Btn icon="error" label={t('VIEW_ERRORS', 'View Error(s)')} disabled={!exec?.errors.length} onClick={() => useOi.setState({ showErrors: true })} />
        <Btn icon="report" label={t('VIEW_REPORTS', 'View Report(s)')} disabled={!exec?.uuts.length && !exec?.results} onClick={() => useOi.setState({ showReport: !showReport })} />
        <span className="oi-divider" />
        <span className="oi-chip" title="Elapsed"><Icon name="clock" className="info" /><span data-testid="clock">{clock}</span></span>
        <span className={`oi-chip ${stateCls}`} data-testid="exec-state"><Icon name={stateCls === 'pass' ? 'check' : stateCls === 'fail' ? 'cross' : stateCls === 'warn' ? 'pause' : 'spinner'} className={stateCls === 'run' ? 'spin run' : stateCls} /><span>{t(state.toUpperCase(), state)}</span></span>
        <Btn icon="close" label={t('CLOSE_EXECUTION', 'Close Execution')} disabled={!exec || !done} onClick={() => exec && void closeExecution(exec.executionId)} />
      </div>
      <VerdictBanner exec={exec} />
      {showReport
        ? <Wc tag="sq-report-view" className="oi-table" props={{ execution: exec, strings }} />
        : <Wc tag="sq-execution-view" className="oi-table" props={{ execution: exec, strings }} />}
    </section>
  );
}

export function FullOI() {
  const view = useOi((s) => s.view);
  const exec = useOi(selectedExecution);
  const executions = useOi((s) => s.executions);
  const status = useOi((s) => s.status);
  const engine = useOi((s) => s.engine);
  const strings = useOi((s) => s.strings);
  // Prompts of any execution this station runs must reach the operator, selected or not.
  const waiting = exec?.waiting ? exec : executions.find((e) => e.waiting) ?? exec;
  return (
    <div className="oi-root full" data-testid="oi-full">
      <TopBar />
      <MessageLine />
      <div className="oi-body">
        <SidePane />
        {view === 'sequences' ? <SequencesView /> : <ExecutionsView />}
      </div>
      <Wc tag="sq-status-bar" props={{ status, engine, strings }} />
      <SerialPrompt exec={waiting} />
      <RuntimeErrorDialog exec={waiting} />
      <PopupDialog exec={waiting} />
      <LoginHost />
    </div>
  );
}
