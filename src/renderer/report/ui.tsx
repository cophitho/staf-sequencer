// Small form controls for the result processing dialogs.
import type { ReactNode } from 'react';

export function Check({ label, value, onChange, testId }: { label: string; value: boolean; onChange(v: boolean): void; testId?: string }) {
  return <label className="sqr-check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />{label}</label>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <><span className="sqr-label">{label}</span><div className="sqr-field">{children}</div></>;
}

export function Text({ value, onChange, testId, placeholder }: { value: string; onChange(v: string): void; testId?: string; placeholder?: string }) {
  return <input className="sq-input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-testid={testId} />;
}

export function Num({ value, onChange, min = 0 }: { value: number; onChange(v: number): void; min?: number }) {
  return <input className="sq-input" type="number" min={min} value={value} onChange={(e) => onChange(Math.max(min, Number(e.target.value) || 0))} />;
}

export function Select<T extends string>({ value, options, onChange, testId }: { value: T; options: { id: T; label: string }[]; onChange(v: T): void; testId?: string }) {
  return (
    <select className="sq-input" value={value} onChange={(e) => onChange(e.target.value as T)} data-testid={testId}>
      {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: readonly { id: T; label: string }[]; value: NoInfer<T>; onChange: (t: T) => void }) {
  return (
    <div className="sq-tabs-row" role="tablist">
      {tabs.map((t) => <button key={t.id} type="button" role="tab" aria-selected={t.id === value} className={`sq-tabbtn${t.id === value ? ' is-active' : ''}`} onClick={() => onChange(t.id)}>{t.label}</button>)}
    </div>
  );
}

export function Browse({ value, onChange, kind = 'folder', extensions }: { value: string; onChange(v: string): void; kind?: 'folder' | 'file' | 'saveFile'; extensions?: string[] }) {
  return (
    <div className="sqr-row">
      <input className="sq-input" value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="sq-btn" onClick={() => void window.sq.results.browse(kind, undefined, extensions).then((p) => { if (p) onChange(p); })}>Browse...</button>
    </div>
  );
}
