// Per-type edit tabs of Step Settings. Property names follow NI's step type pages (Step.Limits.Low,
// Step.Comp, Step.MessageExpr, Step.Executable...) and FLOW_PROPS for flow control.
import { useState } from 'react';
import type { SequenceDoc, StepDoc } from '../../shared/model/doc';
import { STEP_GROUPS } from '../../shared/model/doc';
import type { FlowKind } from '../../shared/steps/contracts';
import { FLOW_PROPS } from '../../shared/steps/contracts';
import { Button, Check, CommitInput, Field, Grid, NumberInput, Select, type Column } from '../dialogs/ui';
import { PropertyTree } from '../variables/PropertyTree';
import { applyOps } from './edit';
import { getFeatureCallByStepType } from '../../shared/steps/feature-calls';
import { ExprField } from './ExprField';
import { PropBool, PropExpr, PropNum, PropSelect, PropText, setStepProp, type Bound } from './propFields';
import { describeLimits, measurementsOps, NUMERIC_COMPARISONS, readMeasurements, readProp, settingsOp, stepTarget, type MeasureRow } from './stepOps';
import type { EditTab } from './tabs';

// ---- Limits --------------------------------------------------------------------------------------

function LimitSide(p: Bound & { side: 'Low' | 'High' }) {
  const useExpr = Boolean(readProp(p.step, `Limits.Use${p.side}Expr`, false));
  return (
    <Field label={p.side === 'Low' ? 'Low Limit' : 'High Limit'}>
      <span className="sqe-inline">
        {useExpr ? (
          <ExprField value={String(readProp(p.step, `Limits.${p.side}Expr`, ''))} onCommit={(v) => void setStepProp(p, `Limits.${p.side}Expr`, v, 'String')} disabled={p.disabled} ariaLabel={`${p.side} limit expression`} />
        ) : (
          <NumberInput value={Number(readProp(p.step, `Limits.${p.side}`, 0))} onCommit={(v) => void setStepProp(p, `Limits.${p.side}`, v, 'Number')} disabled={p.disabled} ariaLabel={`${p.side} limit`} />
        )}
        <Check label="Expression" checked={useExpr} disabled={p.disabled} onChange={(v) => void setStepProp(p, `Limits.Use${p.side}Expr`, v, 'Boolean')} />
      </span>
    </Field>
  );
}

export function NumericLimitsTab(p: Bound) {
  const comp = String(readProp(p.step, 'Comp', 'GELE'));
  const def = NUMERIC_COMPARISONS.find((c) => c.value === comp.toUpperCase());
  const useCompExpr = Boolean(readProp(p.step, 'UseCompExpr', false));
  return (
    <div className="sqe-form">
      <PropSelect {...p} path="Comp" label="Comparison Type" def="GELE" options={NUMERIC_COMPARISONS.map((c) => ({ value: c.value, label: c.label }))} />
      {comp.toUpperCase() === 'EQT' ? (
        <>
          <PropNum {...p} path="Limits.Nominal" label="Nominal Value" />
          <PropSelect {...p} path="ThresholdType" label="Threshold Type" def="PERCENTAGE" options={[{ value: 'PERCENTAGE', label: 'Percentage' }, { value: 'PPM', label: 'Parts per million' }, { value: 'DELTA', label: 'Delta value' }]} />
          <PropNum {...p} path="Limits.LowThreshold" label="Lower Threshold" />
          <PropNum {...p} path="Limits.HighThreshold" label="Upper Threshold" />
        </>
      ) : (
        <>
          {def?.low !== false ? <LimitSide {...p} side="Low" /> : null}
          {def?.high ? <LimitSide {...p} side="High" /> : null}
        </>
      )}
      <PropText {...p} path="NumericFormat" label="Numeric Format" />
      <PropText {...p} path="Result.Units" label="Units" />
      <Check label="Use Comparison Expression" checked={useCompExpr} disabled={p.disabled} onChange={(v) => void setStepProp(p, 'UseCompExpr', v, 'Boolean')} />
      {useCompExpr ? <PropExpr {...p} path="CompExpr" label="Comparison Expression" /> : null}
      <Field label="Preview"><code className="sqe-preview">{comp.toUpperCase() === 'EQT' ? `x == ${String(readProp(p.step, 'Limits.Nominal', 0))} -${String(readProp(p.step, 'Limits.LowThreshold', 0))}/+${String(readProp(p.step, 'Limits.HighThreshold', 0))} (${String(readProp(p.step, 'ThresholdType', 'PERCENTAGE')).toLowerCase()})` : describeLimits(comp, readProp(p.step, 'Limits.Low', 0), readProp(p.step, 'Limits.High', 0))}</code></Field>
    </div>
  );
}

export function MultiLimitsTab(p: Bound) {
  const rows = readMeasurements(p.step);
  const [sel, setSel] = useState<string | null>(null);
  const save = (next: MeasureRow[]) => void applyOps(p.docId, measurementsOps(p.step, next), 'Edit measurements');
  const set = (i: number, patch: Partial<MeasureRow>) => save(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const columns: Column<MeasureRow>[] = [
    { id: 'name', label: 'Measurement', width: '1.3fr', render: (r, i) => <CommitInput value={r.name} onCommit={(v) => set(i, { name: v })} disabled={p.disabled} ariaLabel="Measurement name" /> },
    { id: 'comp', label: 'Comparison', width: '1fr', render: (r, i) => <Select value={r.comp} options={NUMERIC_COMPARISONS.map((c) => ({ value: c.value, label: c.value }))} onChange={(v) => set(i, { comp: v })} disabled={p.disabled} /> },
    { id: 'low', label: 'Low', width: '0.8fr', render: (r, i) => <NumberInput value={r.low} onCommit={(v) => set(i, { low: v })} disabled={p.disabled} /> },
    { id: 'high', label: 'High', width: '0.8fr', render: (r, i) => <NumberInput value={r.high} onCommit={(v) => set(i, { high: v })} disabled={p.disabled} /> },
    { id: 'units', label: 'Units', width: '0.8fr', render: (r, i) => <CommitInput value={r.units} onCommit={(v) => set(i, { units: v })} disabled={p.disabled} /> },
    { id: 'desc', label: 'Limits', width: '1.2fr', render: (r) => <span className="sqe-muted">{describeLimits(r.comp, r.low, r.high)}</span> },
  ];
  const i = sel === null ? -1 : Number(sel);
  return (
    <div className="sqe-form">
      <div className="sqe-toolbar">
        <Button small onClick={() => save([...rows, { name: `Measurement ${rows.length}`, low: 0, high: 10, comp: 'GELE', units: '' }])} disabled={p.disabled}>Add</Button>
        <Button small onClick={() => { save(rows.filter((_, k) => k !== i)); setSel(null); }} disabled={i < 0 ? 'Select a measurement.' : p.disabled}>Remove</Button>
        <Button small onClick={() => { const n = [...rows]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; save(n); setSel(String(i - 1)); }} disabled={i <= 0 ? 'Select a measurement below the first.' : p.disabled}>Move Up</Button>
        <Button small onClick={() => { const n = [...rows]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; save(n); setSel(String(i + 1)); }} disabled={i < 0 || i >= rows.length - 1 ? 'Select a measurement above the last.' : p.disabled}>Move Down</Button>
      </div>
      <Grid columns={columns} rows={rows} rowKey={(_r, k) => String(k)} selected={sel} onSelect={setSel} empty="No measurements. Click Add." />
    </div>
  );
}

export function StringLimitsTab(p: Bound) {
  const useCompExpr = Boolean(readProp(p.step, 'UseCompExpr', false));
  return (
    <div className="sqe-form">
      <PropSelect {...p} path="Comp" label="Comparison Type" def="IgnoreCase" options={[{ value: 'IgnoreCase', label: 'Ignore Case' }, { value: 'CaseSensitive', label: 'Case Sensitive' }, { value: 'RegexIgnoreCase', label: 'Regular Expression, Ignore Case' }, { value: 'RegexCaseSensitive', label: 'Regular Expression, Case Sensitive' }, { value: 'LOG', label: 'Log Only' }]} />
      {readProp(p.step, 'Limits.UseStringExpr', false) ? <PropExpr {...p} path="Limits.StringExpr" label="Expected String Expression" /> : <PropText {...p} path="Limits.String" label="Expected String Value" />}
      <PropBool {...p} path="Limits.UseStringExpr" label="Specify Expected String by Expression" />
      <Check label="Use Comparison Expression" checked={useCompExpr} disabled={p.disabled} onChange={(v) => void setStepProp(p, 'UseCompExpr', v, 'Boolean')} />
      {useCompExpr ? <PropExpr {...p} path="CompExpr" label="Comparison Expression" /> : null}
    </div>
  );
}

export function DataSourceTab(p: Bound) {
  const t = p.step.type.toLowerCase();
  const def = t.includes('string') ? 'Step.Result.String' : t.includes('passfail') ? 'Step.Result.PassFail' : t.includes('multi') ? 'Step.NumericArray' : 'Step.Result.Numeric';
  return (
    <div className="sqe-form">
      <PropExpr {...p} path="DataSource" label="Data Source Expression" def={def} />
      {t.includes('multi') ? <PropBool {...p} path="UseIndividualDataSources" label="Specify Data Source for Each Measurement" /> : null}
    </div>
  );
}

// ---- Message Popup and Call Executable -----------------------------------------------------------

export function MessagePopupTab(p: Bound & { tab: string }) {
  if (p.tab === 'Options')
    return (
      <div className="sqe-form">
        <PropNum {...p} path="DefaultButton" label="Default Button" def={1} />
        <PropNum {...p} path="CancelButton" label="Cancel Button" def={0} />
        <PropExpr {...p} path="TimeToWait" label="Timeout (s)" def="10" />
        <PropNum {...p} path="TimerButton" label="Timeout Button" def={0} />
        <PropBool {...p} path="Modal" label="Make Modal" def />
        <PropBool {...p} path="Floating" label="Floating Window" def />
        <PropSelect {...p} path="ActiveCtrl" label="Active Control" kind="Number" def="1" options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `Button ${n}` })).concat({ value: '7', label: 'Response box' })} />
        <PropBool {...p} path="CenterDialog" label="Center Dialog" def />
        <PropBool {...p} path="ShowResponse" label="Enable Response Text Box" />
        <PropNum {...p} path="MaxResponseLength" label="Max Response Length" def={0} />
        <PropExpr {...p} path="DefaultResponseExpr" label="Default Response" />
        <PropNum {...p} path="NumberLines" label="Response Lines" def={1} />
      </div>
    );
  if (p.tab === 'Layout')
    return (
      <div className="sqe-form">
        <PropSelect {...p} path="ButtonLocation" label="Button Location" kind="Number" def="0" options={[{ value: '0', label: 'Bottom' }, { value: '1', label: 'Top' }, { value: '2', label: 'Left' }, { value: '3', label: 'Right' }]} />
        <PropSelect {...p} path="ButtonAlignment" label="Button Alignment" kind="Number" def="1" options={[{ value: '0', label: 'Left or Top' }, { value: '1', label: 'Center' }, { value: '2', label: 'Right or Bottom' }]} />
        <PropSelect {...p} path="CtrlArrangement" label="Control Arrangement" kind="Number" def="0" options={[{ value: '0', label: 'Message above response' }, { value: '1', label: 'Message beside response' }]} />
        <PropBool {...p} path="ResizeDialog" label="Allow Resizing" def />
        {!readProp(p.step, 'CenterDialog', true) ? <><PropNum {...p} path="Position.Left" label="Position Left" def={0} /><PropNum {...p} path="Position.Top" label="Position Top" def={0} /></> : null}
      </div>
    );
  return (
    <div className="sqe-form">
      <PropExpr {...p} path="TitleExpr" label="Title Expression" def='"Message"' />
      <PropExpr {...p} path="MessageExpr" label="Message Expression" def='""' />
      {[1, 2, 3, 4, 5, 6].map((n) => <PropExpr key={n} {...p} path={`Button${n}Label`} label={`Button ${n}`} def={n === 1 ? '"OK"' : '""'} />)}
    </div>
  );
}

export function CallExecutableTab(p: Bound & { tab: string }) {
  const t = p.tab.toLowerCase();
  if (t === 'wait options') {
    const wait = Number(readProp(p.step, 'WaitCondition', 1));
    return (
      <div className="sqe-form">
        <PropSelect {...p} path="WaitCondition" label="Wait Condition" kind="Number" def="1" options={[{ value: '0', label: 'Do not wait' }, { value: '1', label: 'Wait for exit' }, { value: '2', label: 'Wait for specified time' }]} />
        {wait === 2 ? <PropExpr {...p} path="TimeToWait" label="Time to Wait (s)" def="10" /> : null}
        <PropBool {...p} path="TerminateOnAbort" label="Terminate Executable If Step Is Terminated or Aborted" def />
        <PropSelect {...p} path="ExitCodeStatusAction" label="Set Step Status to Failed If Exit Code Is" kind="Number" def="0" options={EXIT_ACTIONS} />
        <PropSelect {...p} path="ExitCodeErrorAction" label="Set Step Error If Exit Code Is" kind="Number" def="0" options={EXIT_ACTIONS} />
        <PropBool {...p} path="SetErrorCodeToExitCode" label="Set Error Code to Exit Code" />
        <PropBool {...p} path="StoreProcessHandle" label="Store Process Handle" />
        {Boolean(readProp(p.step, 'StoreProcessHandle', false)) ? <PropExpr {...p} path="ProcessHandleExpr" label="Process Handle Location" /> : null}
      </div>
    );
  }
  if (t.startsWith('standard input'))
    return (
      <div className="sqe-form">
        <PropSelect {...p} path="StdInput.Type" label="Input Type" kind="Number" def="0" options={[{ value: '0', label: 'No input' }, { value: '1', label: 'String' }, { value: '2', label: 'Expression' }, { value: '3', label: 'Local file' }, { value: '4', label: 'Remote file' }]} />
        {Number(readProp(p.step, 'StdInput.Type', 0)) !== 0 ? <PropText {...p} path="StdInput.Source" label="Input" multiline /> : null}
      </div>
    );
  if (t.startsWith('standard output'))
    return (
      <div className="sqe-form">
        <PropSelect {...p} path="StdOutput.Dest" label="Standard Output" kind="Number" def="0" options={STD_DEST} />
        {Number(readProp(p.step, 'StdOutput.Dest', 0)) !== 0 ? <PropExpr {...p} path="StdOutput.Expr" label="Output Location" /> : null}
        <PropSelect {...p} path="StdError.Dest" label="Standard Error" kind="Number" def="0" options={STD_DEST} />
        {Number(readProp(p.step, 'StdError.Dest', 0)) !== 0 ? <PropExpr {...p} path="StdError.Expr" label="Error Location" /> : null}
        <PropSelect {...p} path="Action" label="If Standard Error Is Not Empty" kind="Number" def="0" options={[{ value: '0', label: 'No action' }, { value: '1', label: 'Set step status to Failed' }, { value: '2', label: 'Set step error' }]} />
      </div>
    );
  const byExpr = Boolean(readProp(p.step, 'SpecifyExeByExpr', false));
  const wd = Number(readProp(p.step, 'WorkingDir.Source', 0));
  return (
    <div className="sqe-form">
      <PropBool {...p} path="SpecifyExeByExpr" label="Specify Executable by Expression" />
      {byExpr ? <PropExpr {...p} path="ExecutableExpr" label="Executable Expression" /> : <PropText {...p} path="Executable" label="Executable" />}
      <PropExpr {...p} path="Arguments" label="Argument Expression" def='""' />
      <PropSelect {...p} path="WorkingDir.Source" label="Working Directory" kind="Number" def="0" options={[{ value: '0', label: 'Use current working directory' }, { value: '1', label: 'Use directory of the executable' }, { value: '2', label: 'Use directory of the sequence file' }, { value: '3', label: 'Specify directory' }]} />
      {wd === 3 ? <PropText {...p} path="WorkingDir.Expr" label="Directory" /> : null}
      <PropSelect {...p} path="InitialWindowState" label="Initial Window State" kind="Number" def="0" options={[{ value: '0', label: 'Normal' }, { value: '1', label: 'Minimized' }, { value: '2', label: 'Maximized' }, { value: '3', label: 'Hidden' }]} />
    </div>
  );
}

const EXIT_ACTIONS = [{ value: '0', label: 'No action' }, { value: '1', label: 'Less than 0' }, { value: '2', label: 'Greater than 0' }, { value: '3', label: 'Equal to 0' }, { value: '4', label: 'Not equal to 0' }];
const STD_DEST = [{ value: '0', label: 'Ignore' }, { value: '1', label: 'Store in property' }, { value: '2', label: 'Local file' }, { value: '3', label: 'Remote file' }];

// ---- Flow control --------------------------------------------------------------------------------

function allSteps(seq: SequenceDoc | undefined): StepDoc[] {
  return seq ? STEP_GROUPS.flatMap((g) => seq[g === 'Setup' ? 'setup' : g === 'Main' ? 'main' : 'cleanup']) : [];
}

export function FlowTab(p: Bound & { flow: FlowKind; seq?: SequenceDoc }) {
  const F = FLOW_PROPS;
  switch (p.flow) {
    case 'If': case 'ElseIf': case 'While': case 'DoWhile':
      return <div className="sqe-form"><PropExpr {...p} path={F.condition} label="Condition Expression" def="True" /></div>;
    case 'For': {
      const custom = Boolean(readProp(p.step, F.useCustomLoop, false));
      return (
        <div className="sqe-form">
          <Check label="Custom Loop" checked={custom} disabled={p.disabled} onChange={(v) => void setStepProp(p, F.useCustomLoop, v, 'Boolean')} />
          {custom ? (
            <>
              <PropExpr {...p} path={F.init} label="Initialization Expression" />
              <PropExpr {...p} path={F.condition} label="Condition Expression" />
              <PropExpr {...p} path={F.increment} label="Increment Expression" />
            </>
          ) : (
            <>
              <PropNum {...p} path={F.numLoops} label="Number of Iterations" def={10} />
              <PropExpr {...p} path={F.loopVariable} label="Loop Variable" placeholder="Locals.Loop" />
            </>
          )}
        </div>
      );
    }
    case 'ForEach':
      return (
        <div className="sqe-form">
          <PropExpr {...p} path={F.arrayExpr} label="Array to Iterate Over" />
          <PropExpr {...p} path={F.iterationVariable} label="Current Element" placeholder="Locals.Element" />
          <PropExpr {...p} path={F.offsetVariable} label="Current Offset" placeholder="Locals.Offset" />
        </div>
      );
    case 'Select':
      return <div className="sqe-form"><PropExpr {...p} path={F.item} label="Item Expression" /></div>;
    case 'Case':
      return (
        <div className="sqe-form">
          <PropBool {...p} path={F.isDefault} label="Default Case" />
          {!readProp(p.step, F.isDefault, false) ? <PropExpr {...p} path={F.item} label="Case Value" /> : null}
        </div>
      );
    case 'Goto': {
      const steps = allSteps(p.seq).filter((s) => s.id !== p.step.id);
      return (
        <div className="sqe-form">
          <PropSelect {...p} path={F.target} label="Destination" options={[{ value: '', label: '<None>' }, { value: '<Cleanup>', label: '<Cleanup>' }, ...steps.map((s) => ({ value: s.id, label: s.name }))]} def="" />
        </div>
      );
    }
    default:
      return <p className="sqe-muted">This step has no settings of its own.</p>;
  }
}

// ---- Label, Statement, generic -------------------------------------------------------------------

export function LabelTab(p: Bound) {
  return <div className="sqe-form"><PropText {...p} path="Description" label="Description" multiline /></div>;
}

export function StatementTab(p: Bound) {
  return (
    <div className="sqe-form">
      <Field label="Expression">
        <ExprField multiline value={p.step.settings.postExpression} disabled={p.disabled} onCommit={(v) => void applyOps(p.docId, [settingsOp(p.step.id, { postExpression: v })], 'Edit statement')} />
      </Field>
    </div>
  );
}

/** Fallback for any step type: its own properties (everything but Result) as an editable tree. */
export function GenericTab(p: Bound & { label: string }) {
  const own = { ...p.step.props, fields: (p.step.props.fields ?? []).filter((f) => f.name !== 'Result') };
  return (
    <PropertyTree
      roots={[{ key: 'Step', label: `${p.label}: ${p.step.type}`, prop: own, lookup: 'Step' }]}
      initiallyExpanded={['Step']}
      editable={!p.disabled}
      showType
      onSetValue={(row, value) => void applyOps(p.docId, [{ op: 'setValue', target: stepTarget(p.step.id), path: row.path, value: value ?? null }], `Edit ${row.lookup}`)}
    />
  );
}

// ---- Automotive (CAN / UDS / XCP) ---------------------------------------------------------------

const CAN_INTERFACES = [
  { value: 'SIM::CAN0', label: 'SIM::CAN0 (Built-in Virtual Bus & ECU)' },
  { value: 'NIXNET::CAN1', label: 'NIXNET::CAN1 (NI-XNET Interface CAN1)' },
  { value: 'NIXNET::CAN2', label: 'NIXNET::CAN2 (NI-XNET Interface CAN2)' },
  { value: 'PCAN::USBBUS1', label: 'PCAN::USBBUS1 (PEAK PCAN-Basic USB 1)' },
  { value: 'PCAN::USBBUS2', label: 'PCAN::USBBUS2 (PEAK PCAN-Basic USB 2)' },
  { value: 'VectorXL::0', label: 'VectorXL::0 (Vector XL Channel 0)' },
  { value: 'VectorXL::1', label: 'VectorXL::1 (Vector XL Channel 1)' },
  { value: 'J2534::Default', label: 'J2534::Default (J2534 PassThru Bridge)' },
];

const CAN_BITRATES = [
  { value: '125000', label: '125 kbit/s' },
  { value: '250000', label: '250 kbit/s' },
  { value: '500000', label: '500 kbit/s' },
  { value: '1000000', label: '1 Mbit/s' },
];

const UDS_SERVICES = [
  { value: '0x10', label: '0x10 — DiagnosticSessionControl' },
  { value: '0x11', label: '0x11 — ECUReset' },
  { value: '0x14', label: '0x14 — ClearDiagnosticInformation' },
  { value: '0x19', label: '0x19 — ReadDTCInformation' },
  { value: '0x22', label: '0x22 — ReadDataByIdentifier' },
  { value: '0x27', label: '0x27 — SecurityAccess' },
  { value: '0x2E', label: '0x2E — WriteDataByIdentifier' },
  { value: '0x31', label: '0x31 — RoutineControl' },
  { value: '0x3E', label: '0x3E — TesterPresent' },
];

const XCP_OPERATIONS = [
  { value: 'Connect', label: 'Connect' },
  { value: 'Disconnect', label: 'Disconnect' },
  { value: 'GetStatus', label: 'GetStatus' },
  { value: 'SetMta', label: 'SetMta' },
  { value: 'ShortUpload', label: 'ShortUpload (Read)' },
  { value: 'Download', label: 'Download (Write / Calibrate)' },
  { value: 'Synch', label: 'Synch' },
];

const XCP_DATA_TYPES = [
  { value: 'float32', label: 'float32 (4 bytes)' },
  { value: 'uint32', label: 'uint32 (4 bytes)' },
  { value: 'int32', label: 'int32 (4 bytes)' },
  { value: 'uint16', label: 'uint16 (2 bytes)' },
  { value: 'int16', label: 'int16 (2 bytes)' },
  { value: 'uint8', label: 'uint8 (1 byte)' },
  { value: 'bytes', label: 'Raw bytes' },
];

export function CanSettingsTab(p: Bound) {
  const t = p.step.type;
  if (t === 'STAF_CanInit') {
    return (
      <div className="sqe-form">
        <PropText {...p} path="SessionName" label="Session Name" def="CAN0" />
        <PropSelect {...p} path="Interface" label="Interface" def="SIM::CAN0" options={CAN_INTERFACES} />
        <div className="sqe-muted" style={{ fontSize: 'var(--fs-small)', marginTop: -4 }}>
          Custom interface aliases (e.g. NIXNET::CAN3 or a custom NI MAX name) can also be edited directly in Properties &gt; Interface.
        </div>
        <PropSelect {...p} path="Bitrate" label="Arbitration Bitrate" def="500000" options={CAN_BITRATES} kind="Number" />
        <PropBool {...p} path="CanFd" label="Enable CAN-FD" />
        <PropNum {...p} path="DataBitrate" label="CAN-FD Data Bitrate (bps)" def={2000000} />
        <PropBool {...p} path="ExtendedId" label="Default to 29-bit Extended IDs" />
        <PropBool {...p} path="ListenOnly" label="Listen-Only Mode" />
        <PropExpr {...p} path="Destination" label="Status Destination" def="Step.Result.ReportText" />
      </div>
    );
  }
  if (t === 'STAF_CanTransmit') {
    return (
      <div className="sqe-form">
        <PropText {...p} path="SessionName" label="Session Name" def="CAN0" />
        <PropText {...p} path="ArbId" label="Arbitration ID (hex)" def="0x123" />
        <PropText {...p} path="DataHex" label="Payload Bytes (hex)" def="01 02 03 04 05 06 07 08" />
        <PropBool {...p} path="ExtendedId" label="29-bit Extended ID" />
        <PropBool {...p} path="CanFd" label="CAN-FD Frame" />
        <PropBool {...p} path="BrSwitch" label="Bit-Rate Switch (BRS)" />
      </div>
    );
  }
  if (t === 'STAF_CanReceive') {
    return (
      <div className="sqe-form">
        <PropText {...p} path="SessionName" label="Session Name" def="CAN0" />
        <PropText {...p} path="FilterId" label="Filter ID (hex)" def="0x0" />
        <PropText {...p} path="FilterMask" label="Filter Mask (hex, 0x0 = any)" def="0x0" />
        <PropNum {...p} path="TimeoutMs" label="Timeout (ms)" def={1000} />
        <PropText {...p} path="ExpectedDataHex" label="Expected Payload (optional hex)" />
        <PropExpr {...p} path="Destination" label="Frame Destination" def="Step.Result.Frame" />
      </div>
    );
  }
  return (
    <div className="sqe-form">
      <PropText {...p} path="SessionName" label="Session Name" def="CAN0" />
    </div>
  );
}

export function UdsSettingsTab(p: Bound) {
  return (
    <div className="sqe-form">
      <PropText {...p} path="SessionName" label="Session Name" def="CAN0" />
      <PropText {...p} path="TxId" label="TX Request ID (hex)" def="0x7E0" />
      <PropText {...p} path="RxId" label="RX Response ID (hex)" def="0x7E8" />
      <PropSelect {...p} path="Service" label="UDS Service (ISO 14229)" def="0x22" options={UDS_SERVICES} />
      <PropText {...p} path="SubFunctionOrDid" label="Sub-Function / DID (hex)" def="0xF190" />
      <PropText {...p} path="PayloadHex" label="Payload Bytes (hex)" />
      <PropNum {...p} path="TimeoutMs" label="Timeout (ms)" def={2000} />
      <PropBool {...p} path="ExpectPositive" label="Expect Positive Response (Fail on NRC 0x7F)" />
      <PropText {...p} path="ExpectedResponseHex" label="Expected Raw Response (optional hex)" />
      <PropExpr {...p} path="Destination" label="Response Destination" def="Step.Result.UdsResponse" />
    </div>
  );
}

export function XcpSettingsTab(p: Bound) {
  return (
    <div className="sqe-form">
      <PropText {...p} path="SessionName" label="Session Name" def="CAN0" />
      <PropText {...p} path="TxId" label="CTO Master TX ID (hex)" def="0x554" />
      <PropText {...p} path="RxId" label="CTO Slave RX ID (hex)" def="0x555" />
      <PropSelect {...p} path="Operation" label="XCP Command (ASAM MCD-1)" def="ShortUpload" options={XCP_OPERATIONS} />
      <PropText {...p} path="AddressHex" label="Address (hex)" def="0x08001000" />
      <PropNum {...p} path="AddressExt" label="Address Extension" def={0} />
      <PropNum {...p} path="Length" label="Length (bytes)" def={4} />
      <PropSelect {...p} path="DataType" label="Data Type" def="float32" options={XCP_DATA_TYPES} />
      <PropExpr {...p} path="WriteValueExpr" label="Download Value Expression" def="0" />
      <PropNum {...p} path="TimeoutMs" label="Timeout (ms)" def={2000} />
      <PropExpr {...p} path="Destination" label="Reading Destination" def="Step.Result.Reading" />
    </div>
  );
}

export function FeatureCallSettingsTab(p: Bound) {
  const def = getFeatureCallByStepType(p.step.type);
  const fields = (p.step.props.fields ?? []).filter((f) => !f.name.startsWith('_') && f.name !== 'Result');
  return (
    <div className="sqe-form">
      {def ? <div className="sqe-muted" style={{ marginBottom: 4 }}>{def.description}</div> : null}
      {fields.map((f) => {
        const meta = def?.params.find((x) => x.name === f.name);
        const label = meta?.description ? `${f.name} (${meta.description})` : f.name;
        if (f.kind === 'Boolean') return <PropBool key={f.name} {...p} path={f.name} label={label} />;
        if (f.kind === 'Number') return <PropNum key={f.name} {...p} path={f.name} label={label} />;
        return <PropText key={f.name} {...p} path={f.name} label={label} />;
      })}
    </div>
  );
}

export function EditTabBody(p: Bound & { tab: EditTab; flow?: FlowKind; seq?: SequenceDoc }) {
  switch (p.tab.editor) {
    case 'numericLimits': return <NumericLimitsTab {...p} />;
    case 'multiLimits': return <MultiLimitsTab {...p} />;
    case 'stringLimits': return <StringLimitsTab {...p} />;
    case 'dataSource': return <DataSourceTab {...p} />;
    case 'messagePopup': return <MessagePopupTab {...p} tab={p.tab.label} />;
    case 'callExecutable': return <CallExecutableTab {...p} tab={p.tab.label} />;
    case 'flow': return p.flow ? <FlowTab {...p} flow={p.flow} /> : <GenericTab {...p} label={p.tab.label} />;
    case 'label': return <LabelTab {...p} />;
    case 'statement': return <StatementTab {...p} />;
    case 'can': return <CanSettingsTab {...p} />;
    case 'uds': return <UdsSettingsTab {...p} />;
    case 'xcp': return <XcpSettingsTab {...p} />;
    case 'featureCall': return <FeatureCallSettingsTab {...p} />;
    default: return <GenericTab {...p} label={p.tab.label} />;
  }
}

