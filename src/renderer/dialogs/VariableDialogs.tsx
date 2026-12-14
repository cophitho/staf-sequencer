// Variable dialogs: Array Bounds, Edit Flags, Numeric Format, and Insert Named Type. Each resolves with
// the new value or undefined on Cancel; the caller turns the value into one undoable op.
import { useMemo, useState } from 'react';
import type { PropertyObject } from '../../shared/model/property';
import { flagNames, PROP_FLAG_NAMES, PropFlags, setFlag, unknownFlagBits } from '../../shared/model/flags';
import { buildFormat, parseFormat, type FormatSpec } from '../variables/varOps';
import { formatNumber } from '../variables/tree';
import { DialogFrame, openDialog } from './host';
import { Button, Check, Field, NumberInput, Select } from './ui';

// ---- Array Bounds ---------------------------------------------------------------------------------

export interface Bounds { lower: number[]; upper: number[] }

export function boundsError(b: Bounds): string | null {
  if (b.lower.length === 0) return 'An array needs at least one dimension.';
  if (b.lower.length > 8) return 'Use 8 dimensions or fewer.';
  for (let d = 0; d < b.lower.length; d++) {
    if (!Number.isInteger(b.lower[d]) || !Number.isInteger(b.upper[d])) return 'Bounds must be whole numbers.';
    if (b.upper[d] < b.lower[d] - 1) return `Dimension ${d + 1}: the upper bound must be at least the lower bound minus 1.`;
  }
  const total = b.lower.reduce((n, lo, d) => n * Math.max(0, b.upper[d] - lo + 1), 1);
  if (total > 1_000_000) return 'That is more than a million elements.';
  return null;
}

export function openArrayBounds(title: string, initial: Bounds): Promise<Bounds | undefined> {
  return openDialog<Bounds>((api) => <BoundsBody title={title} initial={initial} close={api.close} />);
}

function BoundsBody(props: { title: string; initial: Bounds; close(b?: Bounds): void }) {
  const [b, setB] = useState<Bounds>(props.initial);
  const [empty, setEmpty] = useState(props.initial.upper.some((u, d) => u < props.initial.lower[d]));
  const value: Bounds = empty ? { lower: b.lower, upper: b.lower.map((l) => l - 1) } : b;
  const err = boundsError(value);
  const setDim = (d: number, k: 'lower' | 'upper', v: number) => setB({ ...b, [k]: b[k].map((x, i) => (i === d ? Math.trunc(v) : x)) });
  return (
    <DialogFrame title={props.title} onOk={() => !err && props.close(value)} okDisabled={err ?? false} onCancel={() => props.close()} testId="array-bounds">
      <Check label="Empty array" checked={empty} onChange={setEmpty} />
      <div className="sqe-kv">
        <div className="sqe-kv-head"><span>Lower bound</span><span>Upper bound</span><span /></div>
        {b.lower.map((lo, d) => (
          <div key={d} className="sqe-kv-row">
            <NumberInput value={lo} onCommit={(v) => setDim(d, 'lower', v)} ariaLabel={`Lower bound ${d + 1}`} />
            <NumberInput value={empty ? lo - 1 : b.upper[d]} onCommit={(v) => setDim(d, 'upper', v)} disabled={empty} ariaLabel={`Upper bound ${d + 1}`} />
            <Button small disabled={b.lower.length === 1 ? 'An array needs one dimension.' : false} onClick={() => setB({ lower: b.lower.filter((_, i) => i !== d), upper: b.upper.filter((_, i) => i !== d) })}>Remove</Button>
          </div>
        ))}
      </div>
      <div className="sqe-form-row">
        <Button small onClick={() => setB({ lower: [...b.lower, 0], upper: [...b.upper, 0] })} disabled={b.lower.length >= 8 ? 'Use 8 dimensions or fewer.' : false}>Add Dimension</Button>
        <span className="sqe-muted">{err ?? `${value.lower.reduce((n, lo, d) => n * Math.max(0, value.upper[d] - lo + 1), 1)} elements`}</span>
      </div>
    </DialogFrame>
  );
}

// ---- Edit Flags -----------------------------------------------------------------------------------

export function openEditFlags(prop: PropertyObject): Promise<number | undefined> {
  return openDialog<number>((api) => <FlagsBody prop={prop} close={api.close} />);
}

function FlagsBody(props: { prop: PropertyObject; close(f?: number): void }) {
  const [flags, setFlags] = useState(props.prop.flags >>> 0);
  const unknown = unknownFlagBits(flags);
  return (
    <DialogFrame title={`Edit Flags: ${props.prop.name}`} onOk={() => props.close(flags)} onCancel={() => props.close()} testId="edit-flags">
      <div className="sqe-filter-grid">
        {PROP_FLAG_NAMES.map((n) => (
          <Check key={n} label={n.replace(/([a-z])([A-Z])/g, '$1 $2')} checked={flagNames(flags).includes(n)} onChange={(v) => setFlags(setFlag(flags, PropFlags[n], v))} />
        ))}
      </div>
      <p className="sqe-muted">Flags word: 0x{flags.toString(16).padStart(8, '0')}{unknown ? `. Bits 0x${unknown.toString(16)} come from the file and are kept as they are.` : ''}</p>
    </DialogFrame>
  );
}

// ---- Numeric Format -------------------------------------------------------------------------------

export function openNumericFormat(name: string, initial: string, sample: number | bigint = 1234.5678): Promise<string | undefined> {
  return openDialog<string>((api) => <FormatBody name={name} initial={initial} sample={sample} close={api.close} />);
}

function FormatBody(props: { name: string; initial: string; sample: number | bigint; close(f?: string): void }) {
  const [s, setS] = useState<FormatSpec>(() => parseFormat(props.initial));
  const fmt = buildFormat(s);
  const integer = ['decimal', 'hex', 'octal', 'binary'].includes(s.type);
  const preview = useMemo(() => formatNumber(props.sample, fmt), [props.sample, fmt]);
  return (
    <DialogFrame title={`Numeric Format: ${props.name}`} onOk={() => props.close(fmt)} onCancel={() => props.close()} testId="numeric-format">
      <Field label="Type">
        <Select<FormatSpec['type']> value={s.type} onChange={(type) => setS({ ...s, type })} options={[
          { value: 'default', label: 'Default' }, { value: 'decimal', label: 'Decimal' }, { value: 'hex', label: 'Hexadecimal' },
          { value: 'octal', label: 'Octal' }, { value: 'binary', label: 'Binary' }, { value: 'real', label: 'Real (fixed point)' },
          { value: 'exponent', label: 'Exponential' }, { value: 'auto', label: 'Automatic (significant digits)' },
        ]} />
      </Field>
      {s.type !== 'default' ? (
        <>
          <Field label="Width"><NumberInput min={0} value={s.width ?? 0} onCommit={(v) => setS({ ...s, width: v > 0 ? Math.trunc(v) : undefined })} /></Field>
          {!integer ? <Field label={s.type === 'auto' ? 'Significant Digits' : 'Digits of Precision'}><NumberInput min={0} value={s.precision ?? 6} onCommit={(v) => setS({ ...s, precision: Math.trunc(v) })} /></Field> : null}
          {integer && s.type !== 'decimal' ? <Check label="Show prefix (0x, 0, 0b)" checked={!!s.prefix} onChange={(v) => setS({ ...s, prefix: v })} /> : null}
          {integer ? <Check label="64-bit" checked={!!s.int64} onChange={(v) => setS({ ...s, int64: v })} /> : null}
        </>
      ) : null}
      <Field label="Format String"><code className="sqe-preview">{fmt || '(default)'}</code></Field>
      <Field label="Example"><code className="sqe-preview">{preview}</code></Field>
    </DialogFrame>
  );
}

// ---- Choose a named type --------------------------------------------------------------------------

export function openChooseType(title: string, names: string[]): Promise<string | undefined> {
  return openDialog<string>((api) => <ChooseBody title={title} names={names} close={api.close} />);
}

function ChooseBody(props: { title: string; names: string[]; close(n?: string): void }) {
  const [filter, setFilter] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const list = props.names.filter((n) => n.toLowerCase().includes(filter.toLowerCase()));
  return (
    <DialogFrame title={props.title} onOk={() => sel && props.close(sel)} okDisabled={sel ? false : 'Choose a type.'} onCancel={() => props.close()}>
      <input className="sqe-input" placeholder="Filter types" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus aria-label="Filter types" />
      <div className="sqe-change-list">
        {list.map((n) => (
          <button type="button" key={n} className={sel === n ? 'sqe-list-item is-active' : 'sqe-list-item'} onClick={() => setSel(n)} onDoubleClick={() => props.close(n)}>{n}</button>
        ))}
        {list.length === 0 ? <p className="sqe-muted">No types match.</p> : null}
      </div>
    </DialogFrame>
  );
}
