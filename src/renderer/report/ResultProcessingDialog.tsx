// Result Processing dialog (Configure > Result Processing, Phase 3 overhaul):
// Configuration selector + Manage Configurations, Reset to Defaults, Global Disable switch,
// Plug-In table with kind badges (Report, Database, Offline, Custom .seq), and Advanced sub-dialog.
import { useEffect, useState } from 'react';
import { defaultCustomSeqOptions, normalizeCustomSeqOptions, type CustomSeqPluginOptions } from '../../results/custom-plugin';
import { defaultDatabaseOptions, type DatabaseOptions } from '../../results/db/options';
import {
  INLINE_CONFIG, OFFLINE_CONFIG, defaultSettings, newInstanceId,
  type PluginInstance, type ResultProcessingConfig, type ResultProcessingSettings,
} from '../../results/plugins';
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
const DEFAULTS: Record<string, () => unknown> = {
  report: defaultReportOptions,
  database: defaultDatabaseOptions,
  offline: defaultOffline,
  customSeq: defaultCustomSeqOptions,
};

function OfflineBody({ initial, close }: { initial: Partial<OfflineOpts>; close(v?: OfflineOpts): void }) {
  const [o, setO] = useState({ ...defaultOffline(), ...initial });
  const set = (p: Partial<OfflineOpts>) => setO({ ...o, ...p });
  return (
    <Dialog
      title="Offline Results File Generation Options"
      subtitle="Configure .tsqr staging for deferred report & database processing"
      icon="folder"
      onCancel={() => close()}
      testId="offline-options"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(o)}>OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}
    >
      <div className="sqr-form">
        <Field label="Directory for Result Files"><Browse value={o.directory} onChange={(directory) => set({ directory })} /></Field>
        <Check label="Store Results as They are Generated (On-The-Fly)" value={o.onTheFly} onChange={(onTheFly) => set({ onTheFly })} />
        <Field label="Max UUTs per File (0 = no limit)"><Num value={o.maxUutsPerFile} onChange={(maxUutsPerFile) => set({ maxUutsPerFile })} /></Field>
        <Check label="Automatically Start the Offline Results Processing Utility" value={o.autoStartUtility} onChange={(autoStartUtility) => set({ autoStartUtility })} />
        <Check label="Exit the Utility When Processing Is Done" value={o.exitWhenDone} onChange={(exitWhenDone) => set({ exitWhenDone })} />
      </div>
      <button type="button" className="sq-btn" onClick={() => { close(); dock.openPanel('results.offlineUtility'); }}>Open Offline Results Processing Utility</button>
    </Dialog>
  );
}

function CustomSeqBody({ initial, close }: { initial: Partial<CustomSeqPluginOptions>; close(v?: CustomSeqPluginOptions): void }) {
  const [o, setO] = useState(() => normalizeCustomSeqOptions(initial));
  const [fileExists, setFileExists] = useState<boolean | null>(null);
  useEffect(() => {
    const p = o.sequenceFile.trim();
    if (!p) { setFileExists(null); return; }
    let alive = true;
    void window.sq?.editor?.pathStatus?.([p]).then((res) => {
      if (alive) setFileExists(res[0] ? Boolean(res[0].resolved) : null);
    }).catch(() => { if (alive) setFileExists(null); });
    return () => { alive = false; };
  }, [o.sequenceFile]);
  return (
    <Dialog
      title="Custom Process Model Plug-In Options"
      subtitle="Select a sequence file implementing Model Plugin entry points"
      icon="stepSequenceCall"
      wide
      onCancel={() => close()}
      testId="custom-seq-options"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(o)}>OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}
    >
      <div className="sqr-form">
        <Field label="Plug-In Sequence File">
          <Browse value={o.sequenceFile} onChange={(sequenceFile) => setO({ ...o, sequenceFile })} kind="file" extensions={['seq']} />
        </Field>
        {!o.sequenceFile.trim() ? (
          <div className="sqe-banner is-error" role="alert">No .seq file selected. Executions will emit a plug-in warning until a file is configured.</div>
        ) : fileExists === false ? (
          <div className="sqe-banner is-error" role="alert">File not found on disk: {o.sequenceFile}</div>
        ) : null}
        <Field label="Description">
          <input className="sq-input" value={o.description ?? ''} onChange={(e) => setO({ ...o, description: e.target.value })} placeholder="Optional notes about this model plug-in" />
        </Field>
        <Check label="Enable On-The-Fly Step Result Processing" value={!!o.onTheFly} onChange={(onTheFly) => setO({ ...o, onTheFly })} />
      </div>
    </Dialog>
  );
}

function AdvancedSettingsBody({ initial, close }: { initial: ResultProcessingSettings['advanced']; close(v?: ResultProcessingSettings['advanced']): void }) {
  const [adv, setAdv] = useState(initial);
  return (
    <Dialog
      title="Advanced Result Processing Settings"
      subtitle="Configure on-the-fly batching and dispatch intervals"
      icon="gear"
      onCancel={() => close()}
      testId="rp-advanced"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(adv)}>OK</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}
    >
      <div className="sqr-form">
        <Field label="On-the-fly processing interval (ms)">
          <Num value={adv.onTheFlyIntervalMs} min={0} onChange={(onTheFlyIntervalMs) => setAdv({ ...adv, onTheFlyIntervalMs })} />
        </Field>
        <Field label="Maximum results per batch">
          <Num value={adv.maxResultsPerBatch} min={1} onChange={(maxResultsPerBatch) => setAdv({ ...adv, maxResultsPerBatch })} />
        </Field>
      </div>
    </Dialog>
  );
}

function ManageConfigsBody({ initial, close }: { initial: ResultProcessingSettings; close(v?: ResultProcessingSettings): void }) {
  const [s, setS] = useState(initial);
  const [selName, setSelName] = useState(initial.active);
  const selected = s.configs.find((c) => c.name === selName) ?? s.configs[0];
  const isBuiltin = selected?.name === INLINE_CONFIG || selected?.name === OFFLINE_CONFIG;

  const createCfg = async () => {
    const name = await promptText('New Configuration', 'Name', 'Custom Configuration', (v) => (s.configs.some((c) => c.name === v) ? 'That name is taken.' : undefined));
    if (!name) return;
    setS({ ...s, configs: [...s.configs, { name, purpose: 'inline', instances: [] }], active: name });
    setSelName(name);
  };

  const duplicateCfg = async () => {
    if (!selected) return;
    const name = await promptText('Duplicate Configuration', 'Name', `${selected.name} Copy`, (v) => (s.configs.some((c) => c.name === v) ? 'That name is taken.' : undefined));
    if (!name) return;
    const copy: ResultProcessingConfig = { name, purpose: selected.purpose, instances: structuredClone(selected.instances) };
    setS({ ...s, configs: [...s.configs, copy], active: name });
    setSelName(name);
  };

  const renameCfg = async () => {
    if (!selected || isBuiltin) return;
    const name = await promptText('Rename Configuration', 'New Name', selected.name, (v) => (v !== selected.name && s.configs.some((c) => c.name === v) ? 'That name is taken.' : undefined));
    if (!name || name === selected.name) return;
    setS({
      ...s,
      active: s.active === selected.name ? name : s.active,
      configs: s.configs.map((c) => (c.name === selected.name ? { ...c, name } : c)),
    });
    setSelName(name);
  };

  const removeCfg = () => {
    if (!selected || isBuiltin || s.configs.length < 2) return;
    const next = s.configs.filter((c) => c.name !== selected.name);
    setS({ ...s, configs: next, active: s.active === selected.name ? next[0].name : s.active });
    setSelName(next[0].name);
  };

  return (
    <Dialog
      title="Manage Result Processing Configurations"
      subtitle="Create, duplicate, rename, or delete named configurations"
      icon="customize"
      wide
      onCancel={() => close()}
      testId="rp-manage-configs"
      buttons={<><button type="button" className="sq-btn is-primary" onClick={() => close(s)}>Done</button><button type="button" className="sq-btn" onClick={() => close()}>Cancel</button></>}
    >
      <div className="sqr-scroll">
        <table className="sqr-table">
          <thead><tr><th>Configuration Name</th><th>Purpose</th><th>Plug-Ins</th><th>Status</th></tr></thead>
          <tbody>
            {s.configs.map((c) => (
              <tr key={c.name} className={c.name === selected?.name ? 'is-selected' : ''} onClick={() => setSelName(c.name)}>
                <td>{c.name}</td>
                <td>{c.purpose === 'offline' ? 'Offline' : 'Inline'}</td>
                <td>{c.instances.length} ({c.instances.filter((i) => i.enabled).length} enabled)</td>
                <td>{c.name === s.active ? <span className="sqr-kind-pill">Active</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="sqr-row">
        <button type="button" className="sq-btn" onClick={() => void createCfg()}>New...</button>
        <button type="button" className="sq-btn" disabled={!selected} onClick={() => void duplicateCfg()}>Duplicate...</button>
        <button type="button" className="sq-btn" disabled={!selected || isBuiltin} onClick={() => void renameCfg()}>Rename...</button>
        <button type="button" className="sq-btn" disabled={!selected || isBuiltin || s.configs.length < 2} onClick={removeCfg}>Delete</button>
        <button type="button" className="sq-btn is-primary" style={{ marginLeft: 'auto' }} disabled={!selected || selected.name === s.active} onClick={() => selected && setS({ ...s, active: selected.name })}>
          Set Active
        </button>
      </div>
    </Dialog>
  );
}

export async function editInstanceOptions(inst: PluginInstance): Promise<unknown | undefined> {
  if (inst.kind === 'report') return editReportOptions(inst.options as Partial<ReportOptions>);
  if (inst.kind === 'database') return editDatabaseOptions(inst.options as Partial<DatabaseOptions>);
  if (inst.kind === 'offline') return showModal<OfflineOpts>((close) => <OfflineBody initial={inst.options as Partial<OfflineOpts>} close={close} />);
  if (inst.kind === 'customSeq') return showModal<CustomSeqPluginOptions>((close) => <CustomSeqBody initial={inst.options as Partial<CustomSeqPluginOptions>} close={close} />);
  notify('This plug-in has no options.');
  return undefined;
}

const kindPill = (kind: string) => {
  if (kind === 'report') return { text: 'Report', custom: false };
  if (kind === 'database') return { text: 'Database', custom: false };
  if (kind === 'offline') return { text: 'Offline', custom: false };
  if (kind === 'customSeq') return { text: 'Custom .seq', custom: true };
  return { text: kind, custom: true };
};

function Body({ initial, kinds, close }: { initial: ResultProcessingSettings; kinds: PluginKindView[]; close(v?: ResultProcessingSettings): void }) {
  const [s, setS] = useState<ResultProcessingSettings>(initial);
  const [sel, setSel] = useState(0);
  const [summaries, setSummaries] = useState<Record<string, string>>({});
  const cfg = s.configs.find((c) => c.name === s.active) ?? s.configs[0];
  const setCfg = (c: ResultProcessingConfig) => setS({ ...s, configs: s.configs.map((x) => (x.name === cfg.name ? c : x)) });
  const setInst = (i: number, p: Partial<PluginInstance>) => setCfg({ ...cfg, instances: cfg.instances.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  useEffect(() => {
    void window.sq.results.summaries(cfg.instances.map((i) => ({ id: i.id, kind: i.kind, options: i.options }))).then(setSummaries);
  }, [cfg]);

  const label = (k: string) => kinds.find((x) => x.kind === k)?.label ?? k;
  const insert = (kind: string) => {
    const k = kinds.find((x) => x.kind === kind);
    setCfg({
      ...cfg,
      instances: [
        ...cfg.instances,
        {
          id: newInstanceId(kind),
          kind,
          outputName: k?.defaultOutputName ?? kind,
          enabled: true,
          display: kind === 'report',
          newThread: 'no',
          options: DEFAULTS[kind]?.() ?? {},
        },
      ],
    });
    setSel(cfg.instances.length);
  };
  const duplicate = () => {
    const cur = cfg.instances[sel];
    if (!cur) return;
    const copy: PluginInstance = { ...structuredClone(cur), id: newInstanceId(cur.kind), outputName: `${cur.outputName} (Copy)` };
    const list = [...cfg.instances];
    list.splice(sel + 1, 0, copy);
    setCfg({ ...cfg, instances: list });
    setSel(sel + 1);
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
  const manageConfigs = async () => {
    const next = await showModal<ResultProcessingSettings>((c) => <ManageConfigsBody initial={s} close={c} />);
    if (next) setS(next);
  };
  const resetDefaults = async () => {
    const ok = await showModal<boolean>((c) => (
      <Dialog
        title="Reset Result Processing"
        icon="reset"
        onCancel={() => c(false)}
        buttons={<><button type="button" className="sq-btn is-danger" onClick={() => c(true)}>Reset</button><button type="button" className="sq-btn" onClick={() => c(false)}>Cancel</button></>}
      >
        <p>Restore default Report, Database and Offline plug-in configurations?</p>
      </Dialog>
    ));
    if (ok) { setS(defaultSettings()); setSel(0); }
  };
  const openAdvanced = async () => {
    const next = await showModal<ResultProcessingSettings['advanced']>((c) => <AdvancedSettingsBody initial={s.advanced} close={c} />);
    if (next) setS({ ...s, advanced: next });
  };

  const offlinePurpose = cfg.purpose === 'offline';
  const availKinds = kinds.filter((k) => !(offlinePurpose && k.inlineOnly));
  if (!availKinds.some((k) => k.kind === 'customSeq')) {
    availKinds.push({ kind: 'customSeq', label: 'Custom Model Plug-In (.seq)', defaultOutputName: 'Custom Plug-In', inlineOnly: false });
  }

  return (
    <Dialog
      title="Result Processing"
      subtitle={`Configuration: ${cfg.name} (${cfg.purpose === 'offline' ? 'Offline' : 'Inline'})`}
      icon="paneReport"
      wide
      onCancel={() => close()}
      testId="result-processing"
      buttons={
        <>
          <button type="button" className="sq-btn" style={{ marginRight: 'auto' }} onClick={() => void openAdvanced()}>Advanced...</button>
          <button type="button" className="sq-btn is-primary" onClick={() => close(s)} data-testid="rp-ok">OK</button>
          <button type="button" className="sq-btn" onClick={() => close()}>Cancel</button>
        </>
      }
    >
      <div className="sqr-bar">
        <div className="sqr-row">
          <span className="sqr-label">Configuration</span>
          <Select value={s.active} options={s.configs.map((c) => ({ id: c.name, label: c.name }))} onChange={(active) => { setS({ ...s, active }); setSel(0); }} testId="rp-config" />
          <button type="button" className="sq-btn" onClick={() => void addConfig()}>New...</button>
          <button type="button" className="sq-btn" onClick={() => void manageConfigs()}>Manage...</button>
          <button type="button" className="sq-btn" onClick={() => void resetDefaults()}>Reset</button>
        </div>
        <Check
          label="Disable Result Processing for All Executions"
          value={!!s.disabled}
          onChange={(disabled) => setS({ ...s, disabled })}
        />
      </div>

      {s.disabled ? (
        <div className="sqr-banner-warn">
          Result processing is globally disabled. No reports, database logs or custom plug-ins will run until unchecked.
        </div>
      ) : null}

      <div className="sqr-scroll">
        <table className="sqr-table" data-testid="rp-instances">
          <thead>
            <tr>
              <th style={{ width: 64 }}>Enabled</th>
              <th style={{ width: 92 }}>Plug-In</th>
              <th style={{ width: 170 }}>Output Name</th>
              <th>Options</th>
              <th style={{ width: 64 }}>Display</th>
              <th style={{ width: 165 }}>Threading</th>
            </tr>
          </thead>
          <tbody>
            {cfg.instances.map((i, n) => {
              const pill = kindPill(i.kind);
              return (
                <tr key={i.id} className={n === sel ? 'is-selected' : ''} onClick={() => setSel(n)} data-kind={i.kind}>
                  <td><input type="checkbox" checked={i.enabled} onChange={(e) => setInst(n, { enabled: e.target.checked })} aria-label={`Enable ${i.outputName}`} /></td>
                  <td><span className={`sqr-kind-pill${pill.custom ? ' is-custom' : ''}`}>{pill.text}</span></td>
                  <td><input className="sq-input" value={i.outputName} onChange={(e) => setInst(n, { outputName: e.target.value })} title={label(i.kind)} /></td>
                  <td>
                    <div className="sqr-row">
                      <span className="sq-muted" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{summaries[i.id] ?? ''}</span>
                      <button type="button" className="sq-btn is-small" onClick={() => void editInstanceOptions(i).then((o) => { if (o !== undefined) setInst(n, { options: o }); })}>Options...</button>
                    </div>
                  </td>
                  <td>{i.kind === 'report' ? <input type="checkbox" checked={i.display} onChange={(e) => setInst(n, { display: e.target.checked })} aria-label="Display" /> : null}</td>
                  <td>
                    <Select
                      value={i.newThread}
                      options={[{ id: 'no', label: 'Same Thread' }, { id: 'yes', label: 'New Thread' }, { id: 'yesBeforeNextUut', label: 'Finish Before Next UUT' }]}
                      onChange={(newThread) => setInst(n, { newThread })}
                    />
                  </td>
                </tr>
              );
            })}
            {!cfg.instances.length ? (
              <tr><td colSpan={6} className="sq-muted">No plug-in instances in this configuration. Use Insert New below to add one.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="sqr-row">
        <Select
          value={'' as string}
          options={[{ id: '', label: 'Insert New Plug-In...' }, ...availKinds.map((k) => ({ id: k.kind, label: k.label }))]}
          onChange={(k) => { if (k) insert(k); }}
          testId="rp-insert"
        />
        <button type="button" className="sq-btn" disabled={!cfg.instances[sel]} onClick={duplicate}>Duplicate</button>
        <button type="button" className="sq-btn" disabled={!cfg.instances[sel]} onClick={() => { setCfg({ ...cfg, instances: cfg.instances.filter((_x, j) => j !== sel) }); setSel(Math.max(0, sel - 1)); }}>Remove</button>
        <button type="button" className="sq-btn" disabled={sel <= 0} onClick={() => move(-1)}>Move Up</button>
        <button type="button" className="sq-btn" disabled={sel < 0 || sel >= cfg.instances.length - 1} onClick={() => move(1)}>Move Down</button>
      </div>
    </Dialog>
  );
}

export async function openResultProcessing(): Promise<ResultProcessingSettings | undefined> {
  const [view, kinds] = await Promise.all([loadResultsSettings(), window.sq.results.factories()]);
  if (!view) return undefined;
  const next = await showModal<ResultProcessingSettings>((close) => <Body initial={view.processing} kinds={kinds} close={close} />);
  if (!next) return undefined;
  const err = await saveProcessing(next);
  if (err) { notify(err); return undefined; }
  return next;
}
