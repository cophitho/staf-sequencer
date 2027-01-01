// An expression control: commits on blur or Enter, shows live diagnostics, accepts lookups dragged from
// the Variables pane, and opens the Expression Browser (fx) or checks syntax (check mark).
// Supports compact borderless mode for spreadsheet-style parameter grids.
import { useMemo, useState } from 'react';
import { CommitInput, cx } from '../dialogs/ui';
import { openExpressionBrowser } from '../dialogs/ExpressionBrowser';
import { checkExpression } from './expr';
import { contextContainer } from './exprContext';
import { useExprScope } from './scope';

export function ExprField(props: {
  value: string;
  onCommit(v: string): void;
  placeholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  multiline?: boolean;
  compact?: boolean;
}) {
  const [live, setLive] = useState(props.value);
  const scope = useExprScope();
  const ctx = useMemo(() => contextContainer(scope), [scope]);
  const diags = useMemo(() => checkExpression(live, ctx), [live, ctx]);
  const err = diags.find((d) => d.severity === 'error');
  return (
    <span
      className={cx('sqe-expr', props.compact && 'is-compact', err && 'has-error')}
      title={props.compact && err ? err.message : undefined}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        const text = e.dataTransfer.getData('text/plain');
        if (!text || props.disabled) return;
        e.preventDefault();
        const next = props.value ? `${props.value}${/[\s(,=+\-*/]$/.test(props.value) ? '' : ' '}${text}` : text;
        setLive(next);
        props.onCommit(next);
      }}
    >
      <CommitInput
        value={props.value}
        mono={!props.compact}
        multiline={props.multiline}
        disabled={props.disabled}
        placeholder={props.placeholder ?? (props.compact && err ? err.message : undefined)}
        ariaLabel={props.ariaLabel}
        onChangeLive={setLive}
        onCommit={(v) => { setLive(v); props.onCommit(v); }}
      />
      <button
        type="button"
        className="sqe-expr-btn"
        title="Expression Browser"
        disabled={props.disabled}
        onClick={async () => {
          const r = await openExpressionBrowser(props.value, scope);
          if (r !== undefined) { setLive(r); props.onCommit(r); }
        }}
      >
        fx
      </button>
      <span
        className={cx('sqe-expr-state', err ? 'is-bad' : 'is-ok')}
        title={err ? err.message : 'No errors'}
        aria-label={err ? `Error: ${err.message}` : 'Expression is valid'}
      >
        {err ? '!' : '✓'}
      </span>
      {err && !props.compact ? <span className="sqe-expr-msg">{err.message}</span> : null}
    </span>
  );
}
