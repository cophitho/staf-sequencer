// Reference Framework Wizard dialog: generates a clean-room 2-tier manufacturing test framework:
//   01_Library/ (01_HAL, 02_Plugins, 03_Public FeatureCalls, 04_OperatorUI)
//   02_Projects/<ProjectName>/ (Station.tsenv, Config/, Sequences/MainTest.seq)
import { useState } from 'react';
import type { FrameworkScaffoldResult } from '../../tools/framework/scaffold';
import { notify } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field } from './ui';

function FrameworkWizardBody({ close }: { close(): void }) {
  const [projectName, setProjectName] = useState('SampleECU');
  const [targetDir, setTargetDir] = useState('');
  const [stationId, setStationId] = useState('STAF-STATION-01');
  const [includeAutomotive, setIncludeAutomotive] = useState(true);
  const [includeMesPlugin, setIncludeMesPlugin] = useState(true);
  const [openMainSeq, setOpenMainSeq] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FrameworkScaffoldResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pickTarget = async () => {
    const r = await window.sq.editor.pickFiles({ title: 'Select Target Folder for Framework', directory: true });
    if (r?.[0]) setTargetDir(r[0]);
  };

  const generate = async () => {
    if (!projectName.trim()) { setError('Project name is required.'); return; }
    if (!targetDir.trim()) { setError('Choose a target folder.'); return; }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await window.sq.editor.scaffoldFramework({
        projectName: projectName.trim(),
        targetDir: targetDir.trim(),
        stationId: stationId.trim() || 'STAF-STATION-01',
        includeAutomotive,
        includeMesPlugin,
      });
      if (!res.ok || !res.result) { setError(res.error ?? 'Failed to scaffold framework.'); return; }
      setResult(res.result);
      notify(`Created STAF Reference Framework "${projectName}" (${res.result.files.length} files).`);
      if (openMainSeq && res.result.mainSeqPath) {
        await window.sq.doc.open(res.result.mainSeqPath);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogFrame
      title="New STAF Reference Framework Project"
      subtitle="Creates a 2-tier 01_Library/ + 02_Projects/<Project>/ layout with Station.tsenv, HAL drivers, MES plug-in, and runnable MainTest.seq."
      icon="sequenceFile"
      wide
      onCancel={close}
      testId="framework-wizard-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}

      <Field label="Project Name">
        <input className="sqe-input" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="e.g. SampleECU" />
      </Field>
      <Field label="Target Folder">
        <div className="sqe-inline">
          <input className="sqe-input" value={targetDir} onChange={(e) => setTargetDir(e.target.value)} placeholder="Folder where 01_Library/ and 02_Projects/ will be created" />
          <Button small onClick={() => void pickTarget()}>Browse...</Button>
        </div>
      </Field>
      <Field label="Station ID">
        <input className="sqe-input" value={stationId} onChange={(e) => setStationId(e.target.value)} placeholder="STAF-STATION-01" />
      </Field>

      <div className="sqe-group-box">
        <Check label="Include Automotive CAN / UDS / XCP simulation steps in MainTest.seq" checked={includeAutomotive} onChange={setIncludeAutomotive} />
        <Check label="Include MES TestRun Result Plug-In (01_Library/02_Plugins/STAF_MES_TestRun_Plugin.seq)" checked={includeMesPlugin} onChange={setIncludeMesPlugin} />
        <Check label="Open generated MainTest.seq in editor after creation" checked={openMainSeq} onChange={setOpenMainSeq} />
      </div>

      <div className="sqe-inline" style={{ gap: 8, marginTop: 8 }}>
        <Button primary disabled={busy || !projectName.trim() || !targetDir.trim()} onClick={() => void generate()}>
          {busy ? 'Generating...' : 'Create Framework Project'}
        </Button>
        {result ? (
          <Button onClick={() => void window.sq.editor.reveal(result.rootDir)}>Open Folder</Button>
        ) : null}
      </div>

      {result ? (
        <div className="sqe-group-box" style={{ marginTop: 10 }}>
          <strong>Framework Created ({result.files.length} files)</strong>
          <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)', marginTop: 4 }}>
            Environment: <code>{result.envPath}</code>
          </div>
          <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>
            Main Sequence: <code>{result.mainSeqPath}</code>
          </div>
          {result.pluginSeqPath ? (
            <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>
              MES Plug-In: <code>{result.pluginSeqPath}</code>
            </div>
          ) : null}
        </div>
      ) : null}
    </DialogFrame>
  );
}

export function openFrameworkWizard(): Promise<void> {
  return openDialog<void>((api) => <FrameworkWizardBody close={api.close} />);
}
