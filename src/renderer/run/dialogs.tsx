// Run-time dialogs (Task 48): the engine's prompts (UUT Information, Message Popup, input, batch serial
// numbers, model options), the Run-Time Error dialog, the UUT result banner, the Incomplete Executions
// question on quit, and Edit Breakpoints/Watch.
import { useState } from 'react';
import type { Breakpoint } from '../../engine/contracts';
import { Dialog, showModal } from '../shell/overlays';
import { notify } from '../shell/store';
import { setBreakpoints, setWatches, useDebug, type Watch } from './commands';
import { dropDialog, type PendingDialog, type RuntimeErrorView } from './model';
import { onRunEvent, send, useRun } from './store';

const reply = (dialogId: string, value: unknown) => {
  useRun.setState((s) => dropDialog(s, dialogId) as typeof s);
  void send({ t: 'dialogReply', dialogId, value }).then((e) => { if (e) notify(e); });
};

// ---- engine prompts ----

function UutInfo({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { socket?: number; uutIndex?: number };
  const [sn, setSn] = useState('');
  const ok = () => { reply(d.dialogId, { serialNumber: sn }); close(); };
  const stop = () => { reply(d.dialogId, { serialNumber: null, stop: true }); close(); };
  return (
    <Dialog title={p.socket !== undefined ? `UUT Information - Test Socket ${p.socket}` : 'UUT Information'} onCancel={stop} testId="run-uut-info"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={ok} data-testid="run-uut-ok">OK</button>
        <button type="button" className="sq-btn" onClick={stop} data-testid="run-uut-stop">Stop</button></>}>
      <label className="sq-form-row"><span>Enter UUT Serial Number</span>
        <input className="sq-input" autoFocus value={sn} onChange={(e) => setSn(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); }} data-testid="run-uut-sn" />
      </label>
    </Dialog>
  );
}

function BatchInfo({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { sockets?: number };
  const n = Math.max(1, p.sockets ?? 1);
  const [batch, setBatch] = useState('');
  const [sns, setSns] = useState<string[]>(Array.from({ length: n }, () => ''));
  const ok = () => { reply(d.dialogId, { batchSerialNumber: batch, serialNumbers: sns }); close(); };
  const stop = () => { reply(d.dialogId, { stop: true }); close(); };
  return (
    <Dialog title="Batch UUT Information" onCancel={stop} testId="run-batch-info"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={ok}>Go</button><button type="button" className="sq-btn" onClick={stop}>Stop</button></>}>
      <div className="sqx-form">
        <span>Batch Serial Number</span><input className="sq-input" value={batch} onChange={(e) => setBatch(e.target.value)} />
        {sns.map((v, i) => [<span key={`l${i}`}>Test Socket {i}</span>,
          <input key={`i${i}`} className="sq-input" value={v} onChange={(e) => setSns(sns.map((x, j) => (j === i ? e.target.value : x)))} />])}
      </div>
    </Dialog>
  );
}

function MessagePopup({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { title?: string; message?: string; buttons?: string[]; showResponse?: boolean; defaultResponse?: string; cancelButton?: number };
  const [resp, setResp] = useState(p.defaultResponse ?? '');
  const buttons = (p.buttons ?? ['OK']).map((b, i) => ({ b, i: i + 1 })).filter((x) => x.b);
  const hit = (i: number) => { reply(d.dialogId, { button: i, response: resp }); close(); };
  return (
    <Dialog title={p.title || 'Message'} onCancel={() => hit(p.cancelButton || buttons[buttons.length - 1]?.i || 1)} testId="run-message-popup"
      buttons={<>{buttons.map((x) => <button key={x.i} type="button" className="sq-btn" onClick={() => hit(x.i)}>{x.b}</button>)}</>}>
      <p>{p.message}</p>
      {p.showResponse ? <input className="sq-input" value={resp} onChange={(e) => setResp(e.target.value)} /> : null}
    </Dialog>
  );
}

function InputPrompt({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { title?: string; prompt?: string; message?: string; default?: string };
  const [v, setV] = useState(p.default ?? '');
  const ok = () => { reply(d.dialogId, v); close(); };
  const cancel = () => { reply(d.dialogId, null); close(); };
  return (
    <Dialog title={p.title || 'Input'} onCancel={cancel} testId="run-input"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={ok}>OK</button><button type="button" className="sq-btn" onClick={cancel}>Cancel</button></>}>
      <label className="sq-form-row"><span>{p.prompt ?? p.message ?? 'Value'}</span><input className="sq-input" autoFocus value={v} onChange={(e) => setV(e.target.value)} /></label>
    </Dialog>
  );
}

function ModelOptions({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { numTestSockets?: number };
  const [n, setN] = useState(String(p.numTestSockets ?? 1));
  const ok = () => { reply(d.dialogId, { numTestSockets: Math.max(1, Math.floor(Number(n) || 1)) }); close(); };
  const cancel = () => { reply(d.dialogId, null); close(); };
  return (
    <Dialog title="Model Options" onCancel={cancel} testId="run-model-options"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={ok}>OK</button><button type="button" className="sq-btn" onClick={cancel}>Cancel</button></>}>
      <label className="sq-form-row"><span>Number of Test Sockets</span><input className="sq-input" type="number" min={1} value={n} onChange={(e) => setN(e.target.value)} /></label>
    </Dialog>
  );
}

function RuntimeError({ x, close }: { x: RuntimeErrorView; close(): void }) {
  const [action, setAction] = useState<'RunCleanup' | 'Ignore' | 'Retry' | 'Abort'>('RunCleanup');
  const ok = () => { reply(x.dialogId, { action }); close(); };
  const step = useRun((s) => s.execs[x.executionId]?.steps[x.stepId]?.name ?? x.stepId);
  return (
    <Dialog title="Run-Time Error" onCancel={() => { reply(x.dialogId, { action: 'RunCleanup' }); close(); }} testId="run-rte"
      buttons={<button type="button" className="sq-btn is-primary" onClick={ok}>OK</button>}>
      <p>An error occurred calling {step}.</p>
      <p className="sq-muted">Error code {x.code}: {x.msg}</p>
      {(['RunCleanup', 'Ignore', 'Retry', 'Abort'] as const).map((a) => (
        <label key={a} className="sqx-row"><input type="radio" name="rte" checked={action === a} onChange={() => setAction(a)} />
          {{ RunCleanup: 'Run Cleanup', Ignore: 'Ignore', Retry: 'Retry', Abort: 'Abort Immediately (no cleanup)' }[a]}</label>
      ))}
    </Dialog>
  );
}

function Banner({ p, close }: { p: { serialNumber?: string; status?: string; socket?: number; batch?: boolean }; close(): void }) {
  const status = p.status ?? 'Done';
  return (
    <Dialog title={p.socket !== undefined ? `Test Socket ${p.socket}` : 'UUT Result'} onCancel={close} testId="run-banner"
      buttons={<button type="button" className="sq-btn is-primary" onClick={close}>OK</button>}>
      <div className={`sqx-banner sqx-cell is-${status.toLowerCase()}`}>{p.batch ? 'Batch complete' : `UUT ${p.serialNumber ?? ''}: ${status}`}</div>
    </Dialog>
  );
}

const shown = new Set<string>();
/** Shows each pending engine prompt once, in arrival order. */
export function installRunDialogs(): void {
  onRunEvent((e) => {
    if (e.t === 'dialog' && e.kind === 'uutBanner') {
      // The banner is shown, never waited for; e2e and automated stations skip it with SQ_TEST_HOOKS.
      if (!window.sq?.results?.testHooks) void showModal((close) => <Banner p={(e.payload ?? {}) as never} close={() => close()} />);
      return;
    }
    const s = useRun.getState();
    for (const d of s.dialogs) {
      if (shown.has(d.dialogId)) continue;
      shown.add(d.dialogId);
      const C = d.kind === 'uutInfo' ? UutInfo : d.kind === 'batchInfo' ? BatchInfo : d.kind === 'messagePopup' ? MessagePopup
        : d.kind === 'modelOptions' ? ModelOptions : d.kind === 'input' ? InputPrompt : null;
      if (C) void showModal((close) => <C d={d} close={() => close()} />);
      else reply(d.dialogId, null); // resultProcessing: keep the current configuration (Configure > Result Processing edits it)
    }
    for (const x of s.errors) {
      if (shown.has(x.dialogId)) continue;
      shown.add(x.dialogId);
      void showModal((close) => <RuntimeError x={x} close={() => close()} />);
    }
  });
}

// ---- Incomplete Executions (quit while running) ----

export function installQuitGuard(): void {
  window.sq?.results?.onQuitRequest(({ running }) => {
    void showModal<'terminate' | 'abort' | 'cancel'>((close) => (
      <Dialog title="Incomplete Executions" onCancel={() => close('cancel')} testId="run-incomplete"
        buttons={<>
          <button type="button" className="sq-btn is-primary" onClick={() => close('terminate')} data-testid="run-incomplete-terminate">Terminate Executions</button>
          <button type="button" className="sq-btn" onClick={() => close('abort')} data-testid="run-incomplete-abort">Abort Executions</button>
          <button type="button" className="sq-btn" onClick={() => close('cancel')} data-testid="run-incomplete-cancel">Cancel</button>
        </>}>
        <p>{running === 1 ? 'An execution is still running.' : `${running} executions are still running.`}</p>
        <p className="sq-muted">Terminate runs cleanup steps before quitting. Abort quits without cleanup.</p>
      </Dialog>
    )).then((v) => window.sq.results.quitAnswer(v ?? 'cancel'));
  });
}

// ---- Edit Breakpoints/Watch ----

function BreakpointsWatches({ close }: { close(): void }) {
  const [bps, setBps] = useState<Breakpoint[]>(useDebug.getState().breakpoints);
  const [ws, setWs] = useState<Watch[]>(useDebug.getState().watches);
  const [tab, setTab] = useState<'bp' | 'watch'>('bp');
  const ok = async () => { await setBreakpoints(bps); await setWatches(ws); close(); };
  const setBp = (i: number, p: Partial<Breakpoint>) => setBps(bps.map((b, j) => (j === i ? { ...b, ...p } : b)));
  const setW = (i: number, p: Partial<Watch>) => setWs(ws.map((w, j) => (j === i ? { ...w, ...p } : w)));
  return (
    <Dialog title="Breakpoints/Watches" wide onCancel={close} testId="run-bpw"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => void ok()}>OK</button><button type="button" className="sq-btn" onClick={close}>Cancel</button></>}>
      <div className="sq-tabs-row">
        <button type="button" className={`sq-tabbtn${tab === 'bp' ? ' is-active' : ''}`} onClick={() => setTab('bp')}>Breakpoints</button>
        <button type="button" className={`sq-tabbtn${tab === 'watch' ? ' is-active' : ''}`} onClick={() => setTab('watch')}>Watch Expressions</button>
      </div>
      {tab === 'bp' ? (
        <table className="sqx-list">
          <thead><tr><th>Enabled</th><th>Location</th><th>Condition</th><th>Pass Count</th><th /></tr></thead>
          <tbody>
            {bps.length ? bps.map((b, i) => (
              <tr key={`${b.file}:${b.stepId}`}>
                <td><input type="checkbox" checked={b.enabled} onChange={(e) => setBp(i, { enabled: e.target.checked })} /></td>
                <td>{`${b.file.replace(/^.*[\\/]/, '')} / ${b.sequence} / ${b.stepId}`}</td>
                <td><input className="sq-input" value={b.condition ?? ''} onChange={(e) => setBp(i, { condition: e.target.value || undefined })} /></td>
                <td><input className="sq-input" type="number" min={0} value={b.passCount ?? 0} onChange={(e) => setBp(i, { passCount: Number(e.target.value) || undefined })} /></td>
                <td><button type="button" className="sq-btn" onClick={() => setBps(bps.filter((_x, j) => j !== i))}>Delete</button></td>
              </tr>
            )) : <tr><td colSpan={5} className="sq-muted">No breakpoints. Select a step and use Debug, Toggle Breakpoint.</td></tr>}
          </tbody>
        </table>
      ) : (
        <table className="sqx-list">
          <thead><tr><th>Expression</th><th>Break When Changed</th><th>Break Condition</th><th /></tr></thead>
          <tbody>
            {ws.map((w, i) => (
              <tr key={w.id}>
                <td><input className="sq-input" value={w.expr} onChange={(e) => setW(i, { expr: e.target.value })} /></td>
                <td><input type="checkbox" checked={!!w.breakWhenChanged} onChange={(e) => setW(i, { breakWhenChanged: e.target.checked })} /></td>
                <td><input className="sq-input" value={w.breakCondition ?? ''} onChange={(e) => setW(i, { breakCondition: e.target.value || undefined })} /></td>
                <td><button type="button" className="sq-btn" onClick={() => setWs(ws.filter((_x, j) => j !== i))}>Delete</button></td>
              </tr>
            ))}
            <tr><td colSpan={4}><button type="button" className="sq-btn" onClick={() => setWs([...ws, { id: `w${Date.now().toString(36)}`, expr: '' }])}>Add Watch</button></td></tr>
          </tbody>
        </table>
      )}
    </Dialog>
  );
}

export async function editBreakpointsAndWatches(): Promise<void> {
  await showModal((close) => <BreakpointsWatches close={() => close()} />);
}
