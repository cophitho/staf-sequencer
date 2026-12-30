// SCPI Instrument Module tab editor with quick resource presets and searchable SCPI command library.
import { useMemo, useState } from 'react';
import type { ModuleCall } from '../../shared/model/doc';
import { Check, CommitInput, Field, Select } from '../dialogs/ui';
import { ExprField } from './ExprField';
import { applyScpiPreset, SCPI_PRESETS } from './modulePrototypes';

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

const RESOURCE_PRESETS = [
  { value: '"SIM::DMM"', label: 'SIM::DMM (Simulated DMM)' },
  { value: '"SIM::PSU"', label: 'SIM::PSU (Simulated Power Supply)' },
  { value: '"SIM::SCOPE"', label: 'SIM::SCOPE (Simulated Scope)' },
  { value: '"TCPIP0::192.168.1.10::INSTR"', label: 'TCPIP0::...::INSTR (VXI-11 / HiSLIP)' },
  { value: '"TCPIP0::192.168.1.10::5025::SOCKET"', label: 'TCPIP0::...::5025::SOCKET (Raw Socket)' },
  { value: '"ASRL1::INSTR"', label: 'ASRL1::INSTR (Serial / COM)' },
];

export function ScpiModuleEditor(props: {
  module: ModuleCall;
  onChange(m: ModuleCall): void;
  disabled?: boolean;
}) {
  const m = props.module;
  const set = (patch: Partial<ModuleCall>) => props.onChange({ ...m, ...patch });
  const setExtra = (patch: Record<string, unknown>) => set({ extra: { ...m.extra, ...patch } });
  const [cmdFilter, setCmdFilter] = useState('');

  const filteredPresets = useMemo(() => {
    const q = cmdFilter.trim().toLowerCase();
    if (!q) return SCPI_PRESETS;
    return SCPI_PRESETS.filter((p) => p.command.toLowerCase().includes(q) || p.description.toLowerCase().includes(q));
  }, [cmdFilter]);

  const currentCmd = m.entry ?? '';
  const selectedPreset = SCPI_PRESETS.find((p) => p.command === currentCmd) ?? null;

  return (
    <>
      <Field label="Instrument Resource">
        <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>
            <ExprField value={str(m.extra?.resource)} onCommit={(v) => setExtra({ resource: v })} disabled={props.disabled} placeholder='"SIM::DMM" or "TCPIP0::192.168.1.10::INSTR"' />
          </span>
          <Select
            value=""
            options={[{ value: '', label: 'Preset...' }, ...RESOURCE_PRESETS]}
            onChange={(v) => { if (v) setExtra({ resource: v }); }}
            disabled={props.disabled}
            ariaLabel="Resource Preset"
          />
        </span>
      </Field>

      <Field label="Command Library">
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              className="sqe-input"
              style={{ width: 130, flexShrink: 0, fontSize: 11 }}
              placeholder="Filter SCPI..."
              value={cmdFilter}
              disabled={props.disabled}
              onChange={(e) => setCmdFilter(e.target.value)}
            />
            <span style={{ flex: 1 }}>
              <Select
                value={selectedPreset ? selectedPreset.command : ''}
                options={[
                  { value: '', label: 'Choose a standard SCPI command...' },
                  ...filteredPresets.map((p) => ({ value: p.command, label: `${p.command}  —  ${p.description}` })),
                ]}
                onChange={(cmd) => {
                  const hit = SCPI_PRESETS.find((p) => p.command === cmd);
                  if (hit) props.onChange(applyScpiPreset(m, hit));
                }}
                disabled={props.disabled}
                ariaLabel="SCPI Command Library"
              />
            </span>
          </span>
          {selectedPreset ? <span className="sqe-muted" style={{ fontSize: 11 }}>{selectedPreset.description}</span> : null}
        </span>
      </Field>

      <Field label="Command">
        <CommitInput value={currentCmd} onCommit={(v) => set({ entry: v })} disabled={props.disabled} ariaLabel="Command" placeholder="*IDN? or VOLT {Locals.Volts}" />
      </Field>

      <Field label="Timeout (ms)">
        <CommitInput value={String(m.extra?.timeoutMs ?? '')} onCommit={(v) => setExtra({ timeoutMs: v === '' ? undefined : Number(v) })} disabled={props.disabled} placeholder="5000" />
      </Field>

      <Check label="Close instrument session after step" checked={Boolean(m.extra?.close)} onChange={(v) => setExtra({ close: v })} disabled={props.disabled} />
    </>
  );
}
