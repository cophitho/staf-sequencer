// Instrument resource strings: parse and format.
import type { ResourceAddress } from './contracts';
import { isModbusResource, parseModbusResource } from './modbus/address';
import { formatTcpipInstr, parseTcpipInstr } from './tcpip-instr';

export type { ResourceAddress } from './contracts';
export { isModbusResource, parseModbusResource } from './modbus/address';
export { HISLIP_DEFAULT_PORT, formatTcpipInstr, parseTcpipInstr } from './tcpip-instr';

export const DEFAULT_BAUD = 9600;
export const SIM_MODELS = ['DMM', 'PSU', 'SCOPE', 'FGEN', 'SWITCH'] as const;
export type SimModel = (typeof SIM_MODELS)[number];

const usage = 'Use TCPIP0::<host>::<port>::SOCKET, TCPIP0::<host>::INSTR (VXI-11), TCPIP0::<host>::hislip0::INSTR (HiSLIP), '
  + 'USB0::0x<vid>::0x<pid>::<serial>::INSTR, ASRL<path>::INSTR, MODBUS-TCP::<host>::<unit> or SIM::DMM.';

function bad(s: string, why?: string): { error: string } {
  return { error: `${why ?? `"${s}" is not an instrument resource.`} ${usage}` };
}

function parseId(s: string): number | null {
  if (/^0x[0-9a-f]{1,4}$/i.test(s)) return parseInt(s.slice(2), 16);
  if (/^\d{1,5}$/.test(s)) {
    const n = Number(s);
    return n <= 0xffff ? n : null;
  }
  return null;
}

export function parseResource(s: string): ResourceAddress | { error: string } {
  const text = s.trim();
  if (!text) return { error: `The resource is empty. ${usage}` };
  if (isModbusResource(text)) {
    try {
      return parseModbusResource(text) ?? bad(text);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  const parts = text.split('::');
  const head = parts[0].toUpperCase();

  if (head === 'SIM') {
    const model = (parts[1] ?? '').toUpperCase();
    const tail = parts.slice(2).map((p) => p.toUpperCase());
    if ((SIM_MODELS as readonly string[]).includes(model) && (tail.length === 0 || (tail.length === 1 && tail[0] === 'INSTR'))) {
      return { kind: 'sim', model: model as SimModel };
    }
    return bad(text, `"${text}" is not a simulated instrument. Use SIM::DMM, SIM::PSU or SIM::SCOPE.`);
  }

  if (/^TCPIP\d*$/.test(head)) {
    const host = parts[1] ?? '';
    const last = (parts[parts.length - 1] ?? '').toUpperCase();
    if (parts.length === 4 && last === 'SOCKET') {
      if (!host) return bad(text, `"${text}" has no host.`);
      if (!/^\d{1,5}$/.test(parts[2])) return bad(text, `"${parts[2]}" is not a port number.`);
      const port = Number(parts[2]);
      if (port < 1 || port > 65535) return bad(text, `Port ${port} is out of range (1 to 65535).`);
      return { kind: 'socket', host, port };
    }
    // VXI-11 or HiSLIP. The ::INSTR suffix is optional, as in VISA: TCPIP0::host means inst0.
    if (host && (parts.length === 2 || last === 'INSTR')) {
      const r = parseTcpipInstr(last === 'INSTR' ? text : `${text}::INSTR`);
      return 'error' in r && r.error.startsWith('Not a TCPIP INSTR') ? bad(text) : r;
    }
    return bad(text);
  }

  if (/^USB\d*$/.test(head)) {
    // USB[n]::vid::pid::serial[::interface][::INSTR]
    let rest = parts.slice(1);
    if (rest.length && rest[rest.length - 1].toUpperCase() === 'INSTR') rest = rest.slice(0, -1);
    if (rest.length === 4 && /^\d+$/.test(rest[3])) rest = rest.slice(0, 3);
    if (rest.length !== 3 || !rest[2]) return bad(text, `"${text}" needs a vendor id, product id and serial number.`);
    const vid = parseId(rest[0]);
    const pid = parseId(rest[1]);
    if (vid === null) return bad(text, `"${rest[0]}" is not a USB vendor id.`);
    if (pid === null) return bad(text, `"${rest[1]}" is not a USB product id.`);
    return { kind: 'usbtmc', vid, pid, serial: rest[2] };
  }

  if (head.startsWith('ASRL')) {
    const path = parts[0].slice(4);
    const tail = parts.slice(1).map((p) => p.toUpperCase());
    if (path.startsWith('/') && path.length > 1 && (tail.length === 0 || (tail.length === 1 && tail[0] === 'INSTR'))) {
      return { kind: 'serial', path, baud: DEFAULT_BAUD };
    }
    return bad(text, `"${text}" needs a device path, like ASRL/dev/cu.usbserial-1410::INSTR.`);
  }

  return bad(text);
}

const hex4 = (n: number) => '0x' + n.toString(16).toUpperCase().padStart(4, '0');

/** The canonical resource string for an address. */
export function formatResource(a: ResourceAddress): string {
  switch (a.kind) {
    case 'socket': return `TCPIP0::${a.host}::${a.port}::SOCKET`;
    case 'usbtmc': return `USB0::${hex4(a.vid)}::${hex4(a.pid)}::${a.serial}::INSTR`;
    case 'serial': return `ASRL${a.path}::INSTR`;
    case 'sim': return `SIM::${a.model}`;
    case 'vxi11':
    case 'hislip': return formatTcpipInstr(a);
    case 'modbus-tcp': return `MODBUS-TCP::${a.host}::${a.port}::${a.unit}`;
    case 'modbus-rtu': return `MODBUS-RTU::${a.path}::${a.baud}::${a.unit}${a.parity === 'none' ? '' : `::parity=${a.parity}`}`;
  }
}
