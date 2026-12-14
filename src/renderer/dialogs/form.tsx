// Draft-bound form fields for the options dialog boxes (Task 47). A dialog edits a copy (the draft) and
// saves it on OK, so Cancel always leaves settings as they were. Fields address the draft by dot path.
import { useState, type ReactNode } from 'react';
import { Check, CommitInput, Field, NumberInput, Select, type Option } from './ui';

export function getIn(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}

/** A copy of `obj` with `path` set; containers on the way are copied, nothing else is. */
export function setIn<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split('.');
  const src = (obj ?? {}) as Record<string, unknown>;
  return { ...src, [head]: rest.length ? setIn(src[head], rest.join('.'), value) : value } as T;
}

export interface Draft<T> { value: T; get(path: string): unknown; set(path: string, v: unknown): void; replace(v: T): void }

export function useDraft<T>(initial: () => T): Draft<T> {
  const [value, setValue] = useState<T>(initial);
  return { value, get: (p) => getIn(value, p), set: (p, v) => setValue((cur) => setIn(cur, p, v)), replace: setValue };
}

type Bind = { d: Draft<unknown>; path: string; disabled?: boolean | string };

export function DBool(p: Bind & { label: string }) {
  return <Check label={p.label} checked={!!p.d.get(p.path)} onChange={(v) => p.d.set(p.path, v)} disabled={p.disabled} />;
}

export function DChoice<V extends string>(p: Bind & { label: string; options: Option<V>[]; hint?: ReactNode }) {
  return <Field label={p.label} hint={p.hint}><Select<V> value={String(p.d.get(p.path) ?? '') as V} options={p.options} onChange={(v) => p.d.set(p.path, v)} disabled={!!p.disabled} ariaLabel={p.label} /></Field>;
}

export function DNum(p: Bind & { label: string; min?: number; hint?: ReactNode }) {
  return <Field label={p.label} hint={p.hint}><NumberInput value={Number(p.d.get(p.path) ?? 0)} min={p.min} onCommit={(v) => p.d.set(p.path, v)} disabled={!!p.disabled} ariaLabel={p.label} /></Field>;
}

export function DText(p: Bind & { label: string; placeholder?: string; hint?: ReactNode; browse?: { directory?: boolean; extensions?: string[] } }) {
  const browse = p.browse;
  return (
    <Field label={p.label} hint={p.hint}>
      <span className="sqe-inline">
        <CommitInput value={String(p.d.get(p.path) ?? '')} placeholder={p.placeholder} onCommit={(v) => p.d.set(p.path, v)} disabled={!!p.disabled} ariaLabel={p.label} />
        {browse ? (
          <button type="button" className="sqe-btn is-small" disabled={!!p.disabled} onClick={async () => {
            const r = await window.sq?.editor?.pickFiles({ title: p.label, directory: browse.directory, extensions: browse.extensions });
            if (r?.[0]) p.d.set(p.path, r[0]);
          }}>...</button>
        ) : null}
      </span>
    </Field>
  );
}

export function Group(p: { title: string; children: ReactNode }) {
  return <fieldset className="sqe-group-box"><legend>{p.title}</legend>{p.children}</fieldset>;
}

export const opts = <V extends string>(...pairs: [V, string][]): Option<V>[] => pairs.map(([value, label]) => ({ value, label }));
