// Plug-In Creator Wizard dialog: scaffolds ready-to-run STAF plug-ins in seconds:
//   - Result / MES Plug-In (.seq) with optional auto-registration in Result Processing
//   - .NET HAL / Instrument Driver (.csproj + C# XML-doc class + smoke test .seq)
//   - Python HAL / Instrument Driver (.py typed class + smoke test .seq)
//   - Feature Call Pack (.featurecalls.json)
import { useState } from 'react';
import type { PluginScaffoldKind, PluginScaffoldResult } from '../../tools/plugins/scaffold';
import { notify } from '../shell/store';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field } from './ui';

const TEMPLATES: { kind: PluginScaffoldKind; title: string; summary: string }[] = [
  {
    kind: 'resultSeq',
    title: 'Result / MES Plug-In (.seq)',
    summary: 'Implements Model Plugin - Begin, UUT Start, UUT Done, and End callbacks.',
  },
  {
    kind: 'dotnetDriver',
    title: '.NET HAL Driver (.csproj + C#)',
    summary: 'Typed .NET 8 driver with XML docstrings (auto-picked by STAF) and smoke test .seq.',
  },
  {
    kind: 'pythonDriver',
    title: 'Python HAL Driver (.py)',
    summary: 'Typed Python instrument driver with SIM:: support and smoke test .seq.',
  },
  {
    kind: 'featureCallPack',
    title: 'Feature Call Pack (.json)',
    summary: 'Portable palette pack importable via Tools > Feature Calls....',
  },
];

function PluginCreatorBody({ close }: { close(): void }) {
  const [kind, setKind] = useState<PluginScaffoldKind>('resultSeq');
  const [name, setName] = useState('CustomMesPlugin');
  const [author, setAuthor] = useState('STAF Automations');
  const [outputDir, setOutputDir] = useState('');
  const [includeMesExport, setIncludeMesExport] = useState(true);
  const [registerInRp, setRegisterInRp] = useState(true);
  const [openSeq, setOpenSeq] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PluginScaffoldResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pickOutput = async () => {
    const r = await window.sq.editor.pickFiles({ title: 'Select Output Folder for Plug-In', directory: true });
    if (r?.[0]) setOutputDir(r[0]);
  };

  const generate = async () => {
    if (!name.trim()) { setError('Plug-in name is required.'); return; }
    if (!outputDir.trim()) { setError('Choose an output folder.'); return; }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await window.sq.editor.scaffoldPlugin({
        kind,
        name: name.trim(),
        author: author.trim(),
        outputDir: outputDir.trim(),
        includeMesExport,
        registerInResultProcessing: kind === 'resultSeq' && registerInRp,
      });
      if (!res.ok || !res.result) { setError(res.error ?? 'Failed to scaffold plug-in.'); return; }
      setResult(res.result);
      notify(res.result.summary);
      if (openSeq && res.result.primarySeqPath) {
        await window.sq.doc.open(res.result.primarySeqPath);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogFrame
      title="Plug-In Creator Wizard"
      subtitle="Scaffold production-ready Result/MES plug-ins, HAL instrument drivers, or Feature Call Packs."
      icon="customize"
      wide
      onCancel={close}
      testId="plugin-creator-dialog"
    >
      {error ? <div className="sqe-banner is-error" role="alert">{error}</div> : null}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8, marginBottom: 12 }}>
        {TEMPLATES.map((tpl) => {
          const active = kind === tpl.kind;
          return (
            <button
              key={tpl.kind}
              type="button"
              onClick={() => {
                setKind(tpl.kind);
                setResult(null);
                if (tpl.kind === 'resultSeq') setName('CustomMesPlugin');
                else if (tpl.kind === 'dotnetDriver') setName('PowerSupply');
                else if (tpl.kind === 'pythonDriver') setName('ThermalChamber');
                else setName('LabFeaturePack');
              }}
              style={{
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 4,
                border: active ? '2px solid var(--accent)' : '1px solid var(--border)',
                background: 'var(--pane-bg)',
                color: 'var(--fg)',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <strong style={{ fontSize: 'var(--fs-small)' }}>{tpl.title}</strong>
              <span className="sqe-muted" style={{ fontSize: 'var(--fs-small)' }}>{tpl.summary}</span>
            </button>
          );
        })}
      </div>

      <Field label="Plug-In / Driver Name">
        <input className="sqe-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. CustomMesPlugin" />
      </Field>
      <Field label="Author">
        <input className="sqe-input" value={author} onChange={(e) => setAuthor(e.target.value)} />
      </Field>
      <Field label="Output Folder">
        <div className="sqe-inline">
          <input className="sqe-input" value={outputDir} onChange={(e) => setOutputDir(e.target.value)} placeholder="Parent directory where the plug-in folder will be created" />
          <Button small onClick={() => void pickOutput()}>Browse...</Button>
        </div>
      </Field>

      <div className="sqe-group-box">
        {kind === 'resultSeq' ? (
          <>
            <Check label="Include MES: Export TestRun Result step in UUT Done" checked={includeMesExport} onChange={setIncludeMesExport} />
            <Check label="Register automatically in active Result Processing configuration" checked={registerInRp} onChange={setRegisterInRp} />
          </>
        ) : null}
        {kind !== 'featureCallPack' ? (
          <Check label="Open generated .seq file in editor after creation" checked={openSeq} onChange={setOpenSeq} />
        ) : null}
      </div>

      <div className="sqe-inline" style={{ gap: 8, marginTop: 8 }}>
        <Button primary disabled={busy || !name.trim() || !outputDir.trim()} onClick={() => void generate()}>
          {busy ? 'Generating...' : 'Create Plug-In'}
        </Button>
        {result ? (
          <Button onClick={() => void window.sq.editor.reveal(result.pluginDir)}>Open Folder</Button>
        ) : null}
      </div>

      {result ? (
        <div className="sqe-group-box" style={{ marginTop: 10 }}>
          <strong>{result.summary}</strong>
          <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)', marginTop: 4 }}>{result.pluginDir}</div>
          <ul style={{ margin: '6px 0 0 18px', padding: 0, fontSize: 'var(--fs-small)' }}>
            {result.files.map((f) => <li key={f}><code>{f}</code></li>)}
          </ul>
        </div>
      ) : null}
    </DialogFrame>
  );
}

export function openPluginCreator(): Promise<void> {
  return openDialog<void>((api) => <PluginCreatorBody close={api.close} />);
}
