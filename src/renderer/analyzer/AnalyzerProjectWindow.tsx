// Current Sequence Analyzer Project window: Rules (enable, severity, settings, configuration module),
// Options and Files tabs. Edits go straight to the project; main saves it when the project auto-saves.
import { useEffect, useMemo, useState } from 'react';
import type { AnalyzerProject, FormField, RuleConfig, RuleDef } from '../../tools/analyzer/types';
import { Dialog, notify, showModal } from '../shell';
import { analyzeProject, refreshProject, useAnalyzer } from './store';
import './analyzer.css';

export type ProjectTab = 'rules' | 'options' | 'files';
export const useProjectTab = { current: 'rules' as ProjectTab, set: (_t: ProjectTab) => {} };

async function save(project: AnalyzerProject): Promise<void> {
  const r = await window.sq.tools.analyzer.setProject(project);
  if (!r.ok) notify(r.error ?? 'The project could not be saved.');
  await refreshProject();
}

function ruleConfig(p: AnalyzerProject, r: RuleDef): RuleConfig {
  return p.rules[r.id] ?? { enabled: r.defaultEnabled !== false };
}

function SettingInput(props: { field: FormField; onChange(v: unknown): void }) {
  const f = props.field;
  if (f.type === 'boolean') return <input type="checkbox" checked={!!f.value} onChange={(e) => props.onChange(e.target.checked)} />;
  if (f.options) return <select className="sq-input" value={String(f.value ?? '')} onChange={(e) => props.onChange(e.target.value)}>{f.options.map((o) => <option key={o}>{o}</option>)}</select>;
  if (f.type === 'number') return <input className="sq-input" type="number" value={Number(f.value ?? 0)} onChange={(e) => props.onChange(Number(e.target.value))} />;
  if (f.type === 'list') return <textarea className="sq-input" rows={4} value={(f.value as string[] | undefined ?? []).join('\n')} onChange={(e) => props.onChange(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} />;
  return <input className="sq-input" value={String(f.value ?? '')} onChange={(e) => props.onChange(e.target.value)} />;
}

/** The rule configuration module's form, as a modal. */
async function configureRule(rule: RuleDef): Promise<void> {
  const r = await window.sq.tools.analyzer.configForm(rule.id);
  if (!r.ok || !r.value) { notify(r.error ?? 'This rule has no configuration.'); return; }
  const fields = r.value;
  const values = await showModal<Record<string, unknown>>((close) => <ConfigForm title={`Configure ${rule.name}`} fields={fields} close={close} />);
  if (!values) return;
  const a = await window.sq.tools.analyzer.configApply(rule.id, values);
  if (!a.ok) notify(a.error ?? 'The configuration was not applied.');
  await refreshProject();
}

function ConfigForm(p: { title: string; fields: FormField[]; close(v?: Record<string, unknown>): void }) {
  const [vals, setVals] = useState<Record<string, unknown>>(Object.fromEntries(p.fields.map((f) => [f.name, f.value])));
  return (
    <Dialog title={p.title} onCancel={() => p.close()} buttons={<>
      <button type="button" className="sq-btn is-primary" onClick={() => p.close(vals)}>OK</button>
      <button type="button" className="sq-btn" onClick={() => p.close()}>Cancel</button></>}>
      {p.fields.map((f) => (
        <label key={f.name} className="sq-form-row"><span>{f.label}</span>
          <SettingInput field={{ ...f, value: vals[f.name] }} onChange={(v) => setVals({ ...vals, [f.name]: v })} />
        </label>
      ))}
    </Dialog>
  );
}

function RulesTab({ project, rules }: { project: AnalyzerProject; rules: RuleDef[] }) {
  const [sel, setSel] = useState<string | null>(rules[0]?.id ?? null);
  const cats = useMemo(() => {
    const by = new Map<string, RuleDef[]>();
    for (const r of rules) by.set(r.category, [...(by.get(r.category) ?? []), r]);
    return [...by];
  }, [rules]);
  const rule = rules.find((r) => r.id === sel);
  const cfg = rule ? ruleConfig(project, rule) : undefined;
  const setCfg = (r: RuleDef, c: RuleConfig) => void save({ ...project, rules: { ...project.rules, [r.id]: c } });
  return (
    <div className="an-rules">
      <div className="list" data-testid="analyzer-rules">
        {cats.map(([cat, list]) => (
          <div key={cat}>
            <div className="cat">{cat}</div>
            {list.map((r) => {
              const c = ruleConfig(project, r);
              return (
                <div key={r.id} className={`rule${sel === r.id ? ' sel' : ''}`} onClick={() => setSel(r.id)}>
                  <input type="checkbox" aria-label={`Enable ${r.name}`} checked={c.enabled} disabled={r.locked} onChange={(e) => setCfg(r, { ...c, enabled: e.target.checked })} />
                  <span>{r.name}</span>
                  <span className={`sev an-sev-${c.severity ?? r.severity}`}>{c.severity ?? r.severity}</span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="an-detail">
        {rule && cfg ? (
          <>
            <h3>{rule.name}</h3>
            <p>{rule.description}</p>
            <p className="muted">{rule.id}{rule.source && rule.source !== 'builtin' ? `, from ${rule.source}` : ''}{rule.locked ? '. This rule cannot be turned off.' : ''}</p>
            <label className="sq-form-row"><span>Severity</span>
              <select className="sq-input" value={cfg.severity ?? rule.severity} onChange={(e) => setCfg(rule, { ...cfg, severity: e.target.value as RuleConfig['severity'] })}>
                <option value="error">Error</option><option value="warning">Warning</option><option value="info">Info</option>
              </select>
            </label>
            {(rule.settings ?? []).map((s) => (
              <label key={s.name} className="sq-form-row" title={s.description}><span>{s.label ?? s.name}</span>
                <SettingInput field={{ name: s.name, label: s.label ?? s.name, type: s.type, options: s.options, value: cfg.settings?.[s.name] ?? s.default }}
                  onChange={(v) => setCfg(rule, { ...cfg, settings: { ...cfg.settings, [s.name]: v as never } })} />
              </label>
            ))}
            {rule.configModule ? <button type="button" className="sq-btn" onClick={() => void configureRule(rule)}>Configure...</button> : null}
          </>
        ) : <p className="muted">Select a rule.</p>}
      </div>
    </div>
  );
}

function OptionsTab({ project }: { project: AnalyzerProject }) {
  const o = project.options;
  const set = (patch: Partial<typeof o>) => void save({ ...project, options: { ...o, ...patch } });
  const box = (key: 'analyzeSkippedSteps' | 'analyzeSubsequences' | 'analyzeModelFiles' | 'autoSave' | 'analyzeBeforeExecuting', label: string) => (
    <label className="sq-form-row" key={key}><span>{label}</span><input type="checkbox" checked={o[key] !== false && !!(o[key] ?? key === 'analyzeBeforeExecuting')} onChange={(e) => set({ [key]: e.target.checked })} /></label>
  );
  return (
    <div>
      <label className="sq-form-row"><span>Project name</span><input className="sq-input" value={project.name} onChange={(e) => void save({ ...project, name: e.target.value })} /></label>
      {box('analyzeSkippedSteps', 'Analyze skipped steps')}
      {box('analyzeSubsequences', 'Analyze called sequence files')}
      {box('analyzeModelFiles', 'Analyze process model files')}
      {box('analyzeBeforeExecuting', 'Analyze file before executing')}
      {box('autoSave', 'Save the project automatically')}
      <label className="sq-form-row"><span>Target platform</span>
        <select className="sq-input" value={o.targetPlatform ?? ''} onChange={(e) => set({ targetPlatform: (e.target.value || undefined) as typeof o.targetPlatform })}>
          <option value="">This computer</option><option value="win32">Windows</option><option value="darwin">macOS</option><option value="linux">Linux</option>
        </select>
      </label>
      <label className="sq-form-row"><span>Custom rule files</span>
        <textarea className="sq-input" rows={3} value={project.customRuleFiles.join('\n')} onChange={(e) => void save({ ...project, customRuleFiles: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} />
      </label>
    </div>
  );
}

function FilesTab({ project }: { project: AnalyzerProject }) {
  const add = async (folders: boolean) => { const r = await window.sq.tools.analyzer.addFiles(folders); if (r.ok && r.value) useAnalyzer.setState({ info: r.value }); };
  return (
    <div>
      <div className="an-bar">
        <button type="button" className="sq-btn" onClick={() => void add(false)}>Add Files...</button>
        <button type="button" className="sq-btn" onClick={() => void add(true)}>Add Folder...</button>
        <button type="button" className="sq-btn is-primary" disabled={!project.files.length} onClick={() => void analyzeProject()}>Analyze Project</button>
      </div>
      {project.files.length ? (
        <ul className="an-files" data-testid="analyzer-files">
          {project.files.map((f, i) => (
            <li key={f.path}><span className="p" title={f.path}>{f.path}{f.recurse ? ' (with subfolders)' : ''}</span>
              <button type="button" className="sq-btn" onClick={() => void save({ ...project, files: project.files.filter((_, j) => j !== i) })}>Remove</button></li>
          ))}
        </ul>
      ) : <p className="an-empty">No files yet. Add sequence files, workspaces or folders to analyze them together.</p>}
      {project.ignored.length ? <p className="muted">{project.ignored.length} ignored messages. Show them from the Analysis Results pane.</p> : null}
    </div>
  );
}

export function AnalyzerProjectWindow() {
  const info = useAnalyzer((s) => s.info);
  const [tab, setTab] = useState<ProjectTab>(useProjectTab.current);
  useEffect(() => { useProjectTab.set = (t) => { useProjectTab.current = t; setTab(t); }; void refreshProject(); }, []);
  const call = async (p: Promise<{ ok: boolean; error?: string; value?: unknown }>) => { const r = await p; if (!r.ok && r.error) notify(r.error); await refreshProject(); };
  return (
    <div className="an" data-testid="analyzer-project">
      <div className="an-bar">
        <button type="button" className="sq-btn" onClick={() => void window.sq.tools.analyzer.newProject().then((i) => useAnalyzer.setState({ info: i }))}>New</button>
        <button type="button" className="sq-btn" onClick={() => void call(window.sq.tools.analyzer.openProject())}>Open...</button>
        <button type="button" className="sq-btn" onClick={() => void call(window.sq.tools.analyzer.saveProject())}>Save</button>
        <button type="button" className="sq-btn" onClick={() => void call(window.sq.tools.analyzer.saveProject(true))}>Save As...</button>
        <span className="an-status">{info ? info.path : ''}</span>
      </div>
      {info?.errors.length ? <div className="an-error">{info.errors.join(' ')}</div> : null}
      <div className="an-tabs">
        {(['rules', 'options', 'files'] as const).map((t) => <button key={t} type="button" className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'rules' ? 'Rules' : t === 'options' ? 'Options' : 'Files'}</button>)}
      </div>
      <div className="an-body">
        {!info ? <p className="an-empty">Loading the analyzer project.</p>
          : tab === 'rules' ? <RulesTab project={info.project} rules={info.rules} />
            : tab === 'options' ? <OptionsTab project={info.project} /> : <FilesTab project={info.project} />}
      </div>
    </div>
  );
}
