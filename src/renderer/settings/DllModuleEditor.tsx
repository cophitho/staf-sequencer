// Native C/C++ DLL and LabWindows/CVI Module tab editor with PE export table scanning,
// auto-detected / selectable C header (.h) parsing, bitness badge, and automatic parameter fill.
import { useEffect, useMemo, useState } from 'react';
import type { DllInspectResult } from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { applyDllFunction, formatDllFunctionLabel } from './modulePrototypes';
import { PathField } from './PathField';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function DllModuleEditor(props: {
  adapter: 'DLL' | 'CVI';
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  self: { doc: SequenceFileDoc; path: string | null };
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });

  const [inspect, setInspect] = useState<DllInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [fnFilter, setFnFilter] = useState('');

  const dllPath = m.path ?? '';
  const headerPath = str(m.extra?.header);
  const sourceFile = str(m.extra?.sourceFile);
  const baseDir = dirOf(props.self.path);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectDll || !dllPath) {
      setInspect(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void api.inspectDll({
      path: dllPath,
      header: headerPath || undefined,
      sourceFile: props.adapter === 'CVI' ? sourceFile || undefined : undefined,
      baseDir,
    })
      .then((res) => { if (live) { setInspect(res); setLoading(false); } })
      .catch((e) => {
        if (live) {
          setInspect({ ok: false, functions: [], error: e instanceof Error ? e.message : String(e) });
          setLoading(false);
        }
      });
    return () => { live = false; };
  }, [dllPath, headerPath, sourceFile, props.adapter, baseDir, reloadTick]);

  const fns = inspect?.ok ? inspect.functions : [];
  const currentFnName = m.entry ?? m.member ?? '';
  const filteredFns = useMemo(() => {
    const q = fnFilter.trim().toLowerCase();
    if (!q) return fns;
    return fns.filter((f) => f.name.toLowerCase().includes(q) || f.name === currentFnName);
  }, [fns, fnFilter, currentFnName]);
  const selectedFn = fns.find((f) => f.name === currentFnName) ?? null;

  return (
    <>
      <Field label="Module">
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', gap: 4, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>
              <PathField
                value={dllPath}
                extensions={props.adapter === 'CVI' ? ['dll', 'obj', 'lib', 'c'] : ['dll', 'so', 'dylib']}
                docPath={props.self.path}
                onCommit={(v) => set({ path: v })}
                disabled={props.disabled}
                ariaLabel="Module"
              />
            </span>
            <Button small disabled={props.disabled || !dllPath} title="Reload exports and header" onClick={() => setReloadTick((t) => t + 1)}>
              ↻
            </Button>
          </span>
          {loading ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>Scanning DLL exports and header prototypes...</span>
          ) : inspect?.ok ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>
              {inspect.bitness ? `${inspect.bitness === 'x86' ? '32-bit (x86)' : inspect.bitness === 'x64' ? '64-bit (x64)' : inspect.bitness}` : 'Native library'}
              {inspect.isManaged ? '  ·  Managed .NET assembly (consider the .NET adapter)' : ''}
              {`  ·  ${fns.length} function${fns.length === 1 ? '' : 's'}`}
              {inspect.headerPath ? `  ·  Header: ${inspect.headerPath.replace(/^.*[\\/]/, '')}` : ''}
            </span>
          ) : inspect?.error ? (
            <span className="sqe-pathfield-resolved is-missing" style={{ fontSize: 11 }}>{inspect.error}</span>
          ) : null}
        </span>
      </Field>

      <Field label="Header File (.h)">
        <PathField
          value={headerPath}
          extensions={['h', 'hpp']}
          docPath={props.self.path}
          onCommit={(v) => setExtra({ header: v || undefined })}
          disabled={props.disabled}
          ariaLabel="Header File"
        />
      </Field>

      <Field label="Function">
        {fns.length > 0 ? (
          <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              {fns.length > 12 ? (
                <input
                  className="sqe-input"
                  style={{ width: 130, flexShrink: 0, fontSize: 11 }}
                  placeholder="Filter function..."
                  value={fnFilter}
                  disabled={props.disabled}
                  onChange={(e) => setFnFilter(e.target.value)}
                />
              ) : null}
              <span style={{ flex: 1 }}>
                <Select
                  value={currentFnName}
                  options={[
                    { value: '', label: `Select a function (${filteredFns.length}${filteredFns.length !== fns.length ? ` of ${fns.length}` : ''})...` },
                    ...(!fns.some((f) => f.name === currentFnName) && currentFnName ? [{ value: currentFnName, label: currentFnName }] : []),
                    ...filteredFns.map((f) => ({ value: f.name, label: formatDllFunctionLabel(f) })),
                  ]}
                  onChange={(name) => {
                    const hit = fns.find((f) => f.name === name);
                    if (!hit) { set({ entry: name }); return; }
                    const headerName = inspect?.headerPath ? inspect.headerPath.replace(/^.*[\\/]/, '') : undefined;
                    props.onChange(applyDllFunction(m, hit, headerPath || headerName));
                  }}
                  disabled={props.disabled}
                  ariaLabel="Function"
                />
              </span>
            </span>
            {selectedFn?.doc ? (
              <span className="sqe-muted" style={{ fontSize: 11 }}>{selectedFn.doc}</span>
            ) : null}
          </span>
        ) : (
          <CommitInput
            value={currentFnName}
            onCommit={(v) => set({ entry: v })}
            disabled={props.disabled}
            ariaLabel="Function"
            placeholder="Exported function name"
          />
        )}
      </Field>

      <Field label="Calling Convention">
        <Select
          value={str(m.extra?.callingConvention, 'cdecl')}
          options={[
            { value: 'cdecl', label: 'C (cdecl)' },
            { value: 'stdcall', label: 'Standard (stdcall)' },
            { value: 'fastcall', label: 'Fastcall (fastcall)' },
            { value: 'thiscall', label: 'Thiscall (thiscall)' },
          ]}
          onChange={(v) => setExtra({ callingConvention: v })}
          disabled={props.disabled}
        />
      </Field>

      {props.adapter === 'CVI' ? (
        <Field label="Source File">
          <PathField
            value={str(m.extra?.sourceFile)}
            extensions={['c']}
            docPath={props.self.path}
            onCommit={(v) => setExtra({ sourceFile: v })}
            disabled={props.disabled}
          />
        </Field>
      ) : null}
    </>
  );
}
