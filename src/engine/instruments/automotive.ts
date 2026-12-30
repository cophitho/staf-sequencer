// Stateful automotive bus manager for CAN / CAN-FD, UDS (ISO 14229), and XCP (ASAM MCD-1).
// Built-in SIM::CAN* / SIM::ECU* runs completely offline with a realistic virtual bus, diagnostic ECU,
// and XCP calibration slave (always marked simulated: true by the step behavior).
// On Windows, PCAN::USBBUS1..16 lazily binds to PCANBasic.dll via koffi when installed.
import { createRequire } from 'node:module';

export const isSimCan = (iface: string): boolean => /^SIM::/i.test(iface.trim());

export const UDS_NRC_NAMES: Record<number, string> = {
  0x10: 'generalReject',
  0x11: 'serviceNotSupported',
  0x12: 'subFunctionNotSupported',
  0x13: 'incorrectMessageLengthOrInvalidFormat',
  0x14: 'responseTooLong',
  0x22: 'conditionsNotCorrect',
  0x24: 'requestSequenceError',
  0x31: 'requestOutOfRange',
  0x33: 'securityAccessDenied',
  0x35: 'invalidKey',
  0x36: 'exceededNumberOfAttempts',
  0x37: 'requiredTimeDelayNotExpired',
  0x70: 'uploadDownloadNotAccepted',
  0x71: 'transferDataSuspended',
  0x72: 'generalProgrammingFailure',
  0x73: 'wrongBlockSequenceCounter',
  0x78: 'responsePending',
  0x7e: 'subFunctionNotSupportedInActiveSession',
  0x7f: 'serviceNotSupportedInActiveSession',
};

export interface CanFrame {
  arbId: number;
  data: Uint8Array;
  extended: boolean;
  canFd: boolean;
  brSwitch: boolean;
  timestampMs: number;
}

export interface CanInitOptions {
  sessionName: string;
  iface: string;
  bitrate: number;
  canFd?: boolean;
  dataBitrate?: number;
  extendedId?: boolean;
  listenOnly?: boolean;
}

export interface UdsResponse {
  positive: boolean;
  serviceId: string;
  nrc: string;
  nrcName: string;
  rawHex: string;
  decodedText: string;
  bytes: Uint8Array;
}

export interface XcpResult {
  data: number;
  rawHex: string;
  bytes: Uint8Array;
}

export function parseCanId(raw: string | number): number {
  if (typeof raw === 'number') return raw >>> 0;
  const t = raw.trim();
  if (!t) return 0;
  if (/^0x/i.test(t)) {
    const v = parseInt(t.slice(2), 16);
    if (!Number.isFinite(v) || v < 0) throw new Error(`Invalid CAN ID: "${raw}"`);
    return v >>> 0;
  }
  const v = Number(t);
  if (!Number.isFinite(v) || v < 0) throw new Error(`Invalid CAN ID: "${raw}"`);
  return Math.floor(v) >>> 0;
}

export function formatCanId(id: number, extended = false): string {
  const width = extended || id > 0x7ff ? 8 : 3;
  return `0x${(id >>> 0).toString(16).toUpperCase().padStart(width, '0')}`;
}

export function parseHexBytes(raw: string): Uint8Array {
  const cleaned = raw.trim();
  if (!cleaned) return new Uint8Array(0);
  const tokens = cleaned.includes(' ') || cleaned.includes(',') || cleaned.includes('-')
    ? cleaned.split(/[\s,\-]+/).filter(Boolean)
    : (() => {
        const stripped = cleaned.replace(/^0x/i, '');
        if (!/^[0-9a-fA-F]+$/.test(stripped)) throw new Error(`Invalid hex byte string: "${raw}"`);
        const padded = stripped.length % 2 === 1 ? `0${stripped}` : stripped;
        const out: string[] = [];
        for (let i = 0; i < padded.length; i += 2) out.push(padded.slice(i, i + 2));
        return out;
      })();
  const bytes = new Uint8Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{1,2}$/.test(tok)) throw new Error(`Invalid hex byte "${tokens[i]}" in "${raw}"`);
    bytes[i] = parseInt(tok, 16);
  }
  return bytes;
}

export function formatHexBytes(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function asciiToBytes(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function bytesToPrintableAscii(bytes: Uint8Array): string {
  if (!bytes.length) return '';
  let printable = true;
  for (const b of bytes) {
    if (b < 0x20 || b > 0x7e) { printable = false; break; }
  }
  return printable ? String.fromCharCode(...bytes) : '';
}

const SECURITY_KEY_MASK = 0x5a5a5a5a;
const FIXED_SEED = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);

class SimEcuState {
  session = 0x01; // 0x01 default, 0x02 programming, 0x03 extended
  securityUnlocked = false;
  seedIssued = false;
  dids = new Map<number, Uint8Array>([
    [0xf190, asciiToBytes('STAFSIM0000000001')],
    [0xf18c, asciiToBytes('ECU-SIM-0042')],
    [0xf195, asciiToBytes('SW-1.4.2')],
    [0xf199, asciiToBytes('20261230')],
  ]);
  dtcs: Uint8Array[] = [new Uint8Array([0x01, 0x23, 0x45, 0x09])];

  // XCP slave state
  xcpConnected = false;
  mta = 0x08001000;
  mtaExt = 0;
  memory = new Map<number, Uint8Array>();

  constructor() {
    this.seedXcpFloat(0x08001000, 1850.0); // Engine speed RPM
    this.seedXcpFloat(0x08001004, 88.5); // Coolant temp °C
    this.seedXcpFloat(0x08001008, 13.85); // Battery voltage V
    this.seedXcpUint32(0x0800100c, 42); // Counter / calibration version
  }

  private seedXcpFloat(addr: number, v: number): void {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, v, true);
    this.writeMem(addr, new Uint8Array(buf));
  }

  private seedXcpUint32(addr: number, v: number): void {
    const buf = new ArrayBuffer(4);
    new DataView(buf).setUint32(0, v >>> 0, true);
    this.writeMem(addr, new Uint8Array(buf));
  }

  readMem(addr: number, length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      const a = (addr + i) >>> 0;
      const base = (a & ~3) >>> 0;
      const block = this.memory.get(base);
      out[i] = block ? block[a & 3] : 0;
    }
    return out;
  }

  writeMem(addr: number, data: Uint8Array): void {
    for (let i = 0; i < data.length; i++) {
      const a = (addr + i) >>> 0;
      const base = (a & ~3) >>> 0;
      let block = this.memory.get(base);
      if (!block) {
        block = new Uint8Array(4);
        this.memory.set(base, block);
      }
      block[a & 3] = data[i];
    }
  }

  private nrc(sid: number, code: number): UdsResponse {
    const bytes = new Uint8Array([0x7f, sid & 0xff, code & 0xff]);
    const nrcHex = `0x${code.toString(16).toUpperCase().padStart(2, '0')}`;
    const name = UDS_NRC_NAMES[code] ?? 'unknownNRC';
    return {
      positive: false,
      serviceId: `0x${sid.toString(16).toUpperCase().padStart(2, '0')}`,
      nrc: nrcHex,
      nrcName: name,
      rawHex: formatHexBytes(bytes),
      decodedText: `Negative response: ${name} (${nrcHex})`,
      bytes,
    };
  }

  private pos(sid: number, payload: number[] | Uint8Array, decodedText: string): UdsResponse {
    const posSid = (sid + 0x40) & 0xff;
    const body = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
    const bytes = new Uint8Array(1 + body.length);
    bytes[0] = posSid;
    bytes.set(body, 1);
    return {
      positive: true,
      serviceId: `0x${posSid.toString(16).toUpperCase().padStart(2, '0')}`,
      nrc: '',
      nrcName: '',
      rawHex: formatHexBytes(bytes),
      decodedText,
      bytes,
    };
  }

  handleUds(sid: number, subOrDidBytes: Uint8Array, payload: Uint8Array): UdsResponse {
    switch (sid) {
      case 0x10: {
        // DiagnosticSessionControl
        const sub = subOrDidBytes[0] ?? 0x01;
        if (sub !== 0x01 && sub !== 0x02 && sub !== 0x03) return this.nrc(sid, 0x12);
        this.session = sub;
        if (sub === 0x01) {
          this.securityUnlocked = false;
          this.seedIssued = false;
        }
        const label = sub === 0x01 ? 'Default' : sub === 0x02 ? 'Programming' : 'Extended';
        return this.pos(sid, [sub, 0x00, 0x32, 0x01, 0xf4], `Session -> ${label} (P2=50ms, P2*=5000ms)`);
      }
      case 0x3e: {
        // TesterPresent
        const sub = subOrDidBytes[0] ?? 0x00;
        if ((sub & 0x7f) !== 0x00) return this.nrc(sid, 0x12);
        return this.pos(sid, [0x00], 'TesterPresent OK');
      }
      case 0x22: {
        // ReadDataByIdentifier
        if (subOrDidBytes.length < 2) return this.nrc(sid, 0x13);
        const did = (subOrDidBytes[0] << 8) | subOrDidBytes[1];
        const data = this.dids.get(did);
        if (!data) return this.nrc(sid, 0x31);
        const body = new Uint8Array(2 + data.length);
        body[0] = subOrDidBytes[0];
        body[1] = subOrDidBytes[1];
        body.set(data, 2);
        const txt = bytesToPrintableAscii(data);
        const didHex = `0x${did.toString(16).toUpperCase().padStart(4, '0')}`;
        return this.pos(sid, body, txt ? `DID ${didHex} = "${txt}"` : `DID ${didHex} = ${formatHexBytes(data)}`);
      }
      case 0x2e: {
        // WriteDataByIdentifier
        if (subOrDidBytes.length < 2) return this.nrc(sid, 0x13);
        if (this.session === 0x01) return this.nrc(sid, 0x7f);
        const did = (subOrDidBytes[0] << 8) | subOrDidBytes[1];
        if (did === 0xf199 && !this.securityUnlocked) return this.nrc(sid, 0x33);
        if (!payload.length) return this.nrc(sid, 0x13);
        this.dids.set(did, new Uint8Array(payload));
        const didHex = `0x${did.toString(16).toUpperCase().padStart(4, '0')}`;
        return this.pos(sid, [subOrDidBytes[0], subOrDidBytes[1]], `Wrote DID ${didHex} (${payload.length} bytes)`);
      }
      case 0x27: {
        // SecurityAccess
        const sub = subOrDidBytes[0] ?? 0x01;
        if (sub === 0x01) {
          this.seedIssued = true;
          return this.pos(sid, [0x01, ...FIXED_SEED], `Seed = ${formatHexBytes(FIXED_SEED)}`);
        }
        if (sub === 0x02) {
          if (!this.seedIssued) return this.nrc(sid, 0x24);
          if (payload.length !== 4) return this.nrc(sid, 0x13);
          const seedVal = new DataView(FIXED_SEED.buffer).getUint32(0, false);
          const expected = (seedVal ^ SECURITY_KEY_MASK) >>> 0;
          const got = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0, false);
          if (got !== expected) return this.nrc(sid, 0x35);
          this.securityUnlocked = true;
          this.seedIssued = false;
          return this.pos(sid, [0x02], 'Security access unlocked');
        }
        return this.nrc(sid, 0x12);
      }
      case 0x31: {
        // RoutineControl
        if (subOrDidBytes.length < 1) return this.nrc(sid, 0x13);
        const sub = subOrDidBytes[0];
        const ridHi = subOrDidBytes.length >= 2 ? subOrDidBytes[1] : payload[0];
        const ridLo = subOrDidBytes.length >= 3 ? subOrDidBytes[2] : payload[1];
        if (ridHi === 0xff && ridLo === 0x00) {
          return this.pos(sid, [sub, 0xff, 0x00, 0x00], 'Routine 0xFF00 SelfTest passed');
        }
        return this.nrc(sid, 0x31);
      }
      case 0x19: {
        // ReadDTCInformation
        const sub = subOrDidBytes[0] ?? 0x02;
        if (sub !== 0x02) return this.nrc(sid, 0x12);
        const flat: number[] = [0x02, 0xff];
        for (const dtc of this.dtcs) flat.push(...dtc);
        return this.pos(sid, flat, `${this.dtcs.length} DTC(s) reported`);
      }
      case 0x14: {
        // ClearDiagnosticInformation
        this.dtcs = [];
        return this.pos(sid, [], 'DTCs cleared');
      }
      case 0x11: {
        // ECUReset
        const sub = subOrDidBytes[0] ?? 0x01;
        if (sub !== 0x01 && sub !== 0x03) return this.nrc(sid, 0x12);
        this.session = 0x01;
        this.securityUnlocked = false;
        this.seedIssued = false;
        return this.pos(sid, [sub], `ECU reset (${sub === 0x01 ? 'Hard' : 'Soft'})`);
      }
      default:
        return this.nrc(sid, 0x11);
    }
  }
}

export function encodeXcpValue(value: number, dataType: string, rawBytes?: Uint8Array): Uint8Array {
  const dt = dataType.toLowerCase();
  if (dt === 'bytes' && rawBytes) return new Uint8Array(rawBytes);
  const buf = new ArrayBuffer(dt === 'uint8' || dt === 'int8' ? 1 : dt === 'uint16' || dt === 'int16' ? 2 : 4);
  const view = new DataView(buf);
  switch (dt) {
    case 'float32': view.setFloat32(0, value, true); break;
    case 'uint32': view.setUint32(0, Math.round(value) >>> 0, true); break;
    case 'int32': view.setInt32(0, Math.round(value), true); break;
    case 'uint16': view.setUint16(0, Math.round(value) & 0xffff, true); break;
    case 'int16': view.setInt16(0, Math.round(value), true); break;
    case 'uint8': view.setUint8(0, Math.round(value) & 0xff); break;
    case 'int8': view.setInt8(0, Math.round(value)); break;
    default: view.setFloat32(0, value, true); break;
  }
  return new Uint8Array(buf);
}

export function decodeXcpValue(bytes: Uint8Array, dataType: string): number {
  if (!bytes.length) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (dataType.toLowerCase()) {
    case 'float32': return bytes.length >= 4 ? view.getFloat32(0, true) : 0;
    case 'uint32': return bytes.length >= 4 ? view.getUint32(0, true) : 0;
    case 'int32': return bytes.length >= 4 ? view.getInt32(0, true) : 0;
    case 'uint16': return bytes.length >= 2 ? view.getUint16(0, true) : 0;
    case 'int16': return bytes.length >= 2 ? view.getInt16(0, true) : 0;
    case 'uint8': return view.getUint8(0);
    case 'int8': return view.getInt8(0);
    case 'bytes': return bytes[0];
    default: return bytes.length >= 4 ? view.getFloat32(0, true) : bytes[0];
  }
}

interface PcanApi {
  channel: number;
  uninit(channel: number): number;
  write(channel: number, msg: Record<string, unknown>): number;
  read(channel: number, msg: Record<string, unknown>, ts: Record<string, unknown>): number;
}

const PCAN_BAUD_MAP: Record<number, number> = {
  1000000: 0x0014,
  500000: 0x001c,
  250000: 0x011c,
  125000: 0x031c,
  100000: 0x432f,
};

const PCAN_ERROR_OK = 0x00000;
const PCAN_ERROR_QRCVEMPTY = 0x00020;

function tryOpenPcan(iface: string, bitrate: number): PcanApi {
  if (process.platform !== 'win32') {
    throw new Error(`PCAN-Basic hardware interface "${iface}" requires Windows with PCANBasic.dll installed. Use SIM::CAN0 for offline simulation.`);
  }
  const m = /USBBUS(\d+)/i.exec(iface);
  const idx = m ? Math.max(1, Math.min(16, Number(m[1]))) : 1;
  const channel = 0x50 + idx; // PCAN_USBBUS1 = 0x51
  const req = createRequire(import.meta.url);
  let koffi: typeof import('koffi');
  try {
    koffi = req('koffi') as typeof import('koffi');
  } catch (e) {
    throw new Error(`Native FFI (koffi) unavailable for ${iface}: ${(e as Error).message}`);
  }
  let lib: ReturnType<typeof koffi.load>;
  try {
    lib = koffi.load('PCANBasic.dll');
  } catch {
    throw new Error(
      `PCANBasic.dll was not found on this machine for "${iface}". Install PEAK-System PCAN-Basic drivers (or copy PCANBasic.dll to System32 / PATH), or switch Interface to SIM::CAN0.`,
    );
  }
  const TPCANMsg = koffi.struct('TPCANMsg_STAF', {
    ID: 'uint32',
    MSGTYPE: 'uint8',
    LEN: 'uint8',
    DATA: koffi.array('uint8', 8),
  });
  const TPCANTimestamp = koffi.struct('TPCANTimestamp_STAF', {
    millis: 'uint32',
    millis_overflow: 'uint16',
    micros: 'uint16',
  });
  const fnInit = lib.func('uint32 __stdcall CAN_Initialize(uint16 Channel, uint16 Btr0Btr1, uint8 HwType, uint32 IOPort, uint16 Interrupt)');
  const fnUninit = lib.func('uint32 __stdcall CAN_Uninitialize(uint16 Channel)');
  const fnWrite = lib.func('uint32 __stdcall CAN_Write(uint16 Channel, TPCANMsg_STAF *MessageBuffer)');
  const fnRead = lib.func('uint32 __stdcall CAN_Read(uint16 Channel, _Out_ TPCANMsg_STAF *MessageBuffer, _Out_ TPCANTimestamp_STAF *TimestampBuffer)');
  const btr = PCAN_BAUD_MAP[bitrate] ?? PCAN_BAUD_MAP[500000];
  const st = fnInit(channel, btr, 0, 0, 0) as number;
  if (st !== PCAN_ERROR_OK) {
    throw new Error(`CAN_Initialize(${iface}, ${bitrate}) failed with PCAN status 0x${st.toString(16).toUpperCase()}.`);
  }
  void TPCANMsg;
  void TPCANTimestamp;
  return {
    channel,
    uninit: (ch) => fnUninit(ch) as number,
    write: (ch, msg) => fnWrite(ch, msg) as number,
    read: (ch, msg, ts) => fnRead(ch, msg, ts) as number,
  };
}

interface CanSession {
  opts: CanInitOptions;
  simulated: boolean;
  rxQueue: CanFrame[];
  ecu: SimEcuState;
  pcan?: PcanApi;
}

const MAX_RX_BUFFER = 512;

export class AutomotiveManager {
  private sessions = new Map<string, CanSession>();

  open(opts: CanInitOptions): { simulated: boolean; message: string } {
    const key = opts.sessionName.trim() || 'CAN0';
    if (this.sessions.has(key)) this.close(key);
    const iface = (opts.iface || 'SIM::CAN0').trim();
    if (isSimCan(iface)) {
      this.sessions.set(key, { opts: { ...opts, sessionName: key, iface }, simulated: true, rxQueue: [], ecu: new SimEcuState() });
      const mode = opts.canFd ? `CAN-FD (${opts.bitrate}/${opts.dataBitrate ?? 2000000})` : `CAN (${opts.bitrate})`;
      return { simulated: true, message: `Opened simulated ${mode} session "${key}" on ${iface}` };
    }
    if (/^PCAN::/i.test(iface)) {
      const pcan = tryOpenPcan(iface, opts.bitrate || 500000);
      this.sessions.set(key, { opts: { ...opts, sessionName: key, iface }, simulated: false, rxQueue: [], ecu: new SimEcuState(), pcan });
      return { simulated: false, message: `Opened PCAN-Basic session "${key}" on ${iface} @ ${opts.bitrate} bps` };
    }
    if (/^J2534::/i.test(iface)) {
      throw new Error(
        `Direct J2534 transport ("${iface}") requires a vendor PassThru DLL (.NET/C++ bridge). Use SIM::CAN0 for simulation, PCAN::USBBUS1 for PCAN-Basic, or call your J2534 adapter via a .NET/DLL step.`,
      );
    }
    if (/^VectorXL::/i.test(iface)) {
      throw new Error(
        `Direct Vector XL transport ("${iface}") requires vxlapi64.dll via a .NET/C++ bridge. Use SIM::CAN0 for simulation, PCAN::USBBUS1 for PCAN-Basic, or call your Vector XL library via a .NET/DLL step.`,
      );
    }
    throw new Error(`Unsupported CAN interface "${iface}". Supported prefixes: SIM::CAN0, PCAN::USBBUS1, J2534::Default, VectorXL::0.`);
  }

  private require(sessionName: string): CanSession {
    const key = sessionName.trim() || 'CAN0';
    const s = this.sessions.get(key);
    if (!s) throw new Error(`CAN session "${key}" is not open. Run a CAN Init / Open step first.`);
    return s;
  }

  isSimulated(sessionName: string): boolean {
    const s = this.sessions.get(sessionName.trim() || 'CAN0');
    return s ? s.simulated : false;
  }

  injectRxFrame(sessionName: string, frame: Omit<CanFrame, 'timestampMs'> & { timestampMs?: number }): void {
    const s = this.require(sessionName);
    s.rxQueue.push({ ...frame, timestampMs: frame.timestampMs ?? Date.now() });
    if (s.rxQueue.length > MAX_RX_BUFFER) s.rxQueue.shift();
  }

  transmit(sessionName: string, frame: { arbId: number; data: Uint8Array; extended?: boolean; canFd?: boolean; brSwitch?: boolean }): void {
    const s = this.require(sessionName);
    const maxLen = frame.canFd || s.opts.canFd ? 64 : 8;
    if (frame.data.length > maxLen) {
      throw new Error(`Frame payload length ${frame.data.length} exceeds ${frame.canFd || s.opts.canFd ? 'CAN-FD (64)' : 'Classic CAN (8)'} byte limit.`);
    }
    const f: CanFrame = {
      arbId: frame.arbId >>> 0,
      data: new Uint8Array(frame.data),
      extended: Boolean(frame.extended ?? s.opts.extendedId),
      canFd: Boolean(frame.canFd ?? s.opts.canFd),
      brSwitch: Boolean(frame.brSwitch),
      timestampMs: Date.now(),
    };
    if (s.simulated) {
      // Loopback echo on virtual bus for offline testing
      s.rxQueue.push(f);
      if (s.rxQueue.length > MAX_RX_BUFFER) s.rxQueue.shift();
      return;
    }
    if (s.pcan) {
      const padded = Array(8).fill(0);
      for (let i = 0; i < Math.min(8, f.data.length); i++) padded[i] = f.data[i];
      const msg = { ID: f.arbId, MSGTYPE: f.extended ? 0x02 : 0x00, LEN: Math.min(8, f.data.length), DATA: padded };
      const st = s.pcan.write(s.pcan.channel, msg);
      if (st !== PCAN_ERROR_OK) throw new Error(`PCAN CAN_Write failed with status 0x${st.toString(16).toUpperCase()}.`);
    }
  }

  async receive(sessionName: string, filterId: number, filterMask: number, timeoutMs: number): Promise<CanFrame | null> {
    const s = this.require(sessionName);
    const maskedFilter = (filterId & filterMask) >>> 0;
    const match = (id: number) => filterMask === 0 || (((id & filterMask) >>> 0) === maskedFilter);
    const deadline = Date.now() + Math.max(0, timeoutMs);

    while (true) {
      if (s.simulated) {
        const idx = s.rxQueue.findIndex((f) => match(f.arbId));
        if (idx >= 0) return s.rxQueue.splice(idx, 1)[0];
      } else if (s.pcan) {
        const msg: { ID?: number; MSGTYPE?: number; LEN?: number; DATA?: number[] } = {};
        const ts: { millis?: number } = {};
        const st = s.pcan.read(s.pcan.channel, msg, ts);
        if (st === PCAN_ERROR_OK && typeof msg.ID === 'number') {
          const len = Math.min(8, msg.LEN ?? 0);
          const data = new Uint8Array((msg.DATA ?? []).slice(0, len));
          const frame: CanFrame = {
            arbId: msg.ID >>> 0,
            data,
            extended: Boolean((msg.MSGTYPE ?? 0) & 0x02),
            canFd: false,
            brSwitch: false,
            timestampMs: ts.millis ?? Date.now(),
          };
          if (match(frame.arbId)) return frame;
        } else if (st !== PCAN_ERROR_QRCVEMPTY) {
          throw new Error(`PCAN CAN_Read failed with status 0x${st.toString(16).toUpperCase()}.`);
        }
      }
      if (Date.now() >= deadline) return null;
      await new Promise((res) => setTimeout(res, Math.min(10, Math.max(1, deadline - Date.now()))));
    }
  }

  async udsRequest(
    sessionName: string,
    req: { txId: number; rxId: number; service: number; subOrDid: Uint8Array; payload: Uint8Array; timeoutMs: number },
  ): Promise<UdsResponse> {
    const s = this.require(sessionName);
    if (s.simulated) {
      return s.ecu.handleUds(req.service & 0xff, req.subOrDid, req.payload);
    }
    // Single-frame ISO-TP over real hardware (up to 7 bytes request payload)
    const total = 1 + req.subOrDid.length + req.payload.length;
    if (total > 7) throw new Error('Multi-frame ISO-TP segmentation over PCAN is not yet supported (payload > 7 bytes).');
    const frame = new Uint8Array(8);
    frame[0] = total & 0x0f;
    frame[1] = req.service & 0xff;
    frame.set(req.subOrDid, 2);
    frame.set(req.payload, 2 + req.subOrDid.length);
    this.transmit(sessionName, { arbId: req.txId, data: frame, extended: req.txId > 0x7ff });
    const rx = await this.receive(sessionName, req.rxId, 0x1fffffff, req.timeoutMs);
    if (!rx || rx.data.length < 2) {
      throw new Error(`UDS timeout waiting for response on ${formatCanId(req.rxId, req.rxId > 0x7ff)} (${req.timeoutMs} ms).`);
    }
    const len = Math.min(rx.data.length - 1, rx.data[0] & 0x0f);
    const udsBytes = rx.data.slice(1, 1 + len);
    if (udsBytes[0] === 0x7f && udsBytes.length >= 3) {
      const code = udsBytes[2];
      return {
        positive: false,
        serviceId: `0x${udsBytes[1].toString(16).toUpperCase().padStart(2, '0')}`,
        nrc: `0x${code.toString(16).toUpperCase().padStart(2, '0')}`,
        nrcName: UDS_NRC_NAMES[code] ?? 'unknownNRC',
        rawHex: formatHexBytes(udsBytes),
        decodedText: `Negative response: ${UDS_NRC_NAMES[code] ?? 'unknownNRC'}`,
        bytes: udsBytes,
      };
    }
    return {
      positive: true,
      serviceId: `0x${udsBytes[0].toString(16).toUpperCase().padStart(2, '0')}`,
      nrc: '',
      nrcName: '',
      rawHex: formatHexBytes(udsBytes),
      decodedText: `Positive response (${udsBytes.length} bytes)`,
      bytes: udsBytes,
    };
  }

  xcpCommand(
    sessionName: string,
    cmd: { operation: string; address: number; addressExt: number; length: number; dataType: string; writeValue: number; txId?: number; rxId?: number },
  ): XcpResult {
    const s = this.require(sessionName);
    if (!s.simulated) {
      throw new Error(`Hardware XCP ("${s.opts.iface}") is not yet implemented for raw CAN; use SIM::CAN0 or a .NET/DLL XCP library step.`);
    }
    const op = cmd.operation.trim().toLowerCase();
    const ecu = s.ecu;
    switch (op) {
      case 'connect': {
        ecu.xcpConnected = true;
        const bytes = new Uint8Array([0xff, 0x0d, 0x00, 0x08, 0x08, 0x00, 0x01, 0x04]);
        return { data: 1, rawHex: formatHexBytes(bytes), bytes };
      }
      case 'disconnect': {
        ecu.xcpConnected = false;
        const bytes = new Uint8Array([0xff]);
        return { data: 0, rawHex: formatHexBytes(bytes), bytes };
      }
      case 'getstatus': {
        const st = ecu.xcpConnected ? 0x01 : 0x00;
        const bytes = new Uint8Array([0xff, st, 0x00, 0x00, 0x00, 0x00]);
        return { data: st, rawHex: formatHexBytes(bytes), bytes };
      }
      case 'setmta': {
        ecu.mta = cmd.address >>> 0;
        ecu.mtaExt = cmd.addressExt & 0xff;
        const bytes = new Uint8Array([0xff]);
        return { data: ecu.mta, rawHex: formatHexBytes(bytes), bytes };
      }
      case 'synch': {
        const bytes = new Uint8Array([0xfe, 0x00]);
        return { data: 0, rawHex: formatHexBytes(bytes), bytes };
      }
      case 'shortupload':
      case 'upload': {
        if (!ecu.xcpConnected) throw new Error('XCP slave not connected. Execute XCP Connect first.');
        const addr = op === 'shortupload' ? cmd.address >>> 0 : ecu.mta;
        const len = Math.max(1, Math.min(64, Math.floor(cmd.length || 4)));
        const raw = ecu.readMem(addr, len);
        if (op === 'upload') ecu.mta = (ecu.mta + len) >>> 0;
        return { data: decodeXcpValue(raw, cmd.dataType), rawHex: formatHexBytes(raw), bytes: raw };
      }
      case 'download': {
        if (!ecu.xcpConnected) throw new Error('XCP slave not connected. Execute XCP Connect first.');
        const addr = cmd.address ? cmd.address >>> 0 : ecu.mta;
        const encoded = encodeXcpValue(cmd.writeValue, cmd.dataType);
        ecu.writeMem(addr, encoded);
        ecu.mta = (addr + encoded.length) >>> 0;
        const bytes = new Uint8Array([0xff, ...encoded]);
        return { data: decodeXcpValue(encoded, cmd.dataType), rawHex: formatHexBytes(encoded), bytes };
      }
      default:
        throw new Error(`Unsupported XCP operation "${cmd.operation}".`);
    }
  }

  close(sessionName: string): void {
    const key = sessionName.trim() || 'CAN0';
    const s = this.sessions.get(key);
    if (!s) return;
    if (s.pcan) {
      try { s.pcan.uninit(s.pcan.channel); } catch { /* ignore */ }
    }
    this.sessions.delete(key);
  }

  resetAll(): void {
    for (const key of [...this.sessions.keys()]) this.close(key);
  }
}

export const automotiveManager = new AutomotiveManager();
