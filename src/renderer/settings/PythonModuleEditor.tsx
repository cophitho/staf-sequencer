// Python Module tab editor with live static source inspection: discovers functions, classes,
// constructors, static/class/instance methods, @property get/set, type hints, defaults, and docstrings.
import { useEffect, useMemo, useState } from 'react';
import type { PythonInspectResult, PythonMemberInfo } from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { applyPythonMember, formatPythonMemberLabel } from './modulePrototypes';
import { PathField } from './PathField';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

const MODULE_SCOPE = '__module__';

interface PyOption {
  key: string;
  label: string;
  member: PythonMemberInfo;
  access?: 'get' | 'set';
}

export function PythonModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  self: { doc: SequenceFileDoc; path: string | null };
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });

  const [inspect, setInspect] = useState<PythonInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [memberFilter, setMemberFilter] = useState('');

  const pyPath = m.path ?? '';
  const baseDir = dirOf(props.self.path);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectPython || !pyPath) {
      setInspect(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void api.inspectPython({ path: pyPath, baseDir })
      .then((res) => { if (live) { setInspect(res); setLoading(false); } })
      .catch((e) => {
        if (live) {
          setInspect({ ok: false, functions: [], classes: [], error: e instanceof Error ? e.message : String(e) });
          setLoading(false);
        }
      });
    return () => { live = false; };
  }, [pyPath, baseDir, reloadTick]);

  const classes = inspect?.ok ? inspect.classes : [];
  const moduleFns = inspect?.ok ? inspect.functions : [];
  const currentScope = m.className ? m.className : MODULE_SCOPE;
  const selectedClass = m.className ? classes.find((c) => c.name === m.className) ?? null : null;

  const options = useMemo<PyOption[]>(() => {
    const out: PyOption[] = [];
    if (currentScope === MODULE_SCOPE) {
      moduleFns.forEach((fn, i) => out.push({ key: `fn:${i}:${fn.name}`, label: formatPythonMemberLabel(fn), member: fn }));
    } else if (selectedClass) {
      selectedClass.members.forEach((cm, i) => {
        if (cm.kind === 'property' || cm.kind === 'attribute') {
          out.push({ key: `pg:${i}:${cm.name}`, label: formatPythonMemberLabel(cm, selectedClass.name, 'get'), member: cm, access: 'get' });
          if (cm.canWrite) {
            out.push({ key: `ps:${i}:${cm.name}`, label: formatPythonMemberLabel(cm, selectedClass.name, 'set'), member: cm, access: 'set' });
          }
        } else {
          out.push({ key: `cm:${i}:${cm.name}`, label: formatPythonMemberLabel(cm, selectedClass.name), member: cm });
        }
      });
    }
    return out;
  }, [currentScope, moduleFns, selectedClass]);

  const currentOp = str(m.extra?.operation, 'call');
  const currentKey = useMemo(() => {
    const name = m.member ?? m.entry ?? '';
    if (!name) return '';
    if (currentOp === 'create') return options.find((o) => o.member.kind === 'constructor')?.key ?? '';
    if (currentOp === 'get' || currentOp === 'set') {
      const hit = options.find((o) => o.member.name === name && o.access === currentOp);
      if (hit) return hit.key;
    }
    return options.find((o) => o.member.name === name)?.key ?? '';
  }, [options, m.member, m.entry, currentOp]);

  const filteredOptions = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.key === currentKey);
  }, [options, memberFilter, currentKey]);

  const selectedDoc = options.find((o) => o.key === currentKey)?.member.doc ?? '';
  const instanceExpr = str(m.extra?.instance) || str(m.extra?.instanceExpr);
  const showInstance = currentScope !== MODULE_SCOPE && (currentOp === 'create' || str(m.extra?.scope, 'instance') === 'instance');

  return (
    <>
      <Field label="Module (.py)">
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', gap: 4, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>
              <PathField value={pyPath} extensions={['py', 'pyc']} docPath={props.self.path} onCommit={(v) => set({ path: v })} disabled={props.disabled} ariaLabel="Module" />
            </span>
            <Button small disabled={props.disabled || !pyPath} title="Reload Python module metadata" onClick={() => setReloadTick((t) => t + 1)}>
              ↻
            </Button>
          </span>
          {loading ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>Scanning Python functions and classes...</span>
          ) : inspect?.ok ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>
              {`${moduleFns.length} function${moduleFns.length === 1 ? '' : 's'}  ·  ${classes.length} class${classes.length === 1 ? '' : 'es'}`}
              {inspect.moduleDoc ? `  ·  ${inspect.moduleDoc}` : ''}
            </span>
          ) : inspect?.error ? (
            <span className="sqe-pathfield-resolved is-missing" style={{ fontSize: 11 }}>{inspect.error}</span>
          ) : null}
        </span>
      </Field>

      {classes.length > 0 ? (
        <Field label="Scope / Class">
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Select
              value={currentScope}
              options={[
                { value: MODULE_SCOPE, label: `<Module Functions> (${moduleFns.length})` },
                ...classes.map((c) => ({ value: c.name, label: `class ${c.name} (${c.members.length})` })),
              ]}
              onChange={(val) => {
                setMemberFilter('');
                if (val === MODULE_SCOPE) {
                  set({ className: undefined, entry: '', member: undefined, params: [], extra: { ...m.extra, scope: 'module', operation: 'call' } });
                } else {
                  set({ className: val, entry: '', member: undefined, params: [], extra: { ...m.extra, scope: 'class', operation: 'create' } });
                }
              }}
              disabled={props.disabled}
              ariaLabel="Scope / Class"
            />
            {selectedClass?.doc ? <span className="sqe-muted" style={{ fontSize: 11 }}>{selectedClass.doc}</span> : null}
          </span>
        </Field>
      ) : null}

      <Field label="Function / Member">
        {options.length > 0 ? (
          <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {options.length > 12 ? (
                <input
                  className="sqe-input"
                  style={{ width: 130, flexShrink: 0, fontSize: 11 }}
                  placeholder="Filter member..."
                  value={memberFilter}
                  disabled={props.disabled}
                  onChange={(e) => setMemberFilter(e.target.value)}
                />
              ) : null}
              <span style={{ flex: 1 }}>
                <Select
                  value={currentKey}
                  options={[
                    { value: '', label: `Select a member (${filteredOptions.length})...` },
                    ...filteredOptions.map((o) => ({ value: o.key, label: o.label })),
                  ]}
                  onChange={(key) => {
                    const hit = options.find((o) => o.key === key);
                    if (!hit) return;
                    props.onChange(applyPythonMember(m, currentScope === MODULE_SCOPE ? undefined : currentScope, hit.member, hit.access));
                  }}
                  disabled={props.disabled}
                  ariaLabel="Function / Member"
                />
              </span>
            </span>
            {selectedDoc ? <span className="sqe-muted" style={{ fontSize: 11 }}>{selectedDoc}</span> : null}
          </span>
        ) : (
          <CommitInput value={m.entry ?? ''} onCommit={(v) => set({ entry: v, member: v })} disabled={props.disabled} ariaLabel="Function / Member" placeholder="function_name" />
        )}
      </Field>

      {showInstance ? (
        <Field label={currentOp === 'create' ? 'Store Instance' : 'Class Instance'}>
          <ExprField value={instanceExpr} onCommit={(v) => setExtra({ instance: v, instanceExpr: undefined })} disabled={props.disabled} placeholder="Locals.MyObject" />
        </Field>
      ) : null}

      <Field label="Interpreter Session">
        <Select
          value={str(m.extra?.interpreter, 'adapter')}
          options={[
            { value: 'adapter', label: 'Use Adapter Default' },
            { value: 'global', label: 'Global (shared)' },
            { value: 'perExecution', label: 'Per Execution' },
            { value: 'perThread', label: 'Per Thread' },
            { value: 'objectReference', label: 'Object Reference' },
          ]}
          onChange={(v) => setExtra({ interpreter: v })}
          disabled={props.disabled}
        />
      </Field>
    </>
  );
}
