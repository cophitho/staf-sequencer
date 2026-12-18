// Run-time dialogs (Task 48 + Phase 1.3 redesign): UUT Information (Sequential/Parallel), Batch UUT Info,
// Message Popup, Input Prompt, Model Options, Run-Time Error, UUT/Batch Result Banner, Incomplete Executions,
// and Breakpoints/Watches.
import { useState } from 'react';
import type { Breakpoint } from '../../engine/contracts';
import { activeConfig } from '../../results/plugins';
import { openModelOptions } from '../dialogs/ModelOptionsDialog';
import { openResultProcessing } from '../report/ResultProcessingDialog';
import { Icon, statusIcon } from '../shell/icons';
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
  const p = (d.payload ?? {}) as {
    socket?: number; uutIndex?: number; model?: string; client?: string; lastStatus?: string; lastSerial?: string;
  };
  const [sn, setSn] = useState('');
  const [partNumber, setPartNumber] = useState('');
  const ok = () => { reply(d.dialogId, { serialNumber: sn, ...(partNumber ? { partNumber } : {}) }); close(); };
  const stop = () => { reply(d.dialogId, { serialNumber: null, stop: true }); close(); };
  const clientBase = p.client ? p.client.replace(/^.*[\\/]/, '') : '';
  const title = p.socket !== undefined ? `UUT Information - Test Socket ${p.socket}` : 'UUT Information';
  const subtitle = [p.model ? `${p.model} Model` : '', clientBase].filter(Boolean).join(' · ') || undefined;
  return (
    <Dialog
      title={title}
      subtitle={subtitle}
      icon="run"
      onCancel={stop}
      testId="run-uut-info"
      buttons={
        <>
          <button type="button" className="sq-btn is-primary" onClick={ok} data-testid="run-uut-ok">OK</button>
          <button type="button" className="sq-btn" onClick={stop} data-testid="run-uut-stop">Stop</button>
        </>
      }
    >
      <div className="sqx-uut-meta">
        <span className="sqx-uut-pill">UUT #{(p.uutIndex ?? 0) + 1}</span>
        {p.socket !== undefined ? <span>Socket {p.socket}</span> : null}
        {p.lastStatus ? (
          <span className={`sqx-cell is-${p.lastStatus.toLowerCase()}`}>
            Last{p.lastSerial ? ` (${p.lastSerial})` : ''}: {p.lastStatus}
          </span>
        ) : null}
      </div>
      <div className="sqx-form">
        <span>Serial Number</span>
        <input
          className="sq-input"
          autoFocus
          value={sn}
          placeholder="Scan or enter UUT serial number"
          onChange={(e) => setSn(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') ok(); }}
          data-testid="run-uut-sn"
        />
        <span>Part Number</span>
        <input
          className="sq-input"
          value={partNumber}
          placeholder="Optional part number"
          onChange={(e) => setPartNumber(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') ok(); }}
          data-testid="run-uut-part"
        />
      </div>
    </Dialog>
  );
}

function BatchInfo({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { sockets?: number; round?: number };
  const n = Math.max(1, p.sockets ?? 1);
  const [batch, setBatch] = useState('');
  const [sns, setSns] = useState<string[]>(Array.from({ length: n }, () => ''));
  const [enabled, setEnabled] = useState<boolean[]>(Array.from({ length: n }, () => true));
  const ok = () => { reply(d.dialogId, { batchSerialNumber: batch, serialNumbers: sns, enabled }); close(); };
  const stop = () => { reply(d.dialogId, { stop: true }); close(); };
  return (
    <Dialog
      title="Batch UUT Information"
      subtitle={`Batch Round #${(p.round ?? 0) + 1} · ${n} Test Sockets`}
      icon="tile"
      wide
      onCancel={stop}
      testId="run-batch-info"
      buttons={
        <>
          <button type="button" className="sq-btn is-primary" disabled={enabled.every((v) => !v)} onClick={ok}>Go</button>
          <button type="button" className="sq-btn" onClick={stop}>Stop</button>
        </>
      }
    >
      <label className="sq-form-row">
        <span>Batch Serial Number</span>
        <input
          className="sq-input"
          autoFocus
          value={batch}
          placeholder="Enter batch / lot serial number"
          onChange={(e) => setBatch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && enabled.some(Boolean)) ok(); }}
        />
      </label>
      <table className="sqx-batch-table">
        <thead>
          <tr><th style={{ width: 70 }}>Enabled</th><th style={{ width: 120 }}>Test Socket</th><th>UUT Serial Number</th></tr>
        </thead>
        <tbody>
          {sns.map((v, i) => (
            <tr key={i}>
              <td>
                <input
                  type="checkbox"
                  checked={enabled[i]}
                  aria-label={`Enable Test Socket ${i}`}
                  onChange={(e) => setEnabled(enabled.map((x, j) => (j === i ? e.target.checked : x)))}
                />
              </td>
              <td>Test Socket {i}</td>
              <td>
                <input
                  className="sq-input"
                  style={{ width: '100%' }}
                  disabled={!enabled[i]}
                  value={v}
                  placeholder={enabled[i] ? `Serial for socket ${i}` : 'Disabled'}
                  onChange={(e) => setSns(sns.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}

function MessagePopup({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { title?: string; message?: string; buttons?: string[]; showResponse?: boolean; defaultResponse?: string; cancelButton?: number };
  const [resp, setResp] = useState(p.defaultResponse ?? '');
  const buttons = (p.buttons ?? ['OK']).map((b, i) => ({ b, i: i + 1 })).filter((x) => x.b);
  const hit = (i: number) => { reply(d.dialogId, { button: i, response: resp }); close(); };
  return (
    <Dialog
      title={p.title || 'Message'}
      icon="comment"
      onCancel={() => hit(p.cancelButton || buttons[buttons.length - 1]?.i || 1)}
      testId="run-message-popup"
      buttons={<>{buttons.map((x, idx) => <button key={x.i} type="button" className={idx === 0 ? 'sq-btn is-primary' : 'sq-btn'} onClick={() => hit(x.i)}>{x.b}</button>)}</>}
    >
      <p>{p.message}</p>
      {p.showResponse ? (
        <input className="sq-input" autoFocus value={resp} onChange={(e) => setResp(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') hit(buttons[0]?.i || 1); }} />
      ) : null}
    </Dialog>
  );
}

const KIND_MAP: Record<string, string> = { report: 'Report', database: 'Database', offline: 'OfflineResults', customSeq: 'CustomSeq' };

function InputPrompt({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { title?: string; prompt?: string; message?: string; default?: string };
  const [v, setV] = useState(p.default ?? '');
  const ok = () => { reply(d.dialogId, v); close(); };
  const cancel = () => { reply(d.dialogId, null); close(); };
  return (
    <Dialog
      title={p.title || 'Input'}
      icon="comment"
      onCancel={cancel}
      testId="run-input"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={ok}>OK</button><button type="button" className="sq-btn" onClick={cancel}>Cancel</button></>}
    >
      <label className="sq-form-row">
        <span>{p.prompt ?? p.message ?? 'Value'}</span>
        <input className="sq-input" autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); }} />
      </label>
    </Dialog>
  );
}

const RTE_ACTIONS: { id: 'RunCleanup' | 'Retry' | 'Ignore' | 'Abort'; title: string; desc: string }[] = [
  { id: 'RunCleanup', title: 'Run Cleanup', desc: 'Jump to the sequence Cleanup step group and propagate the error.' },
  { id: 'Retry', title: 'Retry', desc: 'Clear the error and re-execute the failing step.' },
  { id: 'Ignore', title: 'Ignore', desc: 'Clear the error and continue to the next step.' },
  { id: 'Abort', title: 'Abort Immediately (no cleanup)', desc: 'Stop execution immediately without running Cleanup steps.' },
];

function RuntimeError({ x, close }: { x: RuntimeErrorView; close(): void }) {
  const [action, setAction] = useState<'RunCleanup' | 'Ignore' | 'Retry' | 'Abort'>('RunCleanup');
  const ok = () => { reply(x.dialogId, { action }); close(); };
  const step = useRun((s) => s.execs[x.executionId]?.steps[x.stepId]?.name ?? x.stepId);
  return (
    <Dialog
      title="Run-Time Error"
      subtitle={`Step: ${step}`}
      icon="statusError"
      onCancel={() => { reply(x.dialogId, { action: 'RunCleanup' }); close(); }}
      testId="run-rte"
      buttons={<button type="button" className="sq-btn is-primary" onClick={ok}>OK</button>}
    >
      <div className="sqx-rte-head">
        <div className="sqx-rte-title">Error Code {x.code}</div>
        <div className="sqx-rte-msg">{x.msg}</div>
      </div>
      <div className="sqx-rte-choices">
        {RTE_ACTIONS.map((a) => (
          <label key={a.id} className={`sqx-rte-card${action === a.id ? ' is-active' : ''}`}>
            <input type="radio" name="rte" checked={action === a.id} onChange={() => setAction(a.id)} />
            <div>
              <div className="sqx-rte-card-title">{a.title}</div>
              <div className="sqx-rte-card-desc">{a.desc}</div>
            </div>
          </label>
        ))}
      </div>
    </Dialog>
  );
}

interface BatchBannerUut { socket?: number; serialNumber?: string; status: string; durationMs?: number }

function Banner({
  p, executionId, close,
}: {
  p: { serialNumber?: string; partNumber?: string; status?: string; durationMs?: number; socket?: number; batch?: boolean; round?: number; batchSerial?: string; uuts?: BatchBannerUut[] };
  executionId: string;
  close(): void;
}) {
  const status = p.status ?? 'Done';
  const viewReport = () => {
    useRun.setState((s) => ({ tab: { ...s.tab, [executionId]: 'report' } }));
    close();
  };
  if (p.batch) {
    const uuts = p.uuts ?? [];
    const passed = uuts.filter((u) => u.status === 'Passed').length;
    const failed = uuts.filter((u) => u.status === 'Failed' || u.status === 'Error').length;
    return (
      <Dialog
        title={`Batch Results${p.batchSerial ? ` - ${p.batchSerial}` : ''}`}
        subtitle={`Round #${p.round ?? 1} · ${passed} Passed, ${failed} Failed/Error`}
        icon={failed ? 'statusFailed' : 'statusPassed'}
        wide
        onCancel={close}
        testId="run-banner"
        buttons={
          <>
            <button type="button" className="sq-btn" onClick={viewReport}>View Report</button>
            <button type="button" className="sq-btn is-primary" onClick={close}>OK</button>
          </>
        }
      >
        {uuts.length ? (
          <table className="sqx-batch-table">
            <thead><tr><th>Socket</th><th>Serial Number</th><th>Verdict</th><th>Duration</th></tr></thead>
            <tbody>
              {uuts.map((u, i) => (
                <tr key={i}>
                  <td>{u.socket !== undefined ? `Socket ${u.socket}` : `#${i}`}</td>
                  <td>{u.serialNumber || '(none)'}</td>
                  <td><span className={`sqx-cell is-${u.status.toLowerCase()}`}>{u.status}</span></td>
                  <td>{u.durationMs !== undefined ? `${(u.durationMs / 1000).toFixed(2)} s` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="sqx-banner sqx-cell is-done">Batch complete</div>
        )}
      </Dialog>
    );
  }
  return (
    <Dialog
      title={p.socket !== undefined ? `Test Socket ${p.socket} Result` : 'UUT Result'}
      subtitle={p.serialNumber ? `Serial: ${p.serialNumber}${p.partNumber ? ` · Part: ${p.partNumber}` : ''}` : undefined}
      icon={statusIcon(status)}
      onCancel={close}
      testId="run-banner"
      buttons={
        <>
          <button type="button" className="sq-btn" onClick={viewReport}>View Report</button>
          <button type="button" className="sq-btn is-primary" onClick={close}>OK</button>
        </>
      }
    >
      <div className={`sqx-banner sqx-cell is-${status.toLowerCase()}`}>
        <Icon name={statusIcon(status)} size={22} />
        <span>{p.serialNumber ? `UUT ${p.serialNumber}: ${status}` : status}</span>
      </div>
      {p.durationMs !== undefined ? (
        <div className="sq-muted" style={{ textAlign: 'center' }}>Elapsed time: {(p.durationMs / 1000).toFixed(2)} s</div>
      ) : null}
    </Dialog>
  );
}

function TimeLimitDialog({ d, close }: { d: PendingDialog; close(): void }) {
  const p = (d.payload ?? {}) as { phase?: string; seconds?: number };
  const [action, setAction] = useState<'continue' | 'terminate' | 'abort' | 'kill'>('terminate');
  const ok = () => { reply(d.dialogId, { action }); close(); };
  return (
    <Dialog
      title="Time Limit Exceeded"
      subtitle={`${p.phase ?? 'Execution'} exceeded ${p.seconds ?? '?'} seconds`}
      icon="statusError"
      onCancel={() => { reply(d.dialogId, { action: 'continue' }); close(); }}
      testId="run-time-limit"
      buttons={<button type="button" className="sq-btn is-primary" onClick={ok}>OK</button>}
    >
      <div className="sqx-rte-choices">
        {[
          { id: 'continue' as const, title: 'Continue Executing', desc: 'Dismiss warning and keep the execution running.' },
          { id: 'terminate' as const, title: 'Terminate Execution', desc: 'Run Cleanup steps and stop the execution.' },
          { id: 'abort' as const, title: 'Abort Immediately', desc: 'Stop immediately without running Cleanup steps.' },
          { id: 'kill' as const, title: 'Kill Execution Threads', desc: 'Force-stop any hung code modules or threads.' },
        ].map((a) => (
          <label key={a.id} className={`sqx-rte-card${action === a.id ? ' is-active' : ''}`}>
            <input type="radio" name="tlim" checked={action === a.id} onChange={() => setAction(a.id)} />
            <div>
              <div className="sqx-rte-card-title">{a.title}</div>
              <div className="sqx-rte-card-desc">{a.desc}</div>
            </div>
          </label>
        ))}
      </div>
    </Dialog>
  );
}

const shown = new Set<string>();
/** Shows each pending engine prompt once, in arrival order. */
export function installRunDialogs(): void {
  onRunEvent((e) => {
    if (e.t === 'dialog' && e.kind === 'uutBanner') {
      // The banner is shown, never waited for; e2e and automated stations skip it with SQ_TEST_HOOKS.
      if (!window.sq?.results?.testHooks) {
        void showModal((close) => <Banner p={(e.payload ?? {}) as never} executionId={e.executionId} close={() => close()} />);
      }
      return;
    }
    const s = useRun.getState();
    for (const d of s.dialogs) {
      if (shown.has(d.dialogId)) continue;
      shown.add(d.dialogId);
      if (d.kind === 'modelOptions') {
        const p = (d.payload ?? {}) as { numTestSockets?: number };
        void openModelOptions(p).then((res) => reply(d.dialogId, res ? { numTestSockets: res.numTestSockets } : null));
        continue;
      }
      if (d.kind === 'resultProcessing') {
        void openResultProcessing().then((next) => {
          if (!next) { reply(d.dialogId, null); return; }
          const cfg = activeConfig(next);
          reply(d.dialogId, {
            name: cfg.name,
            instances: next.disabled
              ? []
              : cfg.instances.map((i) => ({
                  id: i.id,
                  plugin: KIND_MAP[i.kind] ?? i.kind,
                  enabled: i.enabled,
                  onTheFly: !!(i.options as { onTheFly?: boolean } | null)?.onTheFly,
                  options: { ...i },
                })),
          });
        });
        continue;
      }
      const C = d.kind === 'uutInfo' ? UutInfo : d.kind === 'batchInfo' ? BatchInfo : d.kind === 'messagePopup' ? MessagePopup
        : d.kind === 'input' ? InputPrompt : (d.kind as string) === 'timeLimitExceeded' ? TimeLimitDialog : null;
      if (C) void showModal((close) => <C d={d} close={() => close()} />);
      else reply(d.dialogId, null);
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
      <Dialog
        title="Incomplete Executions"
        subtitle="Active executions are still in progress"
        icon="statusTerminated"
        onCancel={() => close('cancel')}
        testId="run-incomplete"
        buttons={
          <>
            <button type="button" className="sq-btn is-primary" onClick={() => close('terminate')} data-testid="run-incomplete-terminate">Terminate Executions</button>
            <button type="button" className="sq-btn is-danger" onClick={() => close('abort')} data-testid="run-incomplete-abort">Abort Executions</button>
            <button type="button" className="sq-btn" onClick={() => close('cancel')} data-testid="run-incomplete-cancel">Cancel</button>
          </>
        }
      >
        <p>{running === 1 ? 'An execution is still running.' : `${running} executions are still running.`}</p>
        <p className="sq-muted">Terminate runs cleanup steps before quitting. Abort quits immediately without cleanup.</p>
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
    <Dialog
      title="Breakpoints & Watch Expressions"
      icon="breakpoint"
      wide
      onCancel={close}
      testId="run-bpw"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => void ok()}>OK</button><button type="button" className="sq-btn" onClick={close}>Cancel</button></>}
    >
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

function LoopSelectedBody(props: { showEntryPoint: boolean; entryPoints: { id: string; label: string }[]; close(v?: { count: number; entryPoint: string | null }): void }) {
  const [count, setCount] = useState('10');
  const [ep, setEp] = useState<string>(props.entryPoints[0]?.id ?? 'Single Pass');
  const n = Number(count);
  const valid = /^\d+$/.test(count.trim()) && n > 0;
  return (
    <Dialog
      title={props.showEntryPoint ? 'Loop On Selected Steps Using' : 'Loop On Selected Steps'}
      icon="stepLoop"
      onCancel={() => props.close()}
      testId="loop-selected-dialog"
      buttons={
        <>
          <button type="button" className="sq-btn is-primary" disabled={!valid} onClick={() => props.close({ count: n, entryPoint: props.showEntryPoint ? ep : null })}>Run</button>
          <button type="button" className="sq-btn" onClick={() => props.close()}>Cancel</button>
        </>
      }
    >
      <label className="sq-form-row">
        <span>Loop Count</span>
        <input className="sq-input" type="number" min={1} value={count} autoFocus onChange={(e) => setCount(e.target.value)} />
      </label>
      {props.showEntryPoint ? (
        <label className="sq-form-row">
          <span>Entry Point</span>
          <select className="sq-input" value={ep} onChange={(e) => setEp(e.target.value)}>
            {props.entryPoints.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
      ) : null}
    </Dialog>
  );
}

function RunUsingBody(props: { entryPoints: { id: string; label: string }[]; close(ep?: string): void }) {
  const [ep, setEp] = useState(props.entryPoints[0]?.id ?? 'Single Pass');
  return (
    <Dialog
      title="Run Selected Steps Using"
      icon="run"
      onCancel={() => props.close()}
      testId="run-using-dialog"
      buttons={
        <>
          <button type="button" className="sq-btn is-primary" onClick={() => props.close(ep)}>Run</button>
          <button type="button" className="sq-btn" onClick={() => props.close()}>Cancel</button>
        </>
      }
    >
      <label className="sq-form-row">
        <span>Process Model Entry Point</span>
        <select className="sq-input" value={ep} onChange={(e) => setEp(e.target.value)}>
          {props.entryPoints.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
    </Dialog>
  );
}

export function openLoopSelectedSteps(showEntryPoint: boolean, entryPoints: { id: string; label: string }[]): Promise<{ count: number; entryPoint: string | null } | undefined> {
  return showModal<{ count: number; entryPoint: string | null }>((close) => (
    <LoopSelectedBody showEntryPoint={showEntryPoint} entryPoints={entryPoints} close={close} />
  ));
}

export function openRunSelectedUsing(entryPoints: { id: string; label: string }[]): Promise<string | undefined> {
  return showModal<string>((close) => <RunUsingBody entryPoints={entryPoints} close={close} />);
}
