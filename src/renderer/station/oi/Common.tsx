// Parts both operator interfaces share (Task 54): login, serial-number prompt, verdict banner, run-time error
// dialog, message popup, and the message line.
import { useEffect, useRef, useState } from 'react';
import type { ExecutionView } from '../../../shared/ipc/station';
import { useUsers } from '../../users/store';
import { Icon } from './Icon';
import { Wc } from './Wc';
import { answer, login, t, useOi } from './store';

export function LoginHost() {
  const open = useOi((s) => s.loginOpen);
  const error = useOi((s) => s.loginError);
  const strings = useOi((s) => s.strings);
  const names = useUsers((s) => s.state?.loginNames ?? []);
  return (
    <Wc tag="sq-login" attrs={{ open }} props={{ loginNames: names, error, strings }}
      on={{ 'sq-login': (e) => void login(e.detail.loginName, e.detail.password), 'sq-cancel': () => useOi.setState({ loginOpen: false }) }} />
  );
}

/** The run-loop serial-number prompt (uutInfo). OK continues with the next UUT; Stop ends Test UUTs. */
export function SerialPrompt({ exec }: { exec: ExecutionView | null }) {
  const w = exec?.waiting?.kind === 'uutInfo' ? exec.waiting : null;
  const [serial, setSerial] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (w) { setSerial(''); setTimeout(() => input.current?.focus(), 0); } }, [w?.dialogId]);
  if (!w || !exec) return null;
  return (
    <div className="oi-scrim">
      <form className="oi-dialog" role="dialog" aria-label={t('SERIAL_PROMPT', 'Enter the UUT serial number')} data-testid="serial-prompt"
        onSubmit={(e) => { e.preventDefault(); if (serial.trim()) void answer(w.dialogId, serial.trim()); }}>
        <h2>{t('SERIAL_PROMPT', 'Enter the UUT serial number')}</h2>
        <p className="oi-muted">{t('SERIAL_HINT', 'Scan or type the serial number, then press Enter. Stop ends testing.')}</p>
        <label>{t('SERIAL_LABEL', 'Serial number')}<input ref={input} aria-label={t('SERIAL_LABEL', 'Serial number')} value={serial} onChange={(e) => setSerial(e.target.value)} /></label>
        <div className="oi-actions">
          <button type="button" className="oi-btn outline" onClick={() => void answer(w.dialogId, null)}>{t('STOP', 'Stop')}</button>
          <button type="submit" className="oi-btn primary" disabled={!serial.trim()}>{t('OK', 'OK')}</button>
        </div>
      </form>
    </div>
  );
}

/** The verdict of the last UUT, read from its UutResult (provenance rule). */
export function VerdictBanner({ exec }: { exec: ExecutionView | null }) {
  const u = exec?.uuts[exec.uuts.length - 1];
  if (!exec || !u) return null;
  const cls = u.status === 'Passed' ? 'pass' : u.status === 'Failed' || u.status === 'Error' ? 'fail' : 'other';
  const word = t(u.status.toUpperCase(), u.status);
  return (
    <div className={`oi-verdict ${cls}`} role="status" data-testid="verdict" data-verdict={u.status}>
      <Icon name={cls === 'pass' ? 'check' : cls === 'fail' ? 'cross' : 'pause'} />
      <span className="word">{word}</span>
      <span className="serial">{u.serialNumber ? `Serial#: ${u.serialNumber}` : ''}</span>
      {exec.simulated && <span className="oi-sim">{t('SIMULATED_ENGINE', 'Simulated engine')}</span>}
    </div>
  );
}

/** NI's ExecutionErrorDialog: "Run-Time Error", Copy Error Details, ERROR CODE with help, LOCATION, Close. */
export function RuntimeErrorDialog({ exec }: { exec: ExecutionView | null }) {
  const showAll = useOi((s) => s.showErrors);
  const [help, setHelp] = useState(false);
  const pending = exec?.waiting?.kind === 'runtimeError' ? exec.waiting : null;
  const errors = pending ? exec!.errors.filter((e) => e.dialogId === pending.dialogId) : showAll ? exec?.errors ?? [] : [];
  if (!exec || !errors.length) return null;
  const close = () => { if (pending) void answer(pending.dialogId, 'continue'); useOi.setState({ showErrors: false }); };
  const text = errors.map((e) => `${t('ERROR_CODE', 'ERROR CODE:')} ${e.code}\n${e.msg}\n${t('LOCATION', 'LOCATION')}: ${e.location}`).join('\n\n');
  return (
    <div className="oi-scrim">
      <div className="oi-dialog error" role="dialog" aria-label={t('RUNTIME_ERROR', 'Run-Time Error')}>
        <h2><Icon name="error" className="fail" /> {t('RUNTIME_ERROR', 'Run-Time Error')}</h2>
        <button className="oi-btn outline" onClick={() => void navigator.clipboard?.writeText(text)}>{t('COPY_ERROR', 'Copy Error Details')}</button>
        {errors.map((e, i) => (
          <div key={i} className="oi-error">
            <div className="lbl-h">{t('ERROR_CODE', 'ERROR CODE:')} <b>{e.code}</b> <button className="oi-link" onClick={() => setHelp(!help)}>{t('ERROR_CODE_HELP', 'Error Code Help')}</button></div>
            {help && <div className="oi-muted">Codes below -17000 come from the engine; codes you raise in code modules are your own.</div>}
            <div className="msg">{e.msg}</div>
            <div className="lbl-h">{t('LOCATION', 'LOCATION')}</div>
            <div>{e.location}</div>
          </div>
        ))}
        <div className="oi-actions"><button className="oi-btn primary" onClick={close}>{t('CLOSE', 'Close')}</button></div>
      </div>
    </div>
  );
}

/** Message Popup steps. */
export function PopupDialog({ exec }: { exec: ExecutionView | null }) {
  const w = exec?.waiting && (exec.waiting.kind === 'messagePopup' || exec.waiting.kind === 'input') ? exec.waiting : null;
  const [text, setText] = useState('');
  if (!w) return null;
  const p = (w.payload ?? {}) as { title?: string; message?: string; buttons?: string[] };
  const buttons = p.buttons?.length ? p.buttons : ['OK'];
  return (
    <div className="oi-scrim">
      <div className="oi-dialog" role="dialog" aria-label={p.title ?? 'Message'}>
        <h2>{p.title ?? 'Message'}</h2>
        <p>{p.message ?? ''}</p>
        {w.kind === 'input' && <input value={text} onChange={(e) => setText(e.target.value)} />}
        <div className="oi-actions">{buttons.map((b, i) => <button key={b} className="oi-btn outline" onClick={() => void answer(w.dialogId, w.kind === 'input' ? { button: i + 1, response: text } : i + 1)}>{b}</button>)}</div>
      </div>
    </div>
  );
}

export function MessageLine() {
  const message = useOi((s) => s.message);
  if (!message) return null;
  return <div className="oi-message" role="alert">{message} <button className="oi-link" onClick={() => useOi.setState({ message: '' })}>{t('CLOSE', 'Close')}</button></div>;
}

export function useClock(exec: ExecutionView | null): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  if (!exec) return '00:00:00';
  const ms = (exec.endedAt ?? now) - exec.startedAt;
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
