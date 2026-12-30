// Sequence Call module tab (NI Sequence Call Module Tab): file and sequence (or expressions), the
// parameter list loaded from the called sequence's prototype, and the execution options.
import { useMemo, useState } from 'react';
import type { ModuleCall, ModuleParam, SequenceDoc, SequenceFileDoc } from '../../shared/model/doc';
import { hasFlag, PropFlags } from '../../shared/model/flags';
import { Button, Check, Field, Select } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { ParamsTable } from './ParamsTable';
import { PathField } from './PathField';
import { typeText } from '../variables/tree';

type Mode = NonNullable<NonNullable<ModuleCall['seqCall']>['executionMode']>;

/** Builds the parameter list from a sequence's Parameters, keeping values the user already set. */
export function prototypeParams(target: SequenceDoc, existing: ModuleParam[]): ModuleParam[] {
  return (target.parameters.fields ?? []).map((f) => {
    const old = existing.find((p) => p.name.toLowerCase() === f.name.toLowerCase());
    const byRef = hasFlag(f.flags, PropFlags.PassByReference);
    return { name: f.name, type: typeText(f), direction: byRef ? 'inout' : 'in', valueExpr: old?.valueExpr ?? '', useDefault: old ? old.useDefault : true };
  });
}

export function SequenceCallEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  /** The file this step lives in, and every open file, to list sequences and load prototypes. */
  self: { doc: SequenceFileDoc; path: string | null };
  openFiles: { path: string | null; name: string; doc: SequenceFileDoc }[];
  disabled?: boolean;
}) {
  const m = props.module;
  const sc = m.seqCall ?? {};
  const useCurrent = sc.useCurrentFile ?? (!m.path || m.path === '');
  const byExpr = sc.fileExpr !== undefined || sc.sequenceExpr !== undefined;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setSc = (patch: Partial<NonNullable<ModuleCall['seqCall']>>) => set({ seqCall: { ...sc, ...patch } });
  const lower = (s: string) => s.replace(/\\/g, '/').toLowerCase();
  const [seqFilter, setSeqFilter] = useState('');
  const targetDoc = useCurrent ? props.self.doc : props.openFiles.find((f) => f.path && m.path && (lower(f.path) === lower(m.path) || lower(f.path).endsWith('/' + lower(m.path))))?.doc;
  const allSeqs = targetDoc?.sequences ?? [];
  const filteredSeqs = useMemo(() => {
    const q = seqFilter.trim().toLowerCase();
    if (!q) return allSeqs;
    return allSeqs.filter((s) => s.name.toLowerCase().includes(q) || s.name === m.entry);
  }, [allSeqs, seqFilter, m.entry]);
  const target = allSeqs.find((s) => s.name === m.entry);
  const mode: Mode = sc.executionMode ?? 'sameThread';
  return (
    <div className="sqe-form">
      <Check label="Specify By Expression" checked={byExpr} disabled={props.disabled} onChange={(v) => setSc(v ? { fileExpr: useCurrent ? '' : `"${m.path ?? ''}"`, sequenceExpr: `"${m.entry ?? ''}"` } : { fileExpr: undefined, sequenceExpr: undefined })} />
      {byExpr ? (
        <>
          <Field label="File Path Expression"><ExprField value={sc.fileExpr ?? ''} onCommit={(v) => setSc({ fileExpr: v })} disabled={props.disabled} placeholder='"" means the current file' /></Field>
          <Field label="Sequence Expression"><ExprField value={sc.sequenceExpr ?? ''} onCommit={(v) => setSc({ sequenceExpr: v })} disabled={props.disabled} /></Field>
        </>
      ) : (
        <>
          <Check label="Use Current File" checked={useCurrent} disabled={props.disabled} onChange={(v) => set({ path: v ? '' : (m.path ?? ''), seqCall: { ...sc, useCurrentFile: v } })} />
          {!useCurrent ? (
            <Field label="File Path"><PathField value={m.path ?? ''} extensions={['seq']} docPath={props.self.path} onCommit={(v) => set({ path: v })} disabled={props.disabled} title="Select Sequence File" /></Field>
          ) : null}
          <Field label="Sequence" hint={targetDoc ? undefined : 'Open the file to list its sequences.'}>
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {allSeqs.length > 15 ? (
                <input
                  className="sqe-input"
                  style={{ width: 130, flexShrink: 0, fontSize: 11 }}
                  placeholder="Filter seq..."
                  value={seqFilter}
                  disabled={props.disabled}
                  onChange={(e) => setSeqFilter(e.target.value)}
                />
              ) : null}
              <span style={{ flex: 1 }}>
                <Select
                  value={m.entry ?? ''}
                  options={filteredSeqs.map((s) => ({ value: s.name, label: s.name }))}
                  onChange={(v) => {
                    const nextTarget = allSeqs.find((s) => s.name === v);
                    if (nextTarget && m.params.length === 0) {
                      set({ entry: v, params: prototypeParams(nextTarget, []) });
                    } else {
                      set({ entry: v });
                    }
                  }}
                  disabled={props.disabled}
                  ariaLabel="Sequence"
                />
              </span>
            </span>
          </Field>
        </>
      )}
      <div className="sqe-form-row">
        <span className="sqe-field-label">Parameters</span>
        <Button small disabled={target ? props.disabled : 'Choose a sequence in an open file first.'} onClick={() => target && set({ params: prototypeParams(target, m.params) })}>Load Prototype</Button>
      </div>
      <ParamsTable params={m.params} onChange={(params) => set({ params })} disabled={props.disabled} showLog={false} fixed={!!target && !byExpr} />
      <Field label="Execution Options">
        <Select<Mode> value={mode} disabled={props.disabled} onChange={(v) => setSc({ executionMode: v })} options={[
          { value: 'sameThread', label: 'None' },
          { value: 'newThread', label: 'Use New Thread' },
          { value: 'newExecution', label: 'Use New Execution' },
          { value: 'remote', label: 'Run Sequence on Remote Computer' },
        ]} />
      </Field>
      {mode === 'remote' ? <Field label="Remote Host"><ExprField value={sc.remoteHost ?? ''} onCommit={(v) => setSc({ remoteHost: v })} disabled={props.disabled} /></Field> : null}
      <Check label="Pass Parameters by Reference" checked={sc.passByReference ?? true} onChange={(v) => setSc({ passByReference: v })} disabled={props.disabled} />
    </div>
  );
}
