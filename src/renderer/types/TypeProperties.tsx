// Type Properties dialog box (General, Version, Enumerators, Protection) and Configure Type Palettes.
import { useState } from 'react';
import type { StationDoc, TypeDef } from '../../shared/model/doc';
import { bumpVersion, compareVersions, isProtected, setTypeProtection, verifyTypePassword } from '../../shared/model/types';
import { DialogFrame, openDialog } from '../dialogs/host';
import { Button, Check, CommitInput, Field, NumberInput, Select, Tabs } from '../dialogs/ui';

export interface TypeEdit { def: TypeDef; password?: string }

export function openTypeProperties(def: TypeDef, readOnly: boolean): Promise<TypeEdit | undefined> {
  return openDialog<TypeEdit>((api) => <Body initial={def} readOnly={readOnly} close={api.close} />);
}

const versionOk = (v: string) => /^\d+(\.\d+){0,3}$/.test(v);

function Body(props: { initial: TypeDef; readOnly: boolean; close(r?: TypeEdit): void }) {
  const [tab, setTab] = useState('general');
  const [d, setD] = useState<TypeDef>(props.initial);
  const [password, setPassword] = useState('');
  const [newProt, setNewProt] = useState<'none' | 'view' | 'edit'>(props.initial.protection ?? 'none');
  const [newPassword, setNewPassword] = useState('');
  const locked = isProtected(props.initial) && !verifyTypePassword(props.initial, password);
  const ro = props.readOnly || locked;
  const isEnum = d.root.kind === 'Enum' || !!d.enumValues;
  let err: string | null = null;
  if (!versionOk(d.version)) err = 'Versions look like 1.0.0.0.';
  else if (d.earliestVersion && !versionOk(d.earliestVersion)) err = 'The earliest version looks like 1.0.0.0.';
  else if (isEnum && new Set((d.enumValues ?? []).map((e) => e.name.toLowerCase())).size !== (d.enumValues ?? []).length) err = 'Enumerator names must be unique.';
  else if (newProt !== 'none' && newProt !== (props.initial.protection ?? 'none') && !newPassword) err = 'Enter a password to protect the type.';
  const ok = () => {
    let out = d;
    if (newProt !== (props.initial.protection ?? 'none') || newPassword) out = setTypeProtection(out, newProt, newPassword, password || undefined);
    props.close({ def: out, password: password || undefined });
  };
  const tabs = [{ id: 'general', label: 'General' }, { id: 'version', label: 'Version' }, ...(isEnum ? [{ id: 'enum', label: 'Enumerators' }] : []), { id: 'protection', label: 'Protection' }];
  return (
    <DialogFrame title={`Type Properties: ${d.name}`} wide onOk={props.readOnly ? undefined : ok} okDisabled={err ?? false} onCancel={() => props.close()} testId="type-properties">
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {locked ? (
        <Field label="Password" hint="This type is password protected. Enter the password to edit it.">
          <input className="sqe-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="Type password" />
        </Field>
      ) : null}
      {tab === 'general' ? (
        <div className="sqe-form">
          <Field label="Name"><span className="sqe-readonly">{d.name}</span></Field>
          <Field label="Kind"><span className="sqe-readonly">{d.kind === 'StepType' ? 'Step Type' : `${d.root.kind} data type`}</span></Field>
          <Field label="Defined In"><span className="sqe-readonly">{d.sourceFile || 'This file'}</span></Field>
          <Field label="Comment"><CommitInput multiline value={d.root.comment ?? ''} disabled={ro} onCommit={(v) => setD({ ...d, root: { ...d.root, comment: v || undefined } })} /></Field>
        </div>
      ) : null}
      {tab === 'version' ? (
        <div className="sqe-form">
          <Field label="Version">
            <span className="sqe-inline">
              <CommitInput value={d.version} disabled={ro} onCommit={(v) => setD({ ...d, version: v.trim() })} ariaLabel="Version" />
              <Button small disabled={ro} onClick={() => setD({ ...d, version: bumpVersion(d.version), modifiedSinceLastVersion: false })}>Increment</Button>
            </span>
          </Field>
          <Check label="Modified since last version" checked={!!d.modifiedSinceLastVersion} disabled={ro} onChange={(v) => setD({ ...d, modifiedSinceLastVersion: v })} />
          <Field label="Earliest Engine Version" hint="Older engines refuse files that use this type.">
            <CommitInput value={d.earliestVersion ?? ''} disabled={ro} onCommit={(v) => setD({ ...d, earliestVersion: v.trim() || undefined })} />
          </Field>
          {compareVersions(d.version, props.initial.version) < 0 ? <p className="sqe-field-error">The new version is lower than the saved one. Files with the newer version will replace this type when they load.</p> : null}
        </div>
      ) : null}
      {tab === 'enum' ? (
        <div className="sqe-form">
          <div className="sqe-kv">
            <div className="sqe-kv-head"><span>Name</span><span>Value</span><span /></div>
            {(d.enumValues ?? []).map((e, i) => (
              <div key={i} className="sqe-kv-row">
                <CommitInput value={e.name} disabled={ro} onCommit={(v) => setD({ ...d, enumValues: d.enumValues!.map((x, j) => (j === i ? { ...x, name: v } : x)) })} />
                <NumberInput value={e.value} disabled={ro} onCommit={(v) => setD({ ...d, enumValues: d.enumValues!.map((x, j) => (j === i ? { ...x, value: Math.trunc(v) } : x)) })} />
                <Button small disabled={ro} onClick={() => setD({ ...d, enumValues: d.enumValues!.filter((_, j) => j !== i) })}>Remove</Button>
              </div>
            ))}
          </div>
          <div className="sqe-form-row">
            <Button small disabled={ro} onClick={() => { const vals = d.enumValues ?? []; const next = vals.length ? Math.max(...vals.map((v) => v.value)) + 1 : 0; setD({ ...d, enumValues: [...vals, { name: `Value${next}`, value: next }] }); }}>Add</Button>
            <Check label="Strict (refuse undefined values)" checked={!!d.enumOptions?.strict} disabled={ro} onChange={(v) => setD({ ...d, enumOptions: { ...d.enumOptions, strict: v } })} />
            <Check label="Flags (values combine with |)" checked={!!d.enumOptions?.flags} disabled={ro} onChange={(v) => setD({ ...d, enumOptions: { ...d.enumOptions, flags: v } })} />
          </div>
        </div>
      ) : null}
      {tab === 'protection' ? (
        <div className="sqe-form">
          <Field label="Protection">
            <Select<'none' | 'view' | 'edit'> value={newProt} disabled={ro} onChange={setNewProt} options={[
              { value: 'none', label: 'None' }, { value: 'edit', label: 'Locked for editing' }, { value: 'view', label: 'Locked for viewing and editing' }]} />
          </Field>
          {newProt !== 'none' ? (
            <Field label="New Password"><input className="sqe-input" type="password" value={newPassword} disabled={ro} onChange={(e) => setNewPassword(e.target.value)} aria-label="New password" /></Field>
          ) : null}
          <p className="sqe-muted">Protection never applies to instances: sequences that use the type still run.</p>
        </div>
      ) : null}
    </DialogFrame>
  );
}

// ---- Configure Type Palettes ----------------------------------------------------------------------

export function openConfigurePalettes(station: StationDoc): Promise<string[] | undefined> {
  return openDialog<string[]>((api) => <PalettesBody initial={station.typePalettes} close={api.close} />);
}

function PalettesBody(props: { initial: string[]; close(r?: string[]): void }) {
  const [list, setList] = useState(props.initial);
  const [sel, setSel] = useState(-1);
  const move = (d: -1 | 1) => { const n = [...list]; [n[sel], n[sel + d]] = [n[sel + d], n[sel]]; setList(n); setSel(sel + d); };
  return (
    <DialogFrame title="Configure Type Palettes" onOk={() => props.close(list)} onCancel={() => props.close()} testId="type-palettes">
      <p className="sqe-muted">Types in these palette files load with the station. Earlier files win when two define the same type.</p>
      <div className="sqe-change-list">
        {list.map((p, i) => <button type="button" key={p + i} className={i === sel ? 'sqe-list-item is-active' : 'sqe-list-item'} onClick={() => setSel(i)}>{p}</button>)}
        {list.length === 0 ? <p className="sqe-muted">No palette files.</p> : null}
      </div>
      <div className="sqe-toolbar">
        <Button small onClick={async () => { const r = await window.sq?.editor?.pickFiles({ title: 'Add Type Palette', extensions: ['ini'], multi: true }); if (r?.length) setList([...list, ...r.filter((x) => !list.includes(x))]); }}>Add Existing...</Button>
        <Button small onClick={() => { const name = `MyTypes${list.length ? list.length : ''}.ini`; setList([...list, name]); }}>New Palette</Button>
        <Button small disabled={sel < 0 ? 'Select a palette.' : false} onClick={() => { setList(list.filter((_, i) => i !== sel)); setSel(-1); }}>Remove</Button>
        <Button small disabled={sel <= 0 ? 'Select a palette below the first.' : false} onClick={() => move(-1)}>Move Up</Button>
        <Button small disabled={sel < 0 || sel >= list.length - 1 ? 'Select a palette above the last.' : false} onClick={() => move(1)}>Move Down</Button>
      </div>
    </DialogFrame>
  );
}
