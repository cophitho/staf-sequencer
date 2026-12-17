// Configure > Model Options dialog box: configures Parallel/Batch sockets, UUT banner, and model behavior.
import { useState } from 'react';
import { invoke } from '../shell/commandState';
import { saveStationOptions, useStation } from '../variables/stationStore';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field } from './ui';

export interface ModelOptionsResult {
  numTestSockets: number;
  parallelShowUutDlg: boolean;
  batchTileWindows: boolean;
  discardResults: boolean;
  showUutBanner: boolean;
}

function ModelOptionsBody(props: {
  initial?: Partial<ModelOptionsResult>;
  close(r?: ModelOptionsResult): void;
}) {
  const opts = useStation((s) => s.options);
  const activeModel = useStation((s) => s.activeModel);
  const m = opts.model;
  const [numSockets, setNumSockets] = useState(String(props.initial?.numTestSockets ?? m.numTestSockets ?? 2));
  const [parallelDlg, setParallelDlg] = useState(props.initial?.parallelShowUutDlg ?? m.parallelShowUutDlg ?? true);
  const [tileBatch, setTileBatch] = useState(props.initial?.batchTileWindows ?? m.batchTileWindows ?? true);
  const [discard, setDiscard] = useState(props.initial?.discardResults ?? m.discardResults ?? false);
  const [banner, setBanner] = useState(props.initial?.showUutBanner ?? m.showUutBanner ?? true);

  const ok = async () => {
    const n = Math.max(1, Math.min(64, Math.floor(Number(numSockets) || 1)));
    const next: ModelOptionsResult = {
      numTestSockets: n,
      parallelShowUutDlg: parallelDlg,
      batchTileWindows: tileBatch,
      discardResults: discard,
      showUutBanner: banner,
    };
    await saveStationOptions({
      ...opts,
      model: { ...opts.model, ...next },
      execution: { ...opts.execution, disableResultRecording: discard },
    });
    props.close(next);
  };

  return (
    <DialogFrame
      title="Model Options"
      subtitle={`Active Model: ${activeModel?.displayName ?? opts.model.stationModel}`}
      icon="gear"
      wide
      onOk={() => void ok()}
      onCancel={() => props.close()}
      extraButtons={
        <div className="sqe-inline">
          <Button onClick={() => { props.close(); invoke('configure.resultProcessing'); }}>Result Processing...</Button>
          <Button onClick={() => { props.close(); invoke('configure.stationOptions'); }}>Station Model...</Button>
        </div>
      }
      testId="model-options-dialog"
    >
      <div className="sqe-group-box">
        <b>Active Process Model</b>
        <div className="sqe-inline" style={{ justifyContent: 'space-between' }}>
          <span>{activeModel?.displayName ?? opts.model.stationModel}</span>
          <span className="sqe-muted">{activeModel?.path ?? opts.model.stationModel}</span>
        </div>
        {activeModel?.executionEntryPoints.length ? (
          <div className="sqe-muted">
            Entry Points: {activeModel.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.label).join(', ')}
          </div>
        ) : null}
      </div>

      <Field
        label="Number of Test Sockets"
        hint="Used by Parallel and Batch process models (1–64)."
      >
        <input
          className="sqe-input is-num"
          type="number"
          min={1}
          max={64}
          value={numSockets}
          onChange={(e) => setNumSockets(e.target.value)}
          data-testid="mo-num-sockets"
        />
      </Field>

      <div className="sqe-group-box">
        <b>Execution & UUT Dialogs</b>
        <Check label="Show UUT / Batch Result Banner after each UUT" checked={banner} onChange={setBanner} />
        <Check label="Show UUT Information dialog in Parallel Model" checked={parallelDlg} onChange={setParallelDlg} />
        <Check label="Tile socket execution windows automatically in Batch Model" checked={tileBatch} onChange={setTileBatch} />
        <Check label="Discard results (disable result recording for all sequences)" checked={discard} onChange={setDiscard} />
      </div>
    </DialogFrame>
  );
}

export function openModelOptions(initial?: Partial<ModelOptionsResult>): Promise<ModelOptionsResult | undefined> {
  return openDialog<ModelOptionsResult>((api) => <ModelOptionsBody initial={initial} close={(r) => api.close(r)} />);
}
