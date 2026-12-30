// Call Executable Module tab editor: binds extra.arguments (with legacy entry fallback),
// working directory, wait mode/timeout, and one-click ExitCode / StdOut / StdErr outputs.
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { applyExecutableOutputs } from './modulePrototypes';
import { PathField } from './PathField';

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function ExecutableModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  self: { doc: SequenceFileDoc; path: string | null };
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });
  const waitMode = str(m.extra?.wait, 'exit');

  return (
    <>
      <Field label="Executable">
        <PathField value={m.path ?? ''} extensions={['exe', 'sh', 'bat', 'cmd', '']} docPath={props.self.path} onCommit={(v) => set({ path: v })} disabled={props.disabled} ariaLabel="Executable" />
      </Field>
      <Field label="Arguments">
        <ExprField value={str(m.extra?.arguments) || (m.entry ?? '')} onCommit={(v) => set({ entry: undefined, extra: { ...m.extra, arguments: v } })} disabled={props.disabled} placeholder='"-n " + Str(Locals.Count)' />
      </Field>
      <Field label="Working Directory">
        <PathField value={str(m.extra?.workingDirectory)} directory docPath={props.self.path} onCommit={(v) => setExtra({ workingDirectory: v || undefined })} disabled={props.disabled} ariaLabel="Working Directory" />
      </Field>
      <Field label="Wait Condition">
        <Select
          value={waitMode}
          options={[
            { value: 'exit', label: 'Wait for Exit' },
            { value: 'timeout', label: 'Wait with Timeout' },
            { value: 'none', label: 'Do Not Wait' },
          ]}
          onChange={(v) => setExtra({ wait: v })}
          disabled={props.disabled}
        />
      </Field>
      {waitMode === 'timeout' ? (
        <Field label="Timeout (ms)">
          <CommitInput value={String(m.extra?.timeoutMs ?? '10000')} onCommit={(v) => setExtra({ timeoutMs: v === '' ? undefined : Number(v) })} disabled={props.disabled} />
        </Field>
      ) : null}
      <div className="sqe-form-row">
        <Button small disabled={props.disabled} onClick={() => props.onChange(applyExecutableOutputs(m))}>
          Populate Standard Outputs (ExitCode, StdOut, StdErr)
        </Button>
      </div>
    </>
  );
}
