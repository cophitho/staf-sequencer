// Station Options dialog box (Task 47), all ten tabs. It edits a draft of the station options and search
// directories; OK saves both to the station document, which main writes and echoes to every window.
import { useEffect, useState } from 'react';
import type { StationOptions, TimeLimitAction } from '../../shared/ipc/editor';
import type { StationDoc } from '../../shared/model/doc';
import type { ModelDescriptor } from '../../shared/model/process-model';
import { writeStationOptions } from '../../shared/ipc/editor';
import { saveStation, useStation } from '../variables/stationStore';
import { DBool, DChoice, DNum, DText, Group, opts, useDraft, type Draft } from './form';
import { DialogFrame, openDialog } from './host';
import { Button, CommitInput, Grid, Tabs, type Column } from './ui';

export type StationTab = 'execution' | 'timeLimits' | 'preferences' | 'model' | 'userManager' | 'searchDirectories' | 'fileFormat' | 'remoteExecution' | 'localization' | 'sourceControl';

const TABS: { id: StationTab; label: string }[] = [
  { id: 'preferences', label: 'Preferences' }, { id: 'execution', label: 'Execution' }, { id: 'timeLimits', label: 'Time Limits' },
  { id: 'model', label: 'Model' }, { id: 'userManager', label: 'User Manager' }, { id: 'searchDirectories', label: 'Search Directories' },
  { id: 'fileFormat', label: 'File Format' }, { id: 'remoteExecution', label: 'Remote Execution' }, { id: 'localization', label: 'Localization' },
  { id: 'sourceControl', label: 'Source Control' },
];

type D = Draft<StationOptions>;
const anyD = (d: D) => d as unknown as Draft<unknown>;

function ExecutionTab({ d }: { d: D }) {
  const x = anyD(d);
  const tracing = !!d.get('execution.enableTracing');
  return (
    <>
      <Group title="Breakpoints">
        <DBool d={x} path="execution.enableBreakpoints" label="Enable Breakpoints" />
        <DBool d={x} path="execution.honorBreakpointsWhileTerminating" label="Honor breakpoints while terminating" />
        <DBool d={x} path="execution.allowBreakInCodeModules" label="Allow break while in code modules" />
      </Group>
      <Group title="Tracing">
        <DBool d={x} path="execution.enableTracing" label="Enable Tracing" />
        <DNum d={x} path="execution.traceSpeed" label="Speed (delay between steps, ms)" min={0} disabled={!tracing} />
        <DBool d={x} path="execution.traceIntoSetupCleanup" label="Trace into setup and cleanup" disabled={!tracing} />
        <DBool d={x} path="execution.traceIntoPrePostStepCallbacks" label="Trace into pre-step and post-step callbacks" disabled={!tracing} />
        <DBool d={x} path="execution.traceIntoPostActionCallbacks" label="Trace into post-action callbacks" disabled={!tracing} />
        <DBool d={x} path="execution.traceIntoSeparateExecutionCallbacks" label="Trace into separate execution callbacks" disabled={!tracing} />
        <DBool d={x} path="execution.traceIntoEntryPoints" label="Trace into entry points" disabled={!tracing} />
        <DBool d={x} path="execution.traceIntoDisabledSequenceCalls" label="Trace into sequence calls marked to trace off" disabled={!tracing} />
        <DBool d={x} path="execution.traceWhileTerminating" label="Allow tracing while terminating" disabled={!tracing} />
      </Group>
      <Group title="Interactive Executions">
        <DBool d={x} path="execution.interactive.recordResults" label="Record results for all steps" />
        <DBool d={x} path="execution.interactive.runSetupCleanup" label="Run setup and cleanup" />
        <DBool d={x} path="execution.interactive.evaluatePreconditions" label="Evaluate preconditions" />
        <DBool d={x} path="execution.interactive.propagateFailures" label="Propagate failures to the sequence" />
        <DChoice d={x} path="execution.interactive.branchingMode" label="Branching Mode" options={opts(['ignoreAll', 'Ignore all branching'], ['ignoreUnselected', 'Ignore branching to unselected steps'], ['gotoEndOnUnselected', 'Go to end of group on unselected step'], ['errorOnUnselected', 'Error on branch to unselected step'], ['allowAll', 'Allow all branching'])} />
      </Group>
      <DChoice d={x} path="execution.onRunTimeError" label="On Run-Time Error" options={opts(['showDialog', 'Show dialog box'], ['runCleanup', 'Run cleanup'], ['ignore', 'Ignore'], ['abort', 'Abort immediately (no cleanup)'])} />
      <DBool d={x} path="execution.gotoCleanupOnSequenceFailure" label="Immediately go to cleanup on sequence failure" />
      <DBool d={x} path="execution.disableResultRecording" label="Disable result recording for all sequences" />
    </>
  );
}

const ACTIONS = opts<TimeLimitAction>(['prompt', 'Prompt for action'], ['terminate', 'Terminate execution'], ['abort', 'Abort execution'], ['kill', 'Kill execution threads']);

function TimeLimitsTab({ d }: { d: D }) {
  const x = anyD(d);
  const row = (set: 'normal' | 'exiting', k: 'executing' | 'terminating' | 'aborting', label: string) => {
    const base = `timeLimits.${set}.${k}`;
    const on = !!d.get(`${base}.enabled`);
    return (
      <div className="sqe-limit-row" key={base}>
        <DBool d={x} path={`${base}.enabled`} label={label} />
        <DNum d={x} path={`${base}.seconds`} label="Seconds" min={0} disabled={!on} />
        <DChoice d={x} path={`${base}.action`} label="Action" options={ACTIONS} disabled={!on} />
      </div>
    );
  };
  return (
    <>
      <Group title="Normal Execution">{row('normal', 'executing', 'Executing')}{row('normal', 'terminating', 'Terminating')}{row('normal', 'aborting', 'Aborting')}</Group>
      <Group title="Exiting the Application">{row('exiting', 'executing', 'Executing')}{row('exiting', 'terminating', 'Terminating')}{row('exiting', 'aborting', 'Aborting')}</Group>
    </>
  );
}

function PreferencesTab({ d }: { d: D }) {
  const x = anyD(d);
  const shiftCfg = (d.get('shifts') as StationOptions['shifts']) ?? { mode: 'calendar', shifts: [] };
  const [selShift, setSelShift] = useState<string | null>(null);
  const shifts = shiftCfg.shifts ?? [];
  const updateShift = (i: number, patch: Partial<StationOptions['shifts']['shifts'][number]>) => {
    d.set('shifts.shifts', shifts.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  };
  const addShift = () => {
    const id = `shift${Date.now().toString(36)}`;
    d.set('shifts.shifts', [...shifts, { id, name: `Shift ${shifts.length + 1}`, startTime: '06:00', endTime: '14:00' }]);
  };
  const removeShift = () => {
    if (!selShift) return;
    d.set('shifts.shifts', shifts.filter((s) => s.id !== selShift));
    setSelShift(null);
  };
  return (
    <>
      <DBool d={x} path="preferences.showHiddenProperties" label="Show hidden properties" />
      <DBool d={x} path="preferences.promptToFindFiles" label="Prompt to find files that cannot be found" />
      <DBool d={x} path="preferences.reloadLastWorkspace" label="Reload last workspace at startup" />
      <DBool d={x} path="preferences.reloadDocumentsWithWorkspace" label="Reload documents when opening a workspace" />
      <DChoice d={x} path="preferences.specifyStepsInExpression" label="Refer to steps in expressions by" options={opts(['ask', 'Ask each time'], ['id', 'Unique step ID'], ['name', 'Step name'])} />
      <DChoice d={x} path="preferences.autoVariablesContext" label="Auto-create variables in" options={opts(['locals', 'Locals'], ['fileGlobals', 'File Globals'], ['stationGlobals', 'Station Globals'])} />
      <DBool d={x} path="preferences.useComputerNameForStationId" label="Use computer name as station ID" />
      <DText d={x} path="preferences.stationId" label="Station ID" disabled={!!d.get('preferences.useComputerNameForStationId')} />
      <DText d={x} path="preferences.configDirectory" label="Configuration folder" placeholder="Default" browse={{ directory: true }} />
      <DText d={x} path="preferences.cpuAffinity" label="CPU affinity for threads" hint="-1 means any processor. Otherwise a comma list, for example 0,1." />
      <DNum d={x} path="preferences.preloadDialogDelay" label="Show the loading dialog after (s)" min={0} />
      <Group title="Production Shifts (FPY / UPH)">
        <DChoice
          d={x}
          path="shifts.mode"
          label="Shift Rollover Mode"
          options={opts(['calendar', 'Calendar Day (00:00–24:00)'], ['shifts', 'Configurable Shifts (supports overnight)'])}
        />
        {shiftCfg.mode === 'shifts' ? (
          <>
            <Grid
              columns={[
                { id: 'name', label: 'Shift Name', width: '2fr', render: (r, i) => <CommitInput value={r.name} onCommit={(v) => updateShift(i, { name: v })} ariaLabel="Shift name" /> },
                { id: 'start', label: 'Start (HH:MM)', width: '1fr', render: (r, i) => <CommitInput value={r.startTime} placeholder="06:00" onCommit={(v) => updateShift(i, { startTime: v })} ariaLabel="Shift start time" /> },
                { id: 'end', label: 'End (HH:MM)', width: '1fr', render: (r, i) => <CommitInput value={r.endTime} placeholder="14:00" onCommit={(v) => updateShift(i, { endTime: v })} ariaLabel="Shift end time" /> },
              ]}
              rows={shifts}
              rowKey={(r) => r.id}
              selected={selShift}
              onSelect={setSelShift}
              empty="No shifts configured. Click Add Shift."
            />
            <div className="sqe-inline" style={{ marginTop: 4 }}>
              <Button small onClick={addShift}>Add Shift</Button>
              <Button small disabled={!selShift} onClick={removeShift}>Remove</Button>
            </div>
          </>
        ) : null}
      </Group>
    </>
  );
}

const BUILTIN_MODELS = [
  { file: 'SequentialModel.seq', label: 'Sequential', desc: 'Single UUT at a time (Test UUTs / Single Pass)' },
  { file: 'ParallelModel.seq', label: 'Parallel', desc: 'Independent test sockets running concurrently' },
  { file: 'BatchModel.seq', label: 'Batch', desc: 'Synchronized multi-socket batch testing' },
];

function ModelTab({ d }: { d: D }) {
  const x = anyD(d);
  const stationModel = String(d.get('model.stationModel') ?? 'SequentialModel.seq');
  const [preview, setPreview] = useState<ModelDescriptor | null>(null);

  useEffect(() => {
    let alive = true;
    void window.sq?.editor?.modelInfo?.({ kind: 'file', path: stationModel }).then((info) => {
      if (alive) setPreview(info);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [stationModel]);

  return (
    <>
      <Group title="Built-in Process Model Presets">
        <div className="sqe-inline" style={{ flexWrap: 'wrap' }}>
          {BUILTIN_MODELS.map((m) => (
            <Button
              key={m.file}
              primary={stationModel.toLowerCase().endsWith(m.file.toLowerCase())}
              title={m.desc}
              onClick={() => d.set('model.stationModel', m.file)}
            >
              {m.label}
            </Button>
          ))}
        </div>
      </Group>
      <DText d={x} path="model.stationModel" label="Station Model" browse={{ extensions: ['seq'] }} hint="Sequence files can use this model, another model, or none (Sequence File Properties)." />
      <DBool d={x} path="model.useStationModel" label="Use the station model for new sequence files" />
      <DBool d={x} path="model.allowOtherModels" label="Allow other models" />
      <div className="sqe-inline" style={{ marginTop: 4 }}>
        <Button onClick={() => void window.sq?.editor?.openModelFile?.(stationModel)}>Open Process Model in Editor</Button>
        <Button onClick={() => void import('./ModelOptionsDialog').then((m) => m.openModelOptions())}>Model Options...</Button>
        <Button onClick={() => void import('../report/ResultProcessingDialog').then((m) => m.openResultProcessing())}>Result Processing...</Button>
      </div>
      {preview ? (
        <Group title={`Model Overview: ${preview.displayName}`}>
          <div className="sqe-muted">
            Execution Entry Points: {preview.executionEntryPoints.filter((e) => !e.hidden).map((e) => e.label).join(', ') || 'None'}
          </div>
          <div className="sqe-muted">
            Configuration Entry Points: {preview.configurationEntryPoints.filter((e) => !e.hidden).map((e) => e.label).join(', ') || 'None'}
          </div>
          <div className="sqe-muted">
            Callbacks ({preview.callbacks.length}): {preview.callbacks.slice(0, 10).map((c) => c.name).join(', ')}{preview.callbacks.length > 10 ? ', ...' : ''}
          </div>
        </Group>
      ) : null}
    </>
  );
}

async function showPanel(id: string): Promise<void> {
  try { (await import('../shell/dock')).dock.openPanel(id); } catch { /* no shell in previews */ }
}

function UserManagerTab({ d }: { d: D }) {
  const x = anyD(d);
  return (
    <>
      <DText d={x} path="userManager.file" label="Users file" placeholder="Default (in the configuration folder)" browse={{ extensions: ['ini', 'json'] }} />
      <DBool d={x} path="userManager.checkPrivileges" label="Check user privileges" />
      <DBool d={x} path="userManager.requireLogin" label="Require user login" />
      <DBool d={x} path="userManager.loginOnStart" label="Show the login dialog at startup" />
      <DBool d={x} path="userManager.autoLoginSystemUser" label="Log in the operating system user automatically" />
      <p><Button onClick={() => void showPanel('users.manager')}>Open User Manager...</Button></p>
    </>
  );
}

type SearchDir = StationDoc['searchDirectories'][number];

function SearchDirectoriesTab(p: { dirs: SearchDir[]; setDirs(d: SearchDir[]): void }) {
  const [sel, setSel] = useState<number | null>(null);
  const { dirs, setDirs } = p;
  const patch = (i: number, q: Partial<SearchDir>) => setDirs(dirs.map((x, j) => (j === i ? { ...x, ...q } : x)));
  const move = (delta: -1 | 1) => {
    if (sel === null || sel + delta < 0 || sel + delta >= dirs.length) return;
    const next = [...dirs];
    [next[sel], next[sel + delta]] = [next[sel + delta], next[sel]];
    setDirs(next);
    setSel(sel + delta);
  };
  const columns: Column<SearchDir>[] = [
    { id: 'on', label: 'On', width: '40px', render: (r, i) => <input type="checkbox" aria-label="Enabled" checked={r.enabled} onChange={(e) => patch(i, { enabled: e.target.checked })} /> },
    { id: 'path', label: 'Folder', width: '2fr', render: (r, i) => <CommitInput value={r.path} onCommit={(v) => patch(i, { path: v })} ariaLabel="Folder" /> },
    { id: 'sub', label: 'Subfolders', width: '90px', render: (r, i) => <input type="checkbox" aria-label="Search subfolders" checked={r.searchSubdirs} onChange={(e) => patch(i, { searchSubdirs: e.target.checked })} /> },
    { id: 'ext', label: 'Only these extensions', width: '1fr', render: (r, i) => <CommitInput value={(r.extensions ?? []).join(', ')} placeholder="All" onCommit={(v) => patch(i, { extensions: v.split(/[,\s]+/).map((e) => e.replace(/^\./, '')).filter(Boolean) })} ariaLabel="Extensions" /> },
  ];
  return (
    <>
      <p className="sqe-muted">Relative module and sequence paths are looked up in these folders, top to bottom, after the calling file's folder.</p>
      <Grid columns={columns} rows={dirs} rowKey={(_r, i) => String(i)} selected={sel === null ? null : String(sel)} onSelect={(k) => setSel(Number(k))} empty="No search directories." />
      <div className="sqe-pane-toolbar">
        <Button small onClick={async () => { const r = await window.sq?.editor?.pickFiles({ directory: true, multi: true, title: 'Add Search Directory' }); if (r?.length) setDirs([...dirs, ...r.map((path) => ({ path, searchSubdirs: false, enabled: true }))]); }}>Add...</Button>
        <Button small onClick={() => { if (sel !== null) { setDirs(dirs.filter((_x, j) => j !== sel)); setSel(null); } }} disabled={sel === null ? 'Select a folder.' : false}>Remove</Button>
        <Button small onClick={() => move(-1)} disabled={sel === null || sel === 0 ? 'Select a folder below the first.' : false}>Move Up</Button>
        <Button small onClick={() => move(1)} disabled={sel === null || sel === dirs.length - 1 ? 'Select a folder above the last.' : false}>Move Down</Button>
      </div>
    </>
  );
}

const VERSION_FIELDS = opts(['major', 'Major'], ['minor', 'Minor'], ['revision', 'Revision'], ['build', 'Build']);

function FileFormatTab({ d }: { d: D }) {
  const x = anyD(d);
  return (
    <>
      <DBool d={x} path="file.autoIncrementFileVersion" label="Increment the file version when saving" />
      <DChoice d={x} path="file.fileVersionField" label="File version field to increment" options={VERSION_FIELDS} disabled={!d.get('file.autoIncrementFileVersion')} />
      <DChoice d={x} path="file.beforeSavingModifiedTypes" label="Before saving modified types" options={opts(['autoIncrement', 'Increment the type version'], ['prompt', 'Prompt to increment the type version'], ['none', 'Do not increment'])} />
      <DChoice d={x} path="file.typeVersionField" label="Type version field to increment" options={VERSION_FIELDS} />
      <DChoice d={x} path="file.typeConflictResolution" label="Resolve type conflicts on load" options={opts(['always', 'Always use the newer type'], ['ifPalettesUnmodified', 'Use the newer type if the palette type is unmodified'], ['ifPaletteHigher', 'Use the palette type if its version is higher'], ['never', 'Always prompt'])} />
      <DNum d={x} path="file.stationGlobalsBackups" label="Station Globals backups to keep" min={0} />
      <p className="sqe-muted">The format new files are saved in is set in File Format Options (Edit menu).</p>
    </>
  );
}

function RemoteTab({ d }: { d: D }) {
  const x = anyD(d);
  return (
    <>
      <DBool d={x} path="remoteExecution.allowRemoteCalls" label="Allow sequence calls from remote machines to run on this machine" />
      <DBool d={x} path="remoteExecution.allowAllUsers" label="Allow all users on remote machines" disabled={!d.get('remoteExecution.allowRemoteCalls')} />
      <p className="sqe-muted">Remote calls are a Sequence Adapter option (Run Sequence on Remote Computer). They need the remote engine service on the other machine.</p>
    </>
  );
}

function LocalizationTab({ d }: { d: D }) {
  const x = anyD(d);
  return (
    <>
      <DChoice d={x} path="localization.language" label="Language" options={opts(['English', 'English'], ['German', 'German'], ['French', 'French'], ['Japanese', 'Japanese'], ['Chinese (Simplified)', 'Chinese (Simplified)'], ['Korean', 'Korean'])} hint="Text the station shows comes from the language's string files. Restart to apply." />
      <DBool d={x} path="localization.localizedDecimalPoint" label="Use the system decimal point in numbers" />
    </>
  );
}

function SourceControlTab({ d }: { d: D }) {
  const x = anyD(d);
  return (
    <>
      <DChoice d={x} path="sourceControl.provider" label="Provider" options={opts(['Git', 'Git'], ['None', 'None'])} />
      <DBool d={x} path="sourceControl.checkOutWhenEdited" label="Check out files when they are edited" />
      <DBool d={x} path="sourceControl.promptToAddOnInsert" label="Prompt to add files inserted into a workspace" />
      <DBool d={x} path="sourceControl.useDialogForCheckout" label="Show a dialog box for check out" />
      <DBool d={x} path="sourceControl.displayOnlySelected" label="List only the selected files in source control dialog boxes" />
    </>
  );
}

function StationOptionsBody(props: { tab: StationTab; close(ok?: boolean): void }) {
  const station = useStation.getState().station;
  const d = useDraft<StationOptions>(() => structuredClone(useStation.getState().options));
  const [dirs, setDirs] = useState<SearchDir[]>(() => structuredClone(station.searchDirectories));
  const [tab, setTab] = useState<StationTab>(props.tab);
  const [error, setError] = useState<string | null>(null);
  const ok = async () => {
    const cur = useStation.getState().station;
    const err = await saveStation(writeStationOptions({ ...cur, searchDirectories: dirs }, d.value));
    if (err) setError(err);
    else props.close(true);
  };
  const body = {
    execution: <ExecutionTab d={d} />, timeLimits: <TimeLimitsTab d={d} />, preferences: <PreferencesTab d={d} />, model: <ModelTab d={d} />,
    userManager: <UserManagerTab d={d} />, searchDirectories: <SearchDirectoriesTab dirs={dirs} setDirs={setDirs} />, fileFormat: <FileFormatTab d={d} />,
    remoteExecution: <RemoteTab d={d} />, localization: <LocalizationTab d={d} />, sourceControl: <SourceControlTab d={d} />,
  }[tab];
  return (
    <DialogFrame title={tab === 'searchDirectories' && props.tab === 'searchDirectories' ? 'Edit Search Directories' : 'Station Options'} wide tall onOk={() => void ok()} onCancel={() => props.close()} testId="station-options">
      <Tabs tabs={TABS} active={tab} onChange={(t) => setTab(t as StationTab)} />
      <div className="sqe-tab-body">{body}</div>
      {error ? <div className="sqe-banner is-error">{error}</div> : null}
    </DialogFrame>
  );
}

export function openStationOptions(tab: StationTab = 'preferences'): Promise<boolean> {
  return openDialog<boolean>((api) => <StationOptionsBody tab={tab} close={api.close} />).then((r) => r === true);
}

