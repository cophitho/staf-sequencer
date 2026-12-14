// The Simple Operator Interface (Task 54, plan A10): login, open, one button per model entry point, the step
// list, the verdict banner, the serial-number prompt and reports. Nothing else, so an operator cannot get lost.
import { canNow, useUsers } from '../../users/store';
import { Icon } from './Icon';
import { LoginHost, MessageLine, PopupDialog, RuntimeErrorDialog, SerialPrompt, VerdictBanner } from './Common';
import { Wc } from './Wc';
import { activeFile, control, execute, logout, openFile, selectFile, t, toggleTheme, useOi } from './store';

export function SimpleOI() {
  const file = useOi(activeFile);
  const files = useOi((s) => s.files);
  const steps = useOi((s) => s.steps);
  const strings = useOi((s) => s.strings);
  const status = useOi((s) => s.status);
  const engine = useOi((s) => s.engine);
  const showReport = useOi((s) => s.showReport);
  const executions = useOi((s) => s.executions);
  const user = useUsers((s) => s.state?.user);
  useUsers((s) => s.state?.privileges);
  // The latest execution of the open file drives the step list and the banner.
  const exec = [...executions].reverse().find((e) => e.fileId === file?.fileId) ?? null;
  const running = !!exec && exec.state !== 'Completed';
  return (
    <div className="oi-root simple" data-testid="oi-simple">
      <header className="oi-top">
        <div className="oi-top-left">
          <span className="oi-title">Test Sequencer</span>
          <span className="oi-divider" />
          <button className="oi-btn outline" disabled={!user || running} onClick={() => void openFile()}><Icon name="folder" /><span className="lbl">{t('OPEN_FILE', 'Open File')}</span></button>
          {files.length > 1
            ? <select className="oi-select" value={file?.fileId ?? ''} onChange={(e) => void selectFile(e.target.value)}>{files.map((f) => <option key={f.fileId} value={f.fileId}>{f.name}</option>)}</select>
            : <span className="oi-chip"><Icon name="lines" /><span>{file?.name ?? t('NO_FILE', 'No sequence file is open currently')}</span></span>}
        </div>
        <div className="oi-top-right">
          {user ? <>
            <span className="oi-user"><Icon name="user" /><span className="name">{user.loginName}</span></span>
            <button className="oi-btn ghost" data-testid="logout" aria-label={t('LOGOUT', 'Logout')} onClick={() => void logout()}><Icon name="logout" /><span className="lbl">{t('LOGOUT', 'Logout')}</span></button>
          </> : <button className="oi-btn outline" data-testid="login" onClick={() => useOi.setState({ loginOpen: true })}><Icon name="login" /><span>{t('LOGIN', 'Login')}</span></button>}
          <button className="oi-btn ghost" aria-label={t('TOGGLE_THEME', 'Toggle Theme')} onClick={toggleTheme}><Icon name="theme" /></button>
        </div>
      </header>
      <MessageLine />
      <div className="oi-entry-row">
        {file?.entryPoints.map((ep) => (
          <button key={ep} className="oi-btn big primary" data-testid={`entry-${ep}`} disabled={running || !canNow('Operate.Execute') || (/single pass/i.test(ep) && !canNow('Debug.SinglePass'))} onClick={() => void execute(ep, 'MainSequence')}>
            <Icon name="play" className="pass" /><span>{ep}</span>
          </button>
        ))}
        {file && !file.entryPoints.length && (
          <button className="oi-btn big primary" disabled={running || !canNow('Debug.RunAnySequence')} onClick={() => void execute(null, 'MainSequence')}><Icon name="play" className="pass" /><span>Run MainSequence</span></button>
        )}
        {running && <button className="oi-btn big outline" disabled={!canNow('Operate.Terminate')} onClick={() => { useOi.setState({ selectedExecId: exec!.executionId }); void control('terminate'); }}><Icon name="stop" className="fail" /><span>{t('TERMINATE', 'Terminate')}</span></button>}
        <span className="oi-spacer" />
        <button className="oi-btn outline" disabled={!exec?.uuts.length} onClick={() => useOi.setState({ showReport: !showReport })}><Icon name="report" /><span className="lbl">{t('REPORTS', 'Reports')}</span></button>
      </div>
      <VerdictBanner exec={exec} />
      <div className="oi-body">
        <section className="oi-main">
          {showReport
            ? <Wc tag="sq-report-view" className="oi-table" props={{ execution: exec, strings }} />
            : exec
              ? <Wc tag="sq-execution-view" className="oi-table" props={{ execution: exec, strings }} />
              : <Wc tag="sq-sequence-view" className="oi-table" props={{ steps, showStatus: false, strings, emptyText: t('NO_FILE', 'No sequence file is open currently') }} />}
        </section>
      </div>
      <Wc tag="sq-status-bar" props={{ status, engine, strings }} />
      <SerialPrompt exec={exec?.waiting ? exec : executions.find((e) => e.waiting) ?? null} />
      <RuntimeErrorDialog exec={exec} />
      <PopupDialog exec={exec} />
      <LoginHost />
    </div>
  );
}
