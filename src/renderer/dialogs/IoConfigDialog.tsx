// Configure > Instruments / IO Configuration: manages InstrumentSessions and SwitchRoutes on StationDoc.options.
import { useState } from 'react';
import type { PropertyObject } from '../../shared/model/property';
import { container, field, str } from '../../shared/model/property';
import { saveStation, useStation } from '../variables/stationStore';
import { DialogFrame, openDialog } from './host';
import { Button, Field, Grid, Tabs, type Column } from './ui';

interface InstrumentRow { name: string; resource: string; cls: string }
interface RouteRow { name: string; device: string; channels: string; from: string; to: string }

function readSessions(options: PropertyObject): InstrumentRow[] {
  const c = field(options, 'InstrumentSessions') ?? field(options, 'LogicalNames');
  if (!c) return [];
  return (c.fields ?? []).map((f) => {
    if (f.kind === 'Container') {
      return {
        name: f.name,
        resource: String((field(f, 'Resource') ?? field(f, 'ResourceName'))?.value ?? ''),
        cls: String(field(f, 'Class')?.value ?? 'SCPI'),
      };
    }
    return { name: f.name, resource: String(f.value ?? ''), cls: 'SCPI' };
  });
}

function readRoutes(options: PropertyObject): RouteRow[] {
  const c = field(options, 'SwitchRoutes');
  if (!c) return [];
  return (c.fields ?? []).map((f) => {
    if (f.kind === 'Container') {
      return {
        name: f.name,
        device: String(field(f, 'Device')?.value ?? ''),
        channels: String(field(f, 'Channels')?.value ?? ''),
        from: String(field(f, 'From')?.value ?? ''),
        to: String(field(f, 'To')?.value ?? ''),
      };
    }
    const m = /^\s*([^:]+?)\s*:\s*(.+)$/.exec(String(f.value ?? ''));
    return { name: f.name, device: m?.[1] ?? '', channels: m?.[2] ?? String(f.value ?? ''), from: '', to: '' };
  });
}

function writeIoOptions(options: PropertyObject, sessions: InstrumentRow[], routes: RouteRow[]): PropertyObject {
  const next = structuredClone(options);
  next.fields = (next.fields ?? []).filter((f) => f.name !== 'InstrumentSessions' && f.name !== 'SwitchRoutes');
  next.fields.push(
    container(
      'InstrumentSessions',
      sessions
        .filter((s) => s.name.trim())
        .map((s) => container(s.name.trim(), [str('Resource', s.resource.trim()), str('Class', s.cls || 'SCPI')])),
    ),
    container(
      'SwitchRoutes',
      routes
        .filter((r) => r.name.trim())
        .map((r) =>
          container(r.name.trim(), [
            str('Device', r.device.trim()),
            str('Channels', r.channels.trim()),
            ...(r.from.trim() ? [str('From', r.from.trim())] : []),
            ...(r.to.trim() ? [str('To', r.to.trim())] : []),
          ]),
        ),
    ),
  );
  return next;
}

const SIM_PRESETS: InstrumentRow[] = [
  { name: 'DMM1', resource: 'SIM::DMM', cls: 'DMM' },
  { name: 'PSU1', resource: 'SIM::PSU', cls: 'PowerSupply' },
  { name: 'Scope1', resource: 'SIM::SCOPE', cls: 'Scope' },
  { name: 'FGen1', resource: 'SIM::FGEN', cls: 'FunctionGenerator' },
  { name: 'Switch1', resource: 'SIM::SWITCH', cls: 'Switch' },
];

function IoConfigBody({ close }: { close(): void }) {
  const station = useStation((s) => s.station);
  const [tab, setTab] = useState('sessions');
  const [sessions, setSessions] = useState<InstrumentRow[]>(() => readSessions(station.options));
  const [routes, setRoutes] = useState<RouteRow[]>(() => readRoutes(station.options));
  const [selS, setSelS] = useState<string | null>(() => (sessions[0] ? '0' : null));
  const [selR, setSelR] = useState<string | null>(() => (routes[0] ? '0' : null));
  const [error, setError] = useState<string | null>(null);

  const sIdx = selS !== null ? Number(selS) : -1;
  const rIdx = selR !== null ? Number(selR) : -1;
  const curS = sIdx >= 0 ? sessions[sIdx] : undefined;
  const curR = rIdx >= 0 ? routes[rIdx] : undefined;

  const patchS = (p: Partial<InstrumentRow>) => sIdx >= 0 && setSessions(sessions.map((x, i) => (i === sIdx ? { ...x, ...p } : x)));
  const patchR = (p: Partial<RouteRow>) => rIdx >= 0 && setRoutes(routes.map((x, i) => (i === rIdx ? { ...x, ...p } : x)));

  const ok = async () => {
    const nextOptions = writeIoOptions(station.options, sessions, routes);
    const err = await saveStation({ ...station, options: nextOptions });
    if (err) setError(err);
    else close();
  };

  const sessionCols: Column<InstrumentRow>[] = [
    { id: 'name', label: 'Logical Name', width: '1fr', render: (r) => r.name || '(unnamed)' },
    { id: 'res', label: 'Resource Address', width: '1.6fr', render: (r) => r.resource || '(none)' },
    { id: 'cls', label: 'Class', width: '0.8fr', render: (r) => r.cls },
  ];
  const routeCols: Column<RouteRow>[] = [
    { id: 'name', label: 'Route Name', width: '1fr', render: (r) => r.name || '(unnamed)' },
    { id: 'dev', label: 'Switch Device', width: '1fr', render: (r) => r.device },
    { id: 'ch', label: 'Channels', width: '1.2fr', render: (r) => r.channels },
  ];

  return (
    <DialogFrame
      title="Instruments & IO Configuration"
      subtitle="Configure named SCPI/VISA instrument sessions and switch routes"
      icon="stepIoConfig"
      wide
      tall
      onOk={() => void ok()}
      onCancel={close}
      testId="io-config-dialog"
    >
      <Tabs
        tabs={[
          { id: 'sessions', label: `Instrument Sessions (${sessions.length})` },
          { id: 'routes', label: `Switch Routes (${routes.length})` },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'sessions' ? (
        <div className="sqe-tab-body">
          <Grid columns={sessionCols} rows={sessions} rowKey={(_r, i) => String(i)} selected={selS} onSelect={setSelS} empty="No instrument sessions configured." />
          <div className="sqe-inline">
            <Button small onClick={() => { setSessions([...sessions, { name: `Inst${sessions.length + 1}`, resource: 'SIM::DMM', cls: 'DMM' }]); setSelS(String(sessions.length)); }}>Add Session</Button>
            <Button small onClick={() => {
              const missing = SIM_PRESETS.filter((p) => !sessions.some((s) => s.name.toLowerCase() === p.name.toLowerCase()));
              if (missing.length) { setSessions([...sessions, ...missing]); setSelS(String(sessions.length)); }
            }}>Add Simulated Bench</Button>
            <Button small disabled={!curS} onClick={() => { if (curS) { setSessions(sessions.filter((_, i) => i !== sIdx)); setSelS(null); } }}>Remove</Button>
          </div>
          {curS ? (
            <div className="sqe-group-box">
              <Field label="Logical Name"><input className="sqe-input" value={curS.name} onChange={(e) => patchS({ name: e.target.value })} /></Field>
              <Field label="Resource String" hint="Examples: SIM::DMM, TCPIP0::192.168.1.10::INSTR, ASRL3::INSTR, USB0::0x1AB1::INSTR">
                <input className="sqe-input is-mono" value={curS.resource} onChange={(e) => patchS({ resource: e.target.value })} />
              </Field>
              <Field label="Instrument Class">
                <select className="sqe-select" value={curS.cls} onChange={(e) => patchS({ cls: e.target.value })}>
                  {['DMM', 'PowerSupply', 'Scope', 'FunctionGenerator', 'Switch', 'SCPI'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="sqe-tab-body">
          <Grid columns={routeCols} rows={routes} rowKey={(_r, i) => String(i)} selected={selR} onSelect={setSelR} empty="No switch routes configured." />
          <div className="sqe-inline">
            <Button small onClick={() => { setRoutes([...routes, { name: `Route${routes.length + 1}`, device: 'Switch1', channels: 'ch0->com0', from: '', to: '' }]); setSelR(String(routes.length)); }}>Add Route</Button>
            <Button small disabled={!curR} onClick={() => { if (curR) { setRoutes(routes.filter((_, i) => i !== rIdx)); setSelR(null); } }}>Remove</Button>
          </div>
          {curR ? (
            <div className="sqe-group-box">
              <Field label="Route Name"><input className="sqe-input" value={curR.name} onChange={(e) => patchR({ name: e.target.value })} /></Field>
              <Field label="Switch Device"><input className="sqe-input" value={curR.device} onChange={(e) => patchR({ device: e.target.value })} /></Field>
              <Field label="Channels"><input className="sqe-input is-mono" value={curR.channels} onChange={(e) => patchR({ channels: e.target.value })} placeholder="101,102 or ch0->com0" /></Field>
              <Field label="From / To Endpoints">
                <div className="sqe-inline">
                  <input className="sqe-input" value={curR.from} placeholder="From (optional)" onChange={(e) => patchR({ from: e.target.value })} />
                  <input className="sqe-input" value={curR.to} placeholder="To (optional)" onChange={(e) => patchR({ to: e.target.value })} />
                </div>
              </Field>
            </div>
          ) : null}
        </div>
      )}
      {error ? <div className="sqe-banner is-error">{error}</div> : null}
    </DialogFrame>
  );
}

export function openIoConfigDialog(): Promise<void> {
  return openDialog<void>((api) => <IoConfigBody close={() => api.close()} />).then(() => undefined);
}
