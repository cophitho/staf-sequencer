// Result Processing dialog (Configure > Result Processing, Tasks 49-51): configurations, plug-in instances
// (Enabled, Output, Display, Options, New Thread), and each instance's options dialog.
import { useEffect, useState } from 'react';
import { defaultDatabaseOptions, type DatabaseOptions } from '../../results/db/options';
import { INLINE_CONFIG, newInstanceId, type PluginInstance, type ResultProcessingConfig, type ResultProcessingSettings } from '../../results/plugins';
import { defaultReportOptions, type ReportOptions } from '../../results/report/options';
import type { PluginKindView } from '../../shared/ipc/results';
import { Dialog, promptText, showModal } from '../shell/overlays';
import { dock } from '../shell/dock';
import { notify } from '../shell/store';
import { editDatabaseOptions } from './DatabaseOptionsDialog';
import { editReportOptions } from './ReportOptionsDialog';
import { loadResultsSettings, saveProcessing } from './settings';
import { Browse, Check, Field, Num, Select } from './ui';
import './report.css';

interface OfflineOpts { directory: string; onTheFly: boolean; maxUutsPerFile: number; autoStartUtility: boolean; exitWhenDone: boolean; startMinimized: boolean }
const defaultOffline = (): OfflineOpts => ({ directory: '', onTheFly: false, maxUutsPerFile: 0, autoStartUtility: false, exitWhenDone: false, startMinimized: false });
const DEFAULTS: Record<string, () => unknown> = { report: defaultReportOptions, database: defaultDatabaseOptions, offline: defaultOffline };

function OfflineBody({ initial, close }: { initial: Partial<OfflineOpts>; close(v?: OfflineOpts): void }) {
  const [o, setO] = useState({ ...defaultOffline(), ...initial });
  const set = (p: Partial<OfflineOpts>) => setO({ ...o, ...p });
  return (
    <Dialog title="Offline Results File Generation Options" onCancel={() => close()} testId="offline-options"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(o)}>OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <div className="sqr-form">
        <Field label="Directory in Which to Store Result Files"><Browse value={o.directory} onChange={(directory) => set({ directory })} /></Field>
        <Check label="Store Results as They are Generated (On-The-Fly)" value={o.onTheFly} onChange={(onTheFly) => set({ onTheFly })} />
        <Field label="Limit the Number of UUTs per File (0 = no limit)"><Num value={o.maxUutsPerFile} onChange={(maxUutsPerFile) => set({ maxUutsPerFile })} /></Field>
        <Check label="Automatically Start the Offline Results Processing Utility" value={o.autoStartUtility} onChange={(autoStartUtility) => set({ autoStartUtility })} />
        <Check label="Exit the Utility When Processing Is Done" value={o.exitWhenDone} onChange={(exitWhenDone) => set({ exitWhenDone })} />
      </div>
      <button type="button" className="sq-btn" onClick={() => { close(); dock.openPanel('results.offlineUtility'); }}>Open the Offline Results Processing Utility</button>
    </Dialog>
  );
}

export async function editInstanceOptions(inst: PluginInstance): Promise<unknown | undefined> {
  if (inst.kind === 'report') return editReportOptions(inst.options as Partial<ReportOptions>);
  if (inst.kind === 'database') return editDatabaseOptions(inst.options as Partial<DatabaseOptions>);
  if (inst.kind === 'offline') return showModal<OfflineOpts>((close) => <OfflineBody initial={inst.options as Partial<OfflineOpts>} close={close} />);
  notify('This plug-in has no options.');
  return undefined;
}

function Body({ initial, kinds, close }: { initial: ResultProcessingSettings; kinds: PluginKindView[]; close(v?: ResultProcessingSettings): void }) {
  const [s, setS] = useState(initial);
  const [sel, setSel] = useState(0);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const cfg = s.configs.find((c) => c.name === s.active) ?? s.configs[0];
  const setCfg = (c: ResultProcessingConfig) => setS({ ...s, configs: s.configs.map((x) => (x.name === cfg.name ? c : x)) });
  const setInst = (i: number, p: Partial<PluginInstance>) => setCfg({ ...cfg, instances: cfg.instances.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  useEffect(() => { void window.sq.results.summaries(cfg.instances.map((i) => ({ id: i.id, kind: i.kind, options: i.options }))).then(setSummaries); }, [cfg]);
  const label = (k: string) => kinds.find((x) => x.kind === k)?.label ?? k;
  const insert = (kind: string) => {
    const k = kinds.find((x) => x.kind === kind);
    setCfg({ ...cfg, instances: [...cfg.instances, { id: newInstanceId(kind), kind, outputName: k?.defaultOutputName ?? kind, enabled: true, display: kind === 'report', newThread: 'no', options: DEFAULTS[kind]?.() ?? {} }] });
    setSel(cfg.instances.length);
  };
  const move = (d: -1 | 1) => {
    const j = sel + d;
    if (j < 0 || j >= cfg.instances.length) return;
    const list = [...cfg.instances];
    [list[sel], list[j]] = [list[j], list[sel]];
    setCfg({ ...cfg, instances: list });
    setSel(j);
  };
  const addConfig = async () => {
    const name = await promptText('New Configuration', 'Name', 'New Configuration', (v) => (s.configs.some((c) => c.name === v) ? 'That name is taken.' : undefined));
    if (name) setS({ ...s, active: name, configs: [...s.configs, { name, purpose: 'inline', instances: structuredClone(cfg.instances) }] });
  };
  const offlinePurpose = cfg.purpose === 'offline';
  return (
    <Dialog title="Result Processing" wide onCancel={() => close()} testId="result-processing"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(s)} data-testid="rp-ok">OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}>
      <div className="sqr-row">
        <span>Configuration</span>
        <Select value={s.active} options={s.configs.map((c) => ({ id: c.name, label: c.name }))} onChange={(active) => { setS({ ...s, active }); setSel(0); }} testId="rp-config" />
        <button type="button" className="sq-btn" onClick={() => void addConfig()}>New...</button>
        <button type="button" className="sq-btn" disabled={cfg.name === INLINE_CONFIG || s.configs.length < 2}
          onClick={() => setS({ ...s, configs: s.configs.filter((c) => c.name !== cfg.name), active: s.configs.find((c) => c.name !== cfg.name)!.name })}>Delete</button>
      </div>
      <div className="sqr-scroll">
        <table className="sqr-table" data-testid="rp-instances">
          <thead><tr><th>Enabled</th><th>Output</th><th>Display</th><th>Options</th><th>New Thread</th></tr></thead>
          <tbody>{cfg.instances.map((i, n) => (
            <tr key={i.id} className={n === sel ? 'is-selected' : ''} onClick={() => setSel(n)} data-kind={i.kind}>
              <td><input type="checkbox" checked={i.enabled} onChange={(e) => setInst(n, { enabled: e.target.checked })} aria-label={`Enable ${i.outputName}`} /></td>
              <td><input className="sq-input" value={i.outputName} onChange={(e) => setInst(n, { outputName: e.target.value })} title={label(i.kind)} /></td>
              <td>{i.kind === 'report' ? <input type="checkbox" checked={i.display} onChange={(e) => setInst(n, { display: e.target.checked })} aria-label="Display" /> : null}</td>
              <td><div className="sqr-row"><span className="sq-muted">{summaries[i.id] ?? ''}</span>
                <button type="button" className="sq-btn" onClick={() => void editInstanceOptions(i).then((o) => { if (o !== undefined) setInst(n, { options: o }); })}>Options...</button></div></td>
              <td><Select value={i.newThread} options={[{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }, { id: 'yesBeforeNextUut', label: 'Yes, finish before next UUT' }]} onChange={(newThread) => setInst(n, { newThread })} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="sqr-row">
        <Select value={'' as string} options={[{ id: '', label: 'Insert New...' }, ...kinds.filter((k) => !(offlinePurpose && k.inlineOnly)).map((k) => ({ id: k.kind, label: k.label }))]} onChange={(k) => { if (k) insert(k); }} testId="rp-insert" />
        <button type="button" className="sq-btn" disabled={!cfg.instances[sel]} onClick={() => { setCfg({ ...cfg, instances: cfg.instances.filter((_x, j) => j !== sel) }); setSel(Math.max(0, sel - 1)); }}>Remove</button>
        <button type="button" className="sq-btn" onClick={() => move(-1)}>Move Up</button>
        <button type="button" className="sq-btn" onClick={() => move(1)}>Move Down</button>
      </div>
      <div className="sqr-group">
        <span className="sqr-group-title">Advanced</span>
        <div className="sqr-form">
          <Field label="On-the-fly processing interval (ms)"><Num value={s.advanced.onTheFlyIntervalMs} onChange={(onTheFlyIntervalMs) => setS({ ...s, advanced: { ...s.advanced, onTheFlyIntervalMs } })} /></Field>
          <Field label="Maximum results per batch"><Num value={s.advanced.maxResultsPerBatch} min={1} onChange={(maxResultsPerBatch) => setS({ ...s, advanced: { ...s.advanced, maxResultsPerBatch } })} /></Field>
        </div>
      </div>
    </Dialog>
  );
}

export async function openResultProcessing(): Promise<void> {
  const [view, kinds] = await Promise.all([loadResultsSettings(), window.sq.results.factories()]);
  if (!view) return;
  const next = await showModal<ResultProcessingSettings>((close) => <Body initial={view.processing} kinds={kinds} close={close} />);
  if (!next) return;
  const err = await saveProcessing(next);
  if (err) notify(err);
}
