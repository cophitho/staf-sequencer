// Editor preference dialog boxes (Task 47): Sequence Editor Options, Debug Options, Adapter Configuration,
// Configure External Viewers and File Format Options. Each edits a draft of EditorPrefs and saves on OK.
import { useState } from 'react';
import type { EditorPrefs, ExternalViewer } from '../../shared/ipc/editor';
import { ADAPTERS, adapterInfo } from '../settings/adapters';
import { savePrefs, useStation } from '../variables/stationStore';
import { DBool, DChoice, DNum, Group, opts, useDraft, type Draft } from './form';
import { DialogFrame, openDialog } from './host';
import { Button, Check, CommitInput, Field, Grid, Select, Tabs, type Column } from './ui';

type PrefsDraft = Draft<unknown>;

function usePrefsDraft(): Draft<EditorPrefs> {
  return useDraft<EditorPrefs>(() => structuredClone(useStation.getState().prefs));
}

// ---- Sequence Editor Options --------------------------------------------------------------------

function SequenceEditorOptionsBody(props: { close(): void }) {
  const d = usePrefsDraft();
  const x = d as unknown as PrefsDraft;
  const [tab, setTab] = useState('general');
  const se = d.value.sequenceEditor;
  return (
    <DialogFrame title="Sequence Editor Options" wide onOk={async () => { await savePrefs({ sequenceEditor: d.value.sequenceEditor }); props.close(); }} onCancel={props.close} testId="editor-options">
      <Tabs tabs={[{ id: 'general', label: 'General' }, { id: 'ui', label: 'UI Configuration' }]} active={tab} onChange={setTab} />
      <div className="sqe-tab-body">
        {tab === 'general' ? (
          <>
            <DBool d={x} path="sequenceEditor.closeCompletedExecutions" label="Close completed executions automatically" />
            <DBool d={x} path="sequenceEditor.allowEditReadOnly" label="Allow editing of read-only files" />
            <DBool d={x} path="sequenceEditor.showListTooltips" label="Show tooltips in lists" />
            <DBool d={x} path="sequenceEditor.uniqueStepNames" label="Give new steps unique names" />
            <DBool d={x} path="sequenceEditor.disableViewUserManager" label="Hide the User Manager window" />
            <DChoice d={x} path="sequenceEditor.saveBeforeRunning" label="Save before running" options={opts(['prompt', 'Prompt'], ['always', 'Always'], ['never', 'Never'])} />
            <DChoice d={x} path="sequenceEditor.backupOnResave" label="Back up files saved in a newer format" options={opts(['prompt', 'Prompt'], ['always', 'Always'], ['never', 'Never'])} />
            <DNum d={x} path="sequenceEditor.mruSequenceFiles" label="Recent sequence files listed" min={0} />
            <DNum d={x} path="sequenceEditor.mruWorkspaces" label="Recent workspaces listed" min={0} />
          </>
        ) : (
          <>
            <DBool d={x} path="sequenceEditor.displayDocumentsInTabs" label="Show documents in tabs" />
            <DBool d={x} path="sequenceEditor.lockToolbarsMenus" label="Lock toolbars and menus" />
            <DBool d={x} path="sequenceEditor.lockPanes" label="Lock pane layout" />
            <Field label="Load at startup">
              <Select value={se.autoLoadConfiguration} onChange={(v) => d.set('sequenceEditor.autoLoadConfiguration', v)} options={[{ value: '', label: 'Last layout used' }, ...se.savedConfigurations.map((c) => ({ value: c, label: c }))]} />
            </Field>
            <Field label="Saved layouts" hint="Save layouts from View > Layout. Removing one here deletes it from this list.">
              <div className="sqe-chip-list">
                {se.savedConfigurations.length ? se.savedConfigurations.map((c) => (
                  <span key={c} className="sqe-badge">{c} <button type="button" className="sqe-link" aria-label={`Remove ${c}`} onClick={() => d.set('sequenceEditor.savedConfigurations', se.savedConfigurations.filter((y) => y !== c))}>x</button></span>
                )) : <span className="sqe-muted">None saved.</span>}
              </div>
            </Field>
          </>
        )}
      </div>
    </DialogFrame>
  );
}

export function openSequenceEditorOptions(): Promise<void> {
  return openDialog<void>((api) => <SequenceEditorOptionsBody close={() => api.close()} />).then(() => undefined);
}

// ---- Debug Options ------------------------------------------------------------------------------

function DebugOptionsBody(props: { close(): void }) {
  const d = usePrefsDraft();
  const x = d as unknown as PrefsDraft;
  return (
    <DialogFrame title="Debug Options" onOk={async () => { await savePrefs({ debug: d.value.debug }); props.close(); }} onCancel={props.close} testId="debug-options">
      <p className="sqe-muted">Checks for code modules. They slow execution; turn them on while you look for a problem.</p>
      <DBool d={x} path="debug.stackChecking" label="Check the stack around module calls" />
      <DBool d={x} path="debug.bufferChecking" label="Check buffers passed to modules for overruns" />
      <DBool d={x} path="debug.reportObjectLeaks" label="Report objects not released at shutdown" />
      <DBool d={x} path="debug.sendOutputToDebugger" label="Send output messages to the debugger log" />
      <DBool d={x} path="debug.reportKnownProblems" label="Report known operating system and component problems" />
    </DialogFrame>
  );
}

export function openDebugOptions(): Promise<void> {
  return openDialog<void>((api) => <DebugOptionsBody close={() => api.close()} />).then(() => undefined);
}

// ---- Adapter Configuration ----------------------------------------------------------------------

function AdaptersBody(props: { close(): void; initial?: string }) {
  const d = usePrefsDraft();
  const [sel, setSel] = useState(props.initial ?? 'Python');
  const info = adapterInfo(sel);
  const value = (id: string, def: string | boolean) => d.value.adapters[sel]?.[id] ?? def;
  const set = (id: string, v: string | boolean) => d.set('adapters', { ...d.value.adapters, [sel]: { ...(d.value.adapters[sel] ?? {}), [id]: v } });
  const list = ADAPTERS.filter((a) => a.id !== 'None');
  const columns: Column<(typeof list)[number]>[] = [
    { id: 'name', label: 'Adapter', width: '1.4fr', render: (a) => a.label },
    { id: 'status', label: 'Status', width: '1fr', render: (a) => (a.unsupported ? 'Loaded, cannot run' : a.windowsOnly ? 'Windows only' : 'Available') },
  ];
  return (
    <DialogFrame title="Adapter Configuration" wide onOk={async () => { await savePrefs({ adapters: d.value.adapters }); props.close(); }} onCancel={props.close} testId="adapters">
      <div className="sqe-split">
        <Grid columns={columns} rows={list} rowKey={(a) => a.id} selected={sel} onSelect={setSel} />
        <div>
          <b>{info.label}</b>
          {info.unsupported ? <p className="sqe-muted">Steps that use this adapter load, save and edit, and fail when run. There is no runtime for it here.</p> : null}
          {info.windowsOnly ? <p className="sqe-muted">This adapter runs only on Windows stations.</p> : null}
          {info.config.length === 0 && !info.unsupported ? <p className="sqe-muted">This adapter has no settings.</p> : null}
          {info.config.map((c) => (c.kind === 'bool'
            ? <Check key={c.id} label={c.label} checked={!!value(c.id, c.def)} onChange={(v) => set(c.id, v)} />
            : c.kind === 'choice'
              ? <Field key={c.id} label={c.label}><Select value={String(value(c.id, c.def))} options={(c.choices ?? []).map((v) => ({ value: v, label: v }))} onChange={(v) => set(c.id, v)} /></Field>
              : <Field key={c.id} label={c.label}><CommitInput value={String(value(c.id, c.def))} onCommit={(v) => set(c.id, v)} ariaLabel={c.label} /></Field>))}
        </div>
      </div>
    </DialogFrame>
  );
}

export function openAdapterConfiguration(adapter?: string): Promise<void> {
  return openDialog<void>((api) => <AdaptersBody close={() => api.close()} initial={adapter} />).then(() => undefined);
}

// ---- Configure External Viewers ------------------------------------------------------------------

function ViewersBody(props: { close(): void }) {
  const d = usePrefsDraft();
  const viewers = d.value.externalViewers.viewers;
  const [sel, setSel] = useState<number | null>(viewers.length ? 0 : null);
  const setViewers = (v: ExternalViewer[]) => d.set('externalViewers.viewers', v);
  const cur = sel !== null ? viewers[sel] : undefined;
  const patch = (q: Partial<ExternalViewer>) => sel !== null && setViewers(viewers.map((v, i) => (i === sel ? { ...v, ...q } : v)));
  const columns: Column<ExternalViewer>[] = [
    { id: 'f', label: 'Report Format', width: '0.8fr', render: (v) => v.format },
    { id: 'v', label: 'Viewer', width: '2fr', render: (v) => v.viewer || <span className="sqe-muted">System default</span> },
  ];
  return (
    <DialogFrame title="Configure External Viewers" wide onOk={async () => { await savePrefs({ externalViewers: d.value.externalViewers }); props.close(); }} onCancel={props.close} testId="external-viewers">
      <Grid columns={columns} rows={viewers} rowKey={(_v, i) => String(i)} selected={sel === null ? null : String(sel)} onSelect={(k) => setSel(Number(k))} empty="No viewers. Reports open in the system's default app." />
      <div className="sqe-pane-toolbar">
        <Button small onClick={() => { setViewers([...viewers, { format: 'html', viewer: '', arguments: '%1', autoLaunch: false }]); setSel(viewers.length); }}>Add</Button>
        <Button small onClick={() => { if (sel !== null) { setViewers(viewers.filter((_v, i) => i !== sel)); setSel(null); } }} disabled={sel === null ? 'Select a viewer.' : false}>Delete</Button>
      </div>
      {cur ? (
        <>
          <Field label="Report Format"><Select value={cur.format} onChange={(v) => patch({ format: v })} options={['html', 'xml', 'txt', 'atml', 'pdf', 'csv'].map((v) => ({ value: v, label: v.toUpperCase() }))} /></Field>
          <Field label="Viewer" hint="Leave empty for the system default app.">
            <span className="sqe-inline">
              <CommitInput value={cur.viewer} onCommit={(v) => patch({ viewer: v })} ariaLabel="Viewer" />
              <Button small onClick={async () => { const r = await window.sq?.editor?.pickFiles({ title: 'Choose Viewer' }); if (r?.[0]) patch({ viewer: r[0] }); }}>...</Button>
            </span>
          </Field>
          <Field label="Arguments" hint="%1 is the report path."><CommitInput value={cur.arguments} onCommit={(v) => patch({ arguments: v })} ariaLabel="Arguments" /></Field>
          <Check label="Open the report in this viewer when an execution ends" checked={cur.autoLaunch} onChange={(v) => patch({ autoLaunch: v })} />
        </>
      ) : null}
    </DialogFrame>
  );
}

export function openExternalViewers(): Promise<void> {
  return openDialog<void>((api) => <ViewersBody close={() => api.close()} />).then(() => undefined);
}

// ---- File Format Options -------------------------------------------------------------------------

export const FILE_FORMATS = ['XML 2026', 'XML 2019', 'XML 2016', 'INI (legacy)'];

function FileFormatBody(props: { close(): void; path?: string | null }) {
  const d = usePrefsDraft();
  const ff = d.value.fileFormat;
  const fileFmt = props.path ? ff.files.find((f) => f.path === props.path)?.format ?? '' : '';
  const setFileFmt = (format: string) => d.set('fileFormat.files', [...ff.files.filter((f) => f.path !== props.path), ...(format ? [{ path: props.path!, format }] : [])]);
  const formats = FILE_FORMATS.map((v) => ({ value: v, label: v }));
  return (
    <DialogFrame title="File Format Options" onOk={async () => { await savePrefs({ fileFormat: d.value.fileFormat }); props.close(); }} onCancel={props.close} testId="file-format">
      <Group title="New Files"><Field label="Save new files as"><Select value={ff.newFileFormat} options={formats} onChange={(v) => d.set('fileFormat.newFileFormat', v)} /></Field></Group>
      <Group title="This File">
        {props.path ? (
          <Field label="Save this file as" hint="Older formats drop features they do not support; saving warns first.">
            <Select value={fileFmt} options={[{ value: '', label: 'Same format as when opened' }, ...formats]} onChange={setFileFmt} />
          </Field>
        ) : <p className="sqe-muted">Save the file first to choose its format.</p>}
      </Group>
    </DialogFrame>
  );
}

export function openFileFormatOptions(path?: string | null): Promise<void> {
  return openDialog<void>((api) => <FileFormatBody close={() => api.close()} path={path} />).then(() => undefined);
}
