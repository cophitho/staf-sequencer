// LabVIEW Module tab editor: .lvproj XML browser, VI RSRC terminal loader, LabVIEW install status,
// and direct DllModuleEditor reuse when calling Shared Library (.dll/.so/.dylib) targets.
import { useEffect, useMemo, useState } from 'react';
import type { LabViewInspectResult } from '../../shared/ipc/editor';
import type { ModuleCall, SequenceFileDoc } from '../../shared/model/doc';
import { openOptionalParameters } from '../dialogs/OptionalParameters';
import { Button, CommitInput, Field, Select } from '../dialogs/ui';
import { DllModuleEditor } from './DllModuleEditor';
import { applyLabViewTerminals } from './modulePrototypes';
import { PathField } from './PathField';

const dirOf = (p: string | null | undefined) => (p ? p.replace(/[\\/][^\\/]*$/, '') : null);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

export function LabViewModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  self: { doc: SequenceFileDoc; path: string | null };
  callType: string;
  hasInBuf?: boolean;
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });

  const [inspect, setInspect] = useState<LabViewInspectResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [viFilter, setViFilter] = useState('');

  const projectPath = str(m.extra?.projectPath);
  const viPath = m.path ?? '';
  const baseDir = dirOf(props.self.path);
  const isDll = props.callType === 'Shared Library (.dll)' || /\.(dll|so|dylib)$/i.test(viPath);

  useEffect(() => {
    let live = true;
    const api = typeof window !== 'undefined' ? window.sq?.editor : undefined;
    if (!api?.inspectLabView || (!viPath && !projectPath)) {
      setInspect(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void api.inspectLabView({ path: viPath || undefined, projectPath: projectPath || undefined, baseDir })
      .then((res) => { if (live) { setInspect(res); setLoading(false); } })
      .catch((e) => {
        if (live) {
          setInspect({ ok: false, error: e instanceof Error ? e.message : String(e) });
          setLoading(false);
        }
      });
    return () => { live = false; };
  }, [viPath, projectPath, baseDir, reloadTick]);

  const projectItems = inspect?.projectItems ?? [];
  const filteredItems = useMemo(() => {
    const q = viFilter.trim().toLowerCase();
    if (!q) return projectItems;
    return projectItems.filter((it) => it.name.toLowerCase().includes(q) || it.path === viPath);
  }, [projectItems, viFilter, viPath]);

  if (isDll) {
    return (
      <>
        <Field label="Project Path (Optional)">
          <PathField value={projectPath} extensions={['lvproj']} docPath={props.self.path} onCommit={(v) => setExtra({ projectPath: v })} disabled={props.disabled} />
        </Field>
        <DllModuleEditor adapter="DLL" module={m} onChange={props.onChange} self={props.self} disabled={props.disabled} />
      </>
    );
  }

  return (
    <>
      <Field label="Project Path (Optional)">
        <PathField value={projectPath} extensions={['lvproj']} docPath={props.self.path} onCommit={(v) => setExtra({ projectPath: v })} disabled={props.disabled} />
      </Field>

      {projectItems.length > 0 ? (
        <Field label="Project VI / Class">
          <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {projectItems.length > 12 ? (
              <input
                className="sqe-input"
                style={{ width: 130, flexShrink: 0, fontSize: 11 }}
                placeholder="Filter VI..."
                value={viFilter}
                disabled={props.disabled}
                onChange={(e) => setViFilter(e.target.value)}
              />
            ) : null}
            <span style={{ flex: 1 }}>
              <Select
                value={viPath}
                options={[
                  { value: '', label: `Select from project (${filteredItems.length})...` },
                  ...filteredItems.map((it) => ({ value: it.path, label: `${it.name}  [${it.kind}]` })),
                ]}
                onChange={(v) => { if (v) set({ path: v }); }}
                disabled={props.disabled}
                ariaLabel="Project VI / Class"
              />
            </span>
          </span>
        </Field>
      ) : null}

      <Field label={props.callType === 'Class Member Call' ? 'Class Path' : 'VI Path'}>
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', gap: 4, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>
              <PathField value={viPath} extensions={['vi', 'vim', 'lvclass', 'lvproj', 'llb', 'lvlibp', 'dll', 'lfp']} docPath={props.self.path} onCommit={(v) => set({ path: v })} disabled={props.disabled} ariaLabel="VI Path" />
            </span>
            <Button small disabled={props.disabled || (!viPath && !projectPath)} title="Reload VI / project metadata" onClick={() => setReloadTick((t) => t + 1)}>
              ↻
            </Button>
          </span>
          {loading ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>Inspecting LabVIEW file...</span>
          ) : inspect?.ok ? (
            <span className="sqe-muted" style={{ fontSize: 11 }}>
              {inspect.labviewInstalled ? `Detected: ${inspect.labviewInstalled}` : 'LabVIEW not detected locally (Direct Bridge / CLI supported)'}
              {projectItems.length > 0 ? `  ·  ${projectItems.length} project item${projectItems.length === 1 ? '' : 's'}` : ''}
              {inspect.terminals?.length ? `  ·  ${inspect.terminals.length} starter terminal${inspect.terminals.length === 1 ? '' : 's'}` : ''}
            </span>
          ) : inspect?.error ? (
            <span className="sqe-pathfield-resolved is-missing" style={{ fontSize: 11 }}>{inspect.error}</span>
          ) : null}
        </span>
      </Field>

      {props.callType === 'Class Member Call' ? (
        <Field label="Member">
          <CommitInput value={m.member ?? ''} onCommit={(v) => set({ member: v })} disabled={props.disabled} ariaLabel="Member" />
        </Field>
      ) : null}

      <div className="sqe-form-row" style={{ gap: 6 }}>
        {inspect?.terminals?.length ? (
          <Button small disabled={props.disabled} onClick={() => props.onChange(applyLabViewTerminals(m, inspect.terminals!))}>
            Load Standard Terminals
          </Button>
        ) : null}
        <Button small onClick={async () => { const r = await openOptionalParameters(m.extra?.optional as Record<string, boolean> | undefined, !!props.hasInBuf); if (r) setExtra({ optional: r }); }} disabled={props.disabled}>
          Optional Parameters...
        </Button>
      </div>
    </>
  );
}
