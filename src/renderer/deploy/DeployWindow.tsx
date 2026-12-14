// Deployment Utility window: Mode, System Source, Distributed Files, Installer Options and Build Status tabs
// over a .tsqd spec, with Load, Save, Save As, New, Analyze, Build and Done.
import { useEffect, useState, type ReactNode } from 'react';
import type { InstallerKind } from '../../tools/deploy/spec';
import { dock } from '../shell';
import { analyzeSpec, buildSpec, edit, loadSpec, newSpec, saveSpec, startDeployMirror, useDeploy, type DeployTab } from './store';
import './deploy.css';

const TABS: [DeployTab, string][] = [['mode', 'Mode'], ['source', 'System Source'], ['files', 'Distributed Files'], ['installer', 'Installer Options'], ['status', 'Build Status']];
const KINDS: [InstallerKind, string][] = [['nsis', 'Windows installer (NSIS)'], ['pkg', 'macOS package (pkgbuild)'], ['deb', 'Debian package (.deb)'], ['rpm', 'Red Hat package (.rpm)']];
const reasonText: Record<string, string> = {
  source: 'In the source folder', workspace: 'In the workspace', codeModule: 'Code module', sequenceFile: 'Called sequence file', substep: 'Step type substep',
  model: 'Process model', dataFile: 'Data file', manual: 'Added by hand', config: 'Station configuration',
};

function Row(p: { label: string; children: ReactNode; browse?: () => Promise<string | null>; onBrowse?(v: string): void }) {
  return (
    <label className={p.browse ? 'dp-row' : 'dp-row two'}><span>{p.label}</span>{p.children}
      {p.browse ? <button type="button" className="sq-btn" onClick={() => void p.browse!().then((v) => { if (v) p.onBrowse?.(v); })}>Browse...</button> : null}
    </label>
  );
}
const pick = (kind: 'folder' | 'workspace' | 'file' | 'manifest', title: string) => window.sq.tools.deploy.pick(kind, title);
const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);

function ModeTab() {
  const spec = useDeploy((s) => s.spec)!;
  return (
    <>
      <fieldset><legend>Deployment</legend>
        <Row label="Name"><input className="sq-input" value={spec.name} onChange={(e) => edit((s) => ({ ...s, name: e.target.value }))} /></Row>
        <label className="dp-check"><input type="radio" checked={spec.mode === 'full'} onChange={() => edit((s) => ({ ...s, mode: 'full' }))} /> Full deployment: everything the test system needs</label>
        <label className="dp-check"><input type="radio" checked={spec.mode === 'patch'} onChange={() => edit((s) => ({ ...s, mode: 'patch' }))} /> Patch: only files that changed since a full deployment</label>
        {spec.mode === 'patch' ? (
          <Row label="Full deployment manifest" browse={() => pick('manifest', 'deployment.json of the full deployment')} onBrowse={(v) => edit((s) => ({ ...s, patchBase: v }))}>
            <input className="sq-input" value={spec.patchBase ?? ''} onChange={(e) => edit((s) => ({ ...s, patchBase: e.target.value }))} />
          </Row>
        ) : null}
        <p className="dp-note">A patch cannot remove files that the full deployment installed.</p>
      </fieldset>
      <fieldset><legend>Target</legend>
        <Row label="Target platform">
          <select className="sq-input" value={spec.targetPlatform ?? ''} onChange={(e) => edit((s) => ({ ...s, targetPlatform: (e.target.value || undefined) as typeof s.targetPlatform }))}>
            <option value="">This computer</option><option value="win32">Windows</option><option value="darwin">macOS</option><option value="linux">Linux</option>
          </select>
        </Row>
      </fieldset>
    </>
  );
}

function SourceTab() {
  const spec = useDeploy((s) => s.spec)!;
  const src = spec.source;
  return (
    <>
      <fieldset><legend>Source</legend>
        <label className="dp-check"><input type="radio" checked={src.kind === 'workspace'} onChange={() => edit((s) => ({ ...s, source: { ...s.source, kind: 'workspace' } }))} /> Deploy files from a workspace</label>
        <label className="dp-check"><input type="radio" checked={src.kind === 'directory'} onChange={() => edit((s) => ({ ...s, source: { ...s.source, kind: 'directory' } }))} /> Deploy files from a folder</label>
        <Row label={src.kind === 'workspace' ? 'Workspace file' : 'Folder'} browse={() => pick(src.kind === 'workspace' ? 'workspace' : 'folder', 'System source')} onBrowse={(v) => edit((s) => ({ ...s, source: { ...s.source, path: v } }))}>
          <input className="sq-input" value={src.path} onChange={(e) => edit((s) => ({ ...s, source: { ...s.source, path: e.target.value } }))} />
        </Row>
        {src.kind === 'directory' ? <label className="dp-check"><input type="checkbox" checked={src.includeSubdirs} onChange={(e) => edit((s) => ({ ...s, source: { ...s.source, includeSubdirs: e.target.checked } }))} /> Include subfolders</label> : null}
      </fieldset>
      <fieldset><legend>Output</legend>
        <Row label="Deployable image folder" browse={() => pick('folder', 'Image folder')} onBrowse={(v) => edit((s) => ({ ...s, imageDir: v }))}>
          <input className="sq-input" value={spec.imageDir} onChange={(e) => edit((s) => ({ ...s, imageDir: e.target.value }))} />
        </Row>
        <Row label="Station configuration folder" browse={() => pick('folder', 'Station configuration folder')} onBrowse={(v) => edit((s) => ({ ...s, stationConfigDir: v }))}>
          <input className="sq-input" placeholder="Leave empty to keep the target's configuration" value={spec.stationConfigDir ?? ''} onChange={(e) => edit((s) => ({ ...s, stationConfigDir: e.target.value || undefined }))} />
        </Row>
        <Row label="Search directories"><textarea className="sq-input" rows={3} value={spec.searchDirectories.map((d) => d.path).join('\n')} onChange={(e) => edit((s) => ({ ...s, searchDirectories: lines(e.target.value).map((path) => ({ path, searchSubdirs: true })) }))} /></Row>
      </fieldset>
    </>
  );
}

function FilesTab() {
  const { spec, result, running } = useDeploy();
  const items = result?.analysis?.items ?? [];
  const override = (source: string, include: boolean) => edit((s) => ({ ...s, files: [...s.files.filter((f) => f.source !== source), { ...s.files.find((f) => f.source === source), source, include }] }));
  return (
    <>
      <div className="dp-status">
        <button type="button" className="sq-btn" disabled={!!running} onClick={() => void analyzeSpec()}>Analyze Source Files</button>
        <span className="dp-note">{result?.analysis ? `${items.filter((i) => i.include).length} files to deploy, ${result.analysis.missing.length} missing, ${result.analysis.dynamic.length} chosen at run time` : 'Analyze to list every file the test system needs.'}</span>
      </div>
      {items.length ? (
        <table className="dp-files" data-testid="deploy-files">
          <thead><tr><th>Include</th><th>Installs to</th><th>Why</th><th>Source</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.source} className={i.include ? '' : 'off'}>
                <td><input type="checkbox" aria-label={`Include ${i.dest}`} checked={i.include} onChange={(e) => override(i.source, e.target.checked)} /></td>
                <td title={i.dest}>{i.dest}</td>
                <td>{reasonText[i.reason] ?? i.reason}</td>
                <td title={i.source}>{i.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <fieldset style={{ marginTop: 10 }}><legend>More files</legend>
        <p className="dp-note">Add files that sequences choose at run time; the analysis flags them but cannot find them.</p>
        <Row label="Extra files"><textarea className="sq-input" rows={3} value={spec!.extraFiles.join('\n')} onChange={(e) => edit((s) => ({ ...s, extraFiles: lines(e.target.value) }))} /></Row>
        <Row label="Exclude patterns"><textarea className="sq-input" rows={3} value={spec!.excludes.join('\n')} onChange={(e) => edit((s) => ({ ...s, excludes: lines(e.target.value) }))} /></Row>
        <Row label="Move destinations"><textarea className="sq-input" rows={2} placeholder="from => to, one per line" value={spec!.pathMap.map((m) => `${m.from} => ${m.to}`).join('\n')}
          onChange={(e) => edit((s) => ({ ...s, pathMap: lines(e.target.value).map((l) => l.split('=>').map((x) => x.trim())).filter((p) => p.length === 2).map(([from, to]) => ({ from, to })) }))} /></Row>
      </fieldset>
    </>
  );
}

function InstallerTab() {
  const spec = useDeploy((s) => s.spec)!;
  const i = spec.installer;
  const set = (patch: Partial<typeof i>) => edit((s) => ({ ...s, installer: { ...s.installer, ...patch } }));
  return (
    <>
      <fieldset><legend>Installers</legend>
        {KINDS.map(([k, label]) => (
          <label key={k} className="dp-check"><input type="checkbox" checked={spec.installers.includes(k)} onChange={(e) => edit((s) => ({ ...s, installers: e.target.checked ? [...s.installers, k] : s.installers.filter((x) => x !== k) }))} /> {label}</label>
        ))}
        <label className="dp-check"><input type="checkbox" checked={spec.buildInstallers} onChange={(e) => edit((s) => ({ ...s, buildInstallers: e.target.checked }))} /> Build the installers where the tool is installed (otherwise write recipes only)</label>
        <Row label="Installer folder" browse={() => pick('folder', 'Installer folder')} onBrowse={(v) => edit((s) => ({ ...s, installerDir: v }))}>
          <input className="sq-input" value={spec.installerDir} onChange={(e) => edit((s) => ({ ...s, installerDir: e.target.value }))} />
        </Row>
      </fieldset>
      <fieldset><legend>Product</legend>
        <Row label="Product name"><input className="sq-input" value={i.productName} onChange={(e) => set({ productName: e.target.value })} /></Row>
        <Row label="Version"><input className="sq-input" value={i.version} onChange={(e) => set({ version: e.target.value })} /></Row>
        <Row label="Manufacturer"><input className="sq-input" value={i.manufacturer} onChange={(e) => set({ manufacturer: e.target.value })} /></Row>
        <Row label="Identifier"><input className="sq-input" placeholder="com.example.station" value={i.identifier} onChange={(e) => set({ identifier: e.target.value })} /></Row>
        <Row label="Installation folder"><input className="sq-input" placeholder="Platform default" value={i.installDir} onChange={(e) => set({ installDir: e.target.value })} /></Row>
        <Row label="Sequence to run"><input className="sq-input" placeholder="MainSequence.seq" value={i.entryFile ?? ''} onChange={(e) => set({ entryFile: e.target.value || undefined })} /></Row>
        <Row label="License file" browse={() => pick('file', 'License file')} onBrowse={(v) => set({ license: v })}><input className="sq-input" value={i.license ?? ''} onChange={(e) => set({ license: e.target.value || undefined })} /></Row>
      </fieldset>
      <fieldset><legend>Runtime</legend>
        <label className="dp-check"><input type="checkbox" checked={i.includeRuntime} onChange={(e) => set({ includeRuntime: e.target.checked })} /> Include the Test Sequencer runtime (engine and operator interfaces)</label>
        {i.includeRuntime ? (
          <Row label="Runtime folder" browse={() => pick('folder', 'Test Sequencer runtime folder')} onBrowse={(v) => set({ runtimePath: v })}>
            <input className="sq-input" value={i.runtimePath ?? ''} onChange={(e) => set({ runtimePath: e.target.value || undefined })} />
          </Row>
        ) : null}
      </fieldset>
    </>
  );
}

function StatusTab() {
  const { log, progress, running, result } = useDeploy();
  const [sel, setSel] = useState<number | null>(null);
  const entry = log.find((e) => e.n === sel);
  return (
    <>
      <div className="dp-status">
        <div className="dp-progress" role="progressbar" aria-valuenow={progress.value}><div style={{ width: `${progress.value}%` }} /></div>
        <button type="button" className="sq-btn" disabled={!running} onClick={() => void window.sq.tools.deploy.abort()}>Abort</button>
        <button type="button" className="sq-btn" disabled={!log.length} onClick={() => void window.sq.tools.deploy.saveLog(log)}>Save Log...</button>
      </div>
      <div className="dp-note" data-testid="deploy-status">{running ? progress.text : result ? (result.ok ? `Build complete. ${result.warnings} warnings.` : `${result.errors} errors, ${result.warnings} warnings.`) : 'Not built yet.'}</div>
      <table className="dp-log" data-testid="deploy-log">
        <thead><tr><th>#</th><th>Sev</th><th>Code</th><th>Message</th></tr></thead>
        <tbody>
          {log.map((e) => (
            <tr key={e.n} className={`${sel === e.n ? 'sel' : ''}${e.bold ? ' bold' : ''}`} onClick={() => setSel(e.n)}>
              <td>{e.n}</td><td className={`dp-sev-${e.severity}`}>{e.severity}</td><td>{e.code}</td><td title={e.message}>{e.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="dp-details" aria-label="Additional details">{entry ? [entry.message, ...(entry.details ?? [])].join('\n') : 'Select a row to see its details.'}</div>
      {result?.installers.length ? (
        <ul>{result.installers.map((i) => <li key={i.kind}>{i.kind}: {i.built ?? i.skipped ?? i.error} <span className="dp-note">({i.recipe})</span></li>)}</ul>
      ) : null}
    </>
  );
}

export function DeployWindow() {
  const { spec, tab, running, path, dirty } = useDeploy();
  useEffect(() => { startDeployMirror(); if (!useDeploy.getState().spec) void newSpec(); }, []);
  if (!spec) return <div className="dp" data-testid="deploy-window" />;
  return (
    <div className="dp" data-testid="deploy-window">
      <div className="dp-tabs">
        {TABS.map(([t, label]) => <button key={t} type="button" className={tab === t ? 'on' : ''} onClick={() => useDeploy.setState({ tab: t })}>{label}</button>)}
      </div>
      <div className="dp-body">
        {tab === 'mode' ? <ModeTab /> : tab === 'source' ? <SourceTab /> : tab === 'files' ? <FilesTab /> : tab === 'installer' ? <InstallerTab /> : <StatusTab />}
      </div>
      <div className="dp-buttons">
        <button type="button" className="sq-btn" onClick={() => void loadSpec()}>Load...</button>
        <button type="button" className="sq-btn" onClick={() => void saveSpec()}>Save</button>
        <button type="button" className="sq-btn" onClick={() => void saveSpec(true)}>Save As...</button>
        <button type="button" className="sq-btn" onClick={() => void newSpec()}>New</button>
        <span className="grow dp-note" title={path ?? ''}>{path ? `${path.split(/[\\/]/).pop()}${dirty ? ' (changed)' : ''}` : 'Not saved'}</span>
        <button type="button" className="sq-btn is-primary" disabled={!!running || !spec.source.path} onClick={() => void buildSpec()}>Build</button>
        <button type="button" className="sq-btn" onClick={() => dock.closePane('tools.deploy')}>Done</button>
      </div>
    </div>
  );
}
