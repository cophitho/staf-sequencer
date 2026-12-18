// Build Portable Test Distribution dialog: packages a sequence, dependencies, model, isolated Data/Cfg folder,
// Station.tsenv, SHA-256 manifest, and standalone launchers into one executable station folder.
import { useState } from 'react';
import type { DistributionVerifyResult, TestDistributionResult } from '../../shared/ipc/station';
import { notify } from '../shell/store';
import { useDocs } from '../store/docs';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field, Select } from './ui';

function TestDistributionBody({ close }: { close(): void }) {
  const { selection, infos } = useDocs.getState();
  const activePath = selection.docId ? (infos[selection.docId]?.path ?? '') : '';
  const defaultName = activePath ? activePath.replace(/^.*[\\/]/, '').replace(/\.seq$/i, '') + '_Station' : 'STAF_Test_Station';

  const [name, setName] = useState(defaultName);
  const [targetDir, setTargetDir] = useState('');
  const [entrySeqFile, setEntrySeqFile] = useState(activePath);
  const [entrySequence, setEntrySequence] = useState('MainSequence');
  const [entryPoint, setEntryPoint] = useState('Test UUTs');
  const [modelPath, setModelPath] = useState('');
  const [launchMode, setLaunchMode] = useState<'production' | 'editor'>('production');
  const [includeCfg, setIncludeCfg] = useState(true);
  const [includeTasks, setIncludeTasks] = useState(true);
  const [manifest, setManifest] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestDistributionResult | null>(null);
  const [verify, setVerify] = useState<DistributionVerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pickTarget = async () => {
    const r = await window.sq.editor.pickFiles({ title: 'Select Target Distribution Folder', directory: true });
    if (r?.[0]) setTargetDir(r[0]);
  };

  const pickSeq = async () => {
    const r = await window.sq.editor.pickFiles({ title: 'Select Entry Sequence File', extensions: ['seq'] });
    if (r?.[0]) setEntrySeqFile(r[0]);
  };

  const build = async () => {
    setBusy(true);
    setError(null);
    setVerify(null);
    try {
      const r = await window.sq.station.distBuild({
        name,
        targetDir,
        entrySequenceFile: entrySeqFile,
        entrySequence,
        entryPoint: entryPoint || null,
        ...(modelPath.trim() ? { modelPath: modelPath.trim() } : {}),
        launchMode,
        includeStationConfig: includeCfg,
        includeTasksAndProfiles: includeTasks,
        generateManifest: manifest,
      });
      if (!r.ok || !r.result) { setError(r.error ?? 'Failed to build distribution.'); return; }
      setResult(r.result);
      notify(`Distribution built at ${r.result.targetDir}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const verifyExisting = async () => {
    const dir = result?.targetDir || targetDir || (await window.sq.editor.pickFiles({ title: 'Select Distribution Folder to Verify', directory: true }))?.[0];
    if (!dir) return;
    setError(null);
    const v = await window.sq.station.distVerify(dir);
    setVerify(v);
  };

  const launch = async (mode: 'production' | 'editor') => {
    if (!result?.targetDir) return;
    const r = await window.sq.station.distLaunch(result.targetDir, mode);
    if (!r.ok) setError(r.error ?? 'Could not launch distribution.');
    else notify(`Launched ${mode === 'production' ? 'Production OI' : 'Editor'} from ${result.targetDir}`);
  };

  return (
    <DialogFrame
      title="Build Portable Test Distribution"
      subtitle="Creates an isolated station folder with Sequences/, Models/, Data/, Station.tsenv, SHA-256 manifest, and launchers."
      icon="sequenceFile"
      wide
      onCancel={close}
      testId="test-dist-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}

      <Field label="Distribution Name">
        <input className="sqe-input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Entry Sequence (.seq)">
        <div className="sqe-inline">
          <input className="sqe-input" value={entrySeqFile} onChange={(e) => setEntrySeqFile(e.target.value)} placeholder="Select a saved .seq file" />
          <Button small onClick={() => void pickSeq()}>Browse...</Button>
        </div>
      </Field>
      <Field label="Target Folder">
        <div className="sqe-inline">
          <input className="sqe-input" value={targetDir} onChange={(e) => setTargetDir(e.target.value)} placeholder="Empty folder for portable station" />
          <Button small onClick={() => void pickTarget()}>Browse...</Button>
        </div>
      </Field>
      <Field label="Entry Sequence / Entry Point">
        <div className="sqe-inline">
          <input className="sqe-input" value={entrySequence} onChange={(e) => setEntrySequence(e.target.value)} placeholder="MainSequence" />
          <input className="sqe-input" value={entryPoint} onChange={(e) => setEntryPoint(e.target.value)} placeholder="Test UUTs" />
        </div>
      </Field>
      <Field label="Process Model Override">
        <input className="sqe-input" value={modelPath} onChange={(e) => setModelPath(e.target.value)} placeholder="(Leave blank to use file/station model)" />
      </Field>
      <Field label="Default Launch Mode">
        <Select<'production' | 'editor'>
          value={launchMode}
          onChange={setLaunchMode}
          options={[
            { value: 'production', label: 'Production Operator UI (--oi=production)' },
            { value: 'editor', label: 'Sequence Editor' },
          ]}
        />
      </Field>

      <div className="sqe-group-box">
        <Check label="Include current Station Configuration & Globals" checked={includeCfg} onChange={setIncludeCfg} />
        <Check label="Include UI Profiles & Result Processing configuration" checked={includeTasks} onChange={setIncludeTasks} />
        <Check label="Generate SHA-256 Integrity Manifest (manifest.stafdist.json)" checked={manifest} onChange={setManifest} />
      </div>

      <div className="sqe-inline" style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button primary disabled={busy || !entrySeqFile.trim() || !targetDir.trim()} onClick={() => void build()}>
          {busy ? 'Building...' : 'Build Distribution'}
        </Button>
        <Button onClick={() => void verifyExisting()}>Verify Integrity...</Button>
        {result ? (
          <>
            <Button onClick={() => void window.sq.editor.reveal(result.targetDir)}>Open Folder</Button>
            <Button onClick={() => void launch('production')}>Run Production OI</Button>
            <Button onClick={() => void launch('editor')}>Open in Editor</Button>
          </>
        ) : null}
      </div>

      {result ? (
        <div className="sqe-group-box">
          <b>Distribution Created ({result.fileCount} tracked files)</b>
          <div className="sqe-muted">Environment: {result.tsenvPath}</div>
          {result.manifestPath ? <div className="sqe-muted">Manifest: {result.manifestPath}</div> : null}
          {result.warnings.length ? (
            <div className="sqe-flag">{result.warnings.join(' · ')}</div>
          ) : null}
        </div>
      ) : null}

      {verify ? (
        <div className={verify.ok ? 'sqe-banner' : 'sqe-banner is-error'}>
          {verify.ok
            ? `Integrity PASS: all ${verify.checked} files match SHA-256 checksums.`
            : `Integrity FAIL: ${verify.mismatches.length} modified, ${verify.missing.length} missing.`}
        </div>
      ) : null}
    </DialogFrame>
  );
}

export function openTestDistributionDialog(): Promise<void> {
  return openDialog<void>((api) => <TestDistributionBody close={() => api.close()} />).then(() => undefined);
}
