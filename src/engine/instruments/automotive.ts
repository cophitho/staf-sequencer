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

export function paddedNiXnetPayloadSize(payloadLen: number): number {
  return payloadLen <= 0 ? 8 : (payloadLen + 7) & ~7;
}

/** Pure NI-XNET variable-length raw frame encoder (`nxFrameVar_t`, verified against `nixnet.h`). */
export function encodeNiXnetFrame(frame: {
  arbId: number;
  data: Uint8Array;
  extended?: boolean;
  canFd?: boolean;
  brSwitch?: boolean;
}): Uint8Array {
  const isFd = Boolean(frame.canFd);
  const maxLen = isFd ? 64 : 8;
  const payloadLen = Math.min(frame.data.length, maxLen);
  const padded = paddedNiXnetPayloadSize(payloadLen);
  const out = new Uint8Array(16 + padded);
  const view = new DataView(out.buffer);
  const rawId = frame.extended ? ((frame.arbId & 0x1fffffff) | 0x20000000) >>> 0 : (frame.arbId & 0x7ff) >>> 0;
  view.setUint32(8, rawId, true);
  out[12] = isFd ? (frame.brSwitch ? 0x18 : 0x10) : 0x00;
  out[13] = 0; // Flags
  out[14] = 0; // Info
  out[15] = payloadLen;
  if (payloadLen > 0) out.set(frame.data.subarray(0, payloadLen), 16);
  return out;
}

/** Pure NI-XNET variable-length raw frame decoder (skips TransmitEcho `0x80` and BusError `0x02`). */
export function decodeNiXnetFrames(buf: Uint8Array, validBytes: number): CanFrame[] {
  const frames: CanFrame[] = [];
  const limit = Math.min(buf.byteLength, validBytes);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 0;
  while (offset + 16 <= limit) {
    const rawId = view.getUint32(offset + 8, true);
    const type = buf[offset + 12];
    const flags = buf[offset + 13];
    const payloadLen = buf[offset + 15];
    const padded = paddedNiXnetPayloadSize(payloadLen);
    const frameSize = 16 + padded;
    if (offset + frameSize > limit) break;

    const isEcho = (flags & 0x80) !== 0;
    const isBusError = type === 0x02;
    if (!isEcho && !isBusError) {
      const extended = (rawId & 0x20000000) !== 0;
      const arbId = (extended ? rawId & 0x1fffffff : rawId & 0x7ff) >>> 0;
      const copyLen = Math.min(payloadLen, 64);
      frames.push({
        arbId,
        data: buf.slice(offset + 16, offset + 16 + copyLen),
        extended,
        canFd: type === 0x10 || type === 0x18,
        brSwitch: type === 0x18,
        timestampMs: Date.now(),
      });
    }
    offset += frameSize;
  }
  return frames;
}

/** Pure ISO 15765-2 (ISO-TP) TX frame builder: single frame (<=7 B) or FF + CFs (>7 B). */
export function encodeIsoTpFrames(payload: Uint8Array): { single: Uint8Array } | { firstFrame: Uint8Array; consecutiveFrames: Uint8Array[] } {
  if (payload.length <= 7) {
    const sf = new Uint8Array(8);
    sf[0] = payload.length & 0x0f;
    sf.set(payload, 1);
    return { single: sf };
  }
  if (payload.length > 4095) throw new Error(`ISO-TP payload length ${payload.length} exceeds 12-bit maximum (4095 bytes).`);
  const ff = new Uint8Array(8);
  ff[0] = 0x10 | ((payload.length >> 8) & 0x0f);
  ff[1] = payload.length & 0xff;
  ff.set(payload.subarray(0, 6), 2);

  const consecutiveFrames: Uint8Array[] = [];
  let offset = 6;
  let seq = 1;
  while (offset < payload.length) {
    const cf = new Uint8Array(8);
    cf[0] = 0x20 | (seq & 0x0f);
    const chunk = payload.subarray(offset, Math.min(offset + 7, payload.length));
    cf.set(chunk, 1);
    consecutiveFrames.push(cf);
    offset += chunk.length;
    seq = (seq + 1) & 0x0f;
  }
  return { firstFrame: ff, consecutiveFrames };
}

/** Pure ISO-TP Flow Control frame (CTS, BS=0, STmin=0). */
export function makeIsoTpFlowControl(): Uint8Array {
  return new Uint8Array([0x30, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

function loadKoffiOrThrow(label: string): typeof import('koffi') {
  const req = createRequire(import.meta.url);
  try {
    return req('koffi') as typeof import('koffi');
  } catch (e) {
    throw new Error(`Native FFI (koffi) unavailable for ${label}: ${(e as Error).message}`);
  }
}

interface NiXnetHandle {
  iface: string;
  write(frame: CanFrame): void;
  readInto(queue: CanFrame[]): void;
  flush(): void;
  close(): void;
}

const NX_PROP_SYS_INTF_REFS_CAN = 0x06110004;
const NX_PROP_INTF_NAME = 0x03130002;
const NX_PROP_SESSION_INTF_BAUD_RATE_64 = 0x09100016;
const NX_PROP_SESSION_INTF_CAN_FD_BAUD_RATE_64 = 0x09100027;

/** Discovers installed NI-XNET CAN interface names (e.g. `["CAN1", "CAN2"]`); returns `[]` cleanly if unavailable. */
export function listNiXnetInterfaces(): string[] {
  if (process.platform !== 'win32') return [];
  let sysRef = 0;
  try {
    const koffi = loadKoffiOrThrow('NI-XNET');
    const lib = koffi.load('nixnet.dll');
    const fnSysOpen = lib.func('int32 __cdecl nxSystemOpen(_Out_ uint32 *SystemRef)');
    const fnSysClose = lib.func('int32 __cdecl nxSystemClose(uint32 SystemRef)');
    const fnGetPropSize = lib.func('int32 __cdecl nxGetPropertySize(uint32 SessionRef, uint32 PropertyID, _Out_ uint32 *PropertySize)');
    const fnGetProp = lib.func('int32 __cdecl nxGetProperty(uint32 SessionRef, uint32 PropertyID, uint32 PropertySize, uint8 *PropertyValue)');

    const sysOut: [number] = [0];
    if ((fnSysOpen(sysOut) as number) < 0 || !sysOut[0]) return [];
    sysRef = sysOut[0];

    const sizeOut: [number] = [0];
    if ((fnGetPropSize(sysRef, NX_PROP_SYS_INTF_REFS_CAN, sizeOut) as number) < 0 || sizeOut[0] < 4) return [];
    const refBuf = new Uint8Array(sizeOut[0]);
    if ((fnGetProp(sysRef, NX_PROP_SYS_INTF_REFS_CAN, sizeOut[0], refBuf) as number) < 0) return [];

    const names: string[] = [];
    const view = new DataView(refBuf.buffer);
    for (let i = 0; i + 4 <= sizeOut[0]; i += 4) {
      const intfRef = view.getUint32(i, true);
      if (!intfRef) continue;
      const nSizeOut: [number] = [0];
      if ((fnGetPropSize(intfRef, NX_PROP_INTF_NAME, nSizeOut) as number) < 0 || !nSizeOut[0]) continue;
      const nBuf = new Uint8Array(nSizeOut[0]);
      if ((fnGetProp(intfRef, NX_PROP_INTF_NAME, nSizeOut[0], nBuf) as number) < 0) continue;
      const nul = nBuf.indexOf(0);
      const name = Buffer.from(nul >= 0 ? nBuf.subarray(0, nul) : nBuf).toString('ascii').trim();
      if (name) names.push(name);
    }
    try { fnSysClose(sysRef); } catch { /* ignore */ }
    return names;
  } catch {
    return [];
  }
}

function tryOpenNiXnet(iface: string, opts: CanInitOptions): NiXnetHandle {
  if (process.platform !== 'win32') {
    throw new Error(`NI-XNET hardware interface "${iface}" requires Windows with nixnet.dll installed. Use SIM::CAN0 for offline simulation.`);
  }
  const intfName = iface.replace(/^NIXNET::/i, '').trim() || 'CAN1';
  const koffi = loadKoffiOrThrow(iface);
  let lib: ReturnType<typeof koffi.load>;
  try {
    lib = koffi.load('nixnet.dll');
  } catch {
    throw new Error(`nixnet.dll was not found for "${iface}". Install NI-XNET drivers, or switch Interface to SIM::CAN0.`);
  }

  const fnCreate = lib.func('int32 __cdecl nxCreateSession(const char *DatabaseName, const char *ClusterName, const char *List, const char *Interface, uint32 Mode, _Out_ uint32 *SessionRef)');
  const fnSetProp = lib.func('int32 __cdecl nxSetProperty(uint32 SessionRef, uint32 PropertyID, uint32 PropertySize, const uint8 *PropertyValue)');
  const fnStart = lib.func('int32 __cdecl nxStart(uint32 SessionRef, uint32 Scope)');
  const fnStop = lib.func('int32 __cdecl nxStop(uint32 SessionRef, uint32 Scope)');
  const fnFlush = lib.func('int32 __cdecl nxFlush(uint32 SessionRef)');
  const fnClear = lib.func('int32 __cdecl nxClear(uint32 SessionRef)');
  const fnRead = lib.func('int32 __cdecl nxReadFrame(uint32 SessionRef, uint8 *Buffer, uint32 SizeOfBuffer, double Timeout, _Out_ uint32 *NumberOfBytesReturned)');
  const fnWrite = lib.func('int32 __cdecl nxWriteFrame(uint32 SessionRef, const uint8 *Buffer, uint32 NumberOfBytesForFrames, double Timeout)');

  const bitrate = opts.bitrate || 500000;
  const dataBitrate = opts.dataBitrate || 2000000;
  const dbAlias = opts.canFd ? (dataBitrate > bitrate ? ':can_fd_brs:' : ':can_fd:') : ':memory:';

  const u64Bytes = (v: number): Uint8Array => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(Math.max(0, Math.round(v))), true);
    return b;
  };

  let rxRef = 0;
  let txRef = 0;
  const cleanup = () => {
    if (rxRef) { try { fnStop(rxRef, 0); } catch { /* ignore */ } try { fnClear(rxRef); } catch { /* ignore */ } rxRef = 0; }
    if (txRef) { try { fnStop(txRef, 0); } catch { /* ignore */ } try { fnClear(txRef); } catch { /* ignore */ } txRef = 0; }
  };

  try {
    const rxOut: [number] = [0];
    const stRx = fnCreate(dbAlias, '', '', intfName, 6, rxOut) as number;
    if (stRx < 0 || !rxOut[0]) throw new Error(`nxCreateSession(FrameInStream, "${intfName}", "${dbAlias}") failed with status 0x${(stRx >>> 0).toString(16).toUpperCase()}.`);
    rxRef = rxOut[0];

    const txOut: [number] = [0];
    const stTx = fnCreate(dbAlias, '', '', intfName, 9, txOut) as number;
    if (stTx < 0 || !txOut[0]) throw new Error(`nxCreateSession(FrameOutStream, "${intfName}", "${dbAlias}") failed with status 0x${(stTx >>> 0).toString(16).toUpperCase()}.`);
    txRef = txOut[0];

    const bBytes = u64Bytes(bitrate);
    let st = fnSetProp(rxRef, NX_PROP_SESSION_INTF_BAUD_RATE_64, 8, bBytes) as number;
    if (st < 0) throw new Error(`NI-XNET set IntfBaudRate64 (RX) failed: 0x${(st >>> 0).toString(16).toUpperCase()}.`);
    st = fnSetProp(txRef, NX_PROP_SESSION_INTF_BAUD_RATE_64, 8, bBytes) as number;
    if (st < 0) throw new Error(`NI-XNET set IntfBaudRate64 (TX) failed: 0x${(st >>> 0).toString(16).toUpperCase()}.`);

    if (opts.canFd) {
      const fdBytes = u64Bytes(dataBitrate);
      st = fnSetProp(rxRef, NX_PROP_SESSION_INTF_CAN_FD_BAUD_RATE_64, 8, fdBytes) as number;
      if (st < 0) throw new Error(`NI-XNET set IntfCanFdBaudRate64 (RX) failed: 0x${(st >>> 0).toString(16).toUpperCase()}.`);
      st = fnSetProp(txRef, NX_PROP_SESSION_INTF_CAN_FD_BAUD_RATE_64, 8, fdBytes) as number;
      if (st < 0) throw new Error(`NI-XNET set IntfCanFdBaudRate64 (TX) failed: 0x${(st >>> 0).toString(16).toUpperCase()}.`);
    }

    st = fnStart(rxRef, 0) as number;
    if (st < 0) throw new Error(`nxStart(RX) failed: 0x${(st >>> 0).toString(16).toUpperCase()}.`);
    st = fnStart(txRef, 0) as number;
    if (st < 0) throw new Error(`nxStart(TX) failed: 0x${(st >>> 0).toString(16).toUpperCase()}.`);
  } catch (e) {
    cleanup();
    throw e;
  }

  const rxBuf = new Uint8Array(16 * 1024);
  return {
    iface: intfName,
    write: (frame) => {
      const raw = encodeNiXnetFrame(frame);
      const st = fnWrite(txRef, raw, raw.byteLength, 0.5) as number;
      if (st < 0) throw new Error(`nxWriteFrame failed with status 0x${(st >>> 0).toString(16).toUpperCase()}.`);
    },
    readInto: (queue) => {
      // CRITICAL: always pass timeout = 0.0 so NI-XNET returns immediately with available frames instead of waiting to fill 16 KB.
      const ret: [number] = [0];
      const st = fnRead(rxRef, rxBuf, rxBuf.byteLength, 0.0, ret) as number;
      if (st < 0) throw new Error(`nxReadFrame failed with status 0x${(st >>> 0).toString(16).toUpperCase()}.`);
      if (ret[0] > 0) {
        const frames = decodeNiXnetFrames(rxBuf, ret[0]);
        for (const f of frames) {
          queue.push(f);
          if (queue.length > MAX_RX_BUFFER) queue.shift();
        }
      }
    },
    flush: () => {
      try { fnFlush(rxRef); } catch { /* ignore */ }
    },
    close: cleanup,
  };
}

interface VectorXlHandle {
  channel: number;
  write(frame: CanFrame): void;
  readInto(queue: CanFrame[]): void;
  close(): void;
}

function tryOpenVectorXl(iface: string, opts: CanInitOptions): VectorXlHandle {
  if (process.platform !== 'win32') {
    throw new Error(`Vector XL hardware interface "${iface}" requires Windows with vxlapi64.dll installed. Use SIM::CAN0 for offline simulation.`);
  }
  const m = /(\d+)$/.exec(iface.replace(/^VectorXL::/i, '').trim());
  const channel = m ? Math.max(0, Number(m[1])) : 0;
  const accessMask = BigInt(1) << BigInt(channel);
  const koffi = loadKoffiOrThrow(iface);
  const dllCandidates = process.arch === 'ia32' ? ['vxlapi.dll'] : ['vxlapi64.dll', 'vxlapi.dll'];
  let lib: ReturnType<typeof koffi.load> | null = null;
  for (const name of dllCandidates) {
    try { lib = koffi.load(name); break; } catch { /* try next */ }
  }
  if (!lib) {
    throw new Error(
      `Vector XL Driver Library (vxlapi64.dll) was not found for "${iface}". Install Vector XL Driver Library, or switch Interface to SIM::CAN0 / ComLIB.dll.`,
    );
  }

  const fnOpenDriver = lib.func('int32 __cdecl xlOpenDriver()');
  const fnCloseDriver = lib.func('int32 __cdecl xlCloseDriver()');
  const fnOpenPort = lib.func('int32 __cdecl xlOpenPort(_Out_ int32 *portHandle, const char *userName, uint64 accessMask, uint64 *permissionMask, uint32 rxQueueSize, uint32 xlInterfaceVersion, uint32 busType)');
  const fnClosePort = lib.func('int32 __cdecl xlClosePort(int32 portHandle)');
  const fnSetBitrate = lib.func('int32 __cdecl xlCanSetChannelBitrate(int32 portHandle, uint64 accessMask, uint32 bitrate)');
  const fnActivate = lib.func('int32 __cdecl xlActivateChannel(int32 portHandle, uint64 accessMask, uint32 busType, uint32 flags)');
  const fnDeactivate = lib.func('int32 __cdecl xlDeactivateChannel(int32 portHandle, uint64 accessMask)');
  const fnTransmit = lib.func('int32 __cdecl xlCanTransmit(int32 portHandle, uint64 accessMask, uint32 *messageCount, const uint8 *pMessages)');
  const fnReceive = lib.func('int32 __cdecl xlReceive(int32 portHandle, uint32 *pEventCount, uint8 *pEvents)');

  const XL_BUS_TYPE_CAN = 1;
  const XL_INTERFACE_VERSION = 3;
  const XL_RECEIVE_MSG = 1;
  const XL_TRANSMIT_MSG = 10;
  const XL_CAN_EXT_MSG_ID = 0x80000000;
  const XL_ERR_QUEUE_IS_EMPTY = 10;

  let st = fnOpenDriver() as number;
  if (st !== 0) throw new Error(`xlOpenDriver failed with status ${st}.`);

  const portOut: [number] = [0];
  const permOut: [bigint] = [accessMask];
  st = fnOpenPort(portOut, 'STAFSequencer', accessMask, permOut, 1024, XL_INTERFACE_VERSION, XL_BUS_TYPE_CAN) as number;
  if (st !== 0) {
    try { fnCloseDriver(); } catch { /* ignore */ }
    throw new Error(`xlOpenPort(${iface}) failed with status ${st}.`);
  }
  const portHandle = portOut[0];
  const cleanup = () => {
    try { fnDeactivate(portHandle, accessMask); } catch { /* ignore */ }
    try { fnClosePort(portHandle); } catch { /* ignore */ }
    try { fnCloseDriver(); } catch { /* ignore */ }
  };

  try {
    if ((permOut[0] & accessMask) !== BigInt(0)) {
      st = fnSetBitrate(portHandle, accessMask, opts.bitrate || 500000) as number;
      if (st !== 0) throw new Error(`xlCanSetChannelBitrate(${opts.bitrate}) failed with status ${st}.`);
    }
    st = fnActivate(portHandle, accessMask, XL_BUS_TYPE_CAN, 0) as number;
    if (st !== 0) throw new Error(`xlActivateChannel(${iface}) failed with status ${st}.`);
  } catch (e) {
    cleanup();
    throw e;
  }

  return {
    channel,
    write: (frame) => {
      // s_xl_event: tag(1), chanIndex(1), transId(2), portHandle(2), flags(1), reserved(1), timeStamp(8), tagData(32)
      const ev = new Uint8Array(48);
      const view = new DataView(ev.buffer);
      ev[0] = XL_TRANSMIT_MSG;
      const rawId = frame.extended ? ((frame.arbId & 0x1fffffff) | XL_CAN_EXT_MSG_ID) >>> 0 : (frame.arbId & 0x7ff) >>> 0;
      const dlc = Math.min(8, frame.data.length);
      view.setUint32(16, rawId, true);
      view.setUint16(20, 0, true); // flags
      view.setUint16(22, dlc, true);
      ev.set(frame.data.subarray(0, dlc), 24);
      const count: [number] = [1];
      const wst = fnTransmit(portHandle, accessMask, count, ev) as number;
      if (wst !== 0) throw new Error(`xlCanTransmit failed with status ${wst}.`);
    },
    readInto: (queue) => {
      const ev = new Uint8Array(48);
      const count: [number] = [1];
      for (let i = 0; i < 16; i++) {
        count[0] = 1;
        const rst = fnReceive(portHandle, count, ev) as number;
        if (rst === XL_ERR_QUEUE_IS_EMPTY || count[0] === 0) break;
        if (rst !== 0) throw new Error(`xlReceive failed with status ${rst}.`);
        if (ev[0] !== XL_RECEIVE_MSG) continue;
        const view = new DataView(ev.buffer);
        const rawId = view.getUint32(16, true);
        const dlc = Math.min(8, view.getUint16(22, true));
        const extended = (rawId & XL_CAN_EXT_MSG_ID) !== 0;
        queue.push({
          arbId: (extended ? rawId & 0x1fffffff : rawId & 0x7ff) >>> 0,
          data: ev.slice(24, 24 + dlc),
          extended,
          canFd: false,
          brSwitch: false,
          timestampMs: Date.now(),
        });
        if (queue.length > MAX_RX_BUFFER) queue.shift();
      }
    },
    close: cleanup,
  };
}

interface CanSession {
  opts: CanInitOptions;
  simulated: boolean;
  rxQueue: CanFrame[];
  ecu: SimEcuState;
  pcan?: PcanApi;
  nixnet?: NiXnetHandle;
  vector?: VectorXlHandle;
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
    if (/^NIXNET::/i.test(iface)) {
      const nixnet = tryOpenNiXnet(iface, opts);
      this.sessions.set(key, { opts: { ...opts, sessionName: key, iface }, simulated: false, rxQueue: [], ecu: new SimEcuState(), nixnet });
      const mode = opts.canFd ? `CAN-FD (${opts.bitrate}/${opts.dataBitrate ?? 2000000})` : `CAN (${opts.bitrate})`;
      return { simulated: false, message: `Opened NI-XNET ${mode} session "${key}" on ${nixnet.iface}` };
    }
    if (/^PCAN::/i.test(iface)) {
      const pcan = tryOpenPcan(iface, opts.bitrate || 500000);
      this.sessions.set(key, { opts: { ...opts, sessionName: key, iface }, simulated: false, rxQueue: [], ecu: new SimEcuState(), pcan });
      return { simulated: false, message: `Opened PCAN-Basic session "${key}" on ${iface} @ ${opts.bitrate} bps` };
    }
    if (/^VectorXL::/i.test(iface)) {
      const vector = tryOpenVectorXl(iface, opts);
      this.sessions.set(key, { opts: { ...opts, sessionName: key, iface }, simulated: false, rxQueue: [], ecu: new SimEcuState(), vector });
      return { simulated: false, message: `Opened Vector XL session "${key}" on ${iface} @ ${opts.bitrate} bps` };
    }
    if (/^J2534::/i.test(iface)) {
      throw new Error(
        `Direct J2534 transport ("${iface}") requires a vendor PassThru DLL (.NET/C++ bridge). Use SIM::CAN0, NIXNET::CAN1, PCAN::USBBUS1, VectorXL::0, or call ComLIB.dll via a .NET step.`,
      );
    }
    throw new Error(`Unsupported CAN interface "${iface}". Supported prefixes: SIM::CAN0, NIXNET::CAN1, PCAN::USBBUS1, VectorXL::0, J2534::Default.`);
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
      s.rxQueue.push(f);
      if (s.rxQueue.length > MAX_RX_BUFFER) s.rxQueue.shift();
      return;
    }
    if (s.nixnet) {
      s.nixnet.write(f);
      return;
    }
    if (s.vector) {
      s.vector.write(f);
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
      if (s.nixnet) s.nixnet.readInto(s.rxQueue);
      else if (s.vector) s.vector.readInto(s.rxQueue);
      else if (s.pcan) {
        const msg: { ID?: number; MSGTYPE?: number; LEN?: number; DATA?: number[] } = {};
        const ts: { millis?: number } = {};
        const st = s.pcan.read(s.pcan.channel, msg, ts);
        if (st === PCAN_ERROR_OK && typeof msg.ID === 'number') {
          const len = Math.min(8, msg.LEN ?? 0);
          s.rxQueue.push({
            arbId: msg.ID >>> 0,
            data: new Uint8Array((msg.DATA ?? []).slice(0, len)),
            extended: Boolean((msg.MSGTYPE ?? 0) & 0x02),
            canFd: false,
            brSwitch: false,
            timestampMs: ts.millis ?? Date.now(),
          });
          if (s.rxQueue.length > MAX_RX_BUFFER) s.rxQueue.shift();
        } else if (st !== PCAN_ERROR_QRCVEMPTY) {
          throw new Error(`PCAN CAN_Read failed with status 0x${st.toString(16).toUpperCase()}.`);
        }
      }

      const idx = s.rxQueue.findIndex((f) => match(f.arbId));
      if (idx >= 0) return s.rxQueue.splice(idx, 1)[0];

      if (Date.now() >= deadline) return null;
      await new Promise((res) => setTimeout(res, Math.min(5, Math.max(1, deadline - Date.now()))));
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

    // Full ISO 15765-2 (ISO-TP) single- and multi-frame TX/RX over NI-XNET, PEAK, or Vector XL.
    const txPayload = new Uint8Array(1 + req.subOrDid.length + req.payload.length);
    txPayload[0] = req.service & 0xff;
    txPayload.set(req.subOrDid, 1);
    txPayload.set(req.payload, 1 + req.subOrDid.length);
    const txExt = req.txId > 0x7ff;

    const encoded = encodeIsoTpFrames(txPayload);
    if ('single' in encoded) {
      this.transmit(sessionName, { arbId: req.txId, data: encoded.single, extended: txExt });
    } else {
      this.transmit(sessionName, { arbId: req.txId, data: encoded.firstFrame, extended: txExt });
      const fc = await this.receive(sessionName, req.rxId, 0x1fffffff, req.timeoutMs);
      if (!fc || fc.data.length < 3 || (fc.data[0] & 0xf0) !== 0x30) {
        throw new Error(`ISO-TP Flow Control timeout waiting on ${formatCanId(req.rxId, req.rxId > 0x7ff)}.`);
      }
      const stMin = fc.data[2];
      for (const cf of encoded.consecutiveFrames) {
        if (stMin > 0 && stMin <= 0x7f) await new Promise((res) => setTimeout(res, stMin));
        this.transmit(sessionName, { arbId: req.txId, data: cf, extended: txExt });
      }
    }

    const deadline = Date.now() + Math.max(100, req.timeoutMs);
    let udsBytes: Uint8Array | null = null;
    while (Date.now() < deadline) {
      const rx = await this.receive(sessionName, req.rxId, 0x1fffffff, Math.max(1, deadline - Date.now()));
      if (!rx || rx.data.length < 1) break;
      const pci = rx.data[0] & 0xf0;
      if (pci === 0x00) {
        const len = Math.min(rx.data.length - 1, rx.data[0] & 0x0f);
        udsBytes = rx.data.slice(1, 1 + len);
      } else if (pci === 0x10 && rx.data.length >= 2) {
        const totalLen = ((rx.data[0] & 0x0f) << 8) | rx.data[1];
        const assembled: number[] = Array.from(rx.data.subarray(2, Math.min(8, rx.data.length)));
        this.transmit(sessionName, { arbId: req.txId, data: makeIsoTpFlowControl(), extended: txExt });
        let nextSeq = 1;
        while (assembled.length < totalLen && Date.now() < deadline) {
          const cf = await this.receive(sessionName, req.rxId, 0x1fffffff, Math.max(1, deadline - Date.now()));
          if (!cf || cf.data.length < 2) throw new Error('ISO-TP consecutive frame timeout.');
          if ((cf.data[0] & 0xf0) === 0x20 && (cf.data[0] & 0x0f) === nextSeq) {
            const need = Math.min(7, totalLen - assembled.length, cf.data.length - 1);
            for (let i = 1; i <= need; i++) assembled.push(cf.data[i]);
            nextSeq = (nextSeq + 1) & 0x0f;
          }
        }
        udsBytes = Uint8Array.from(assembled.slice(0, totalLen));
      } else {
        continue;
      }

      // Handle NRC 0x78 (responsePending) automatically
      if (udsBytes && udsBytes[0] === 0x7f && udsBytes.length >= 3 && udsBytes[2] === 0x78) {
        udsBytes = null;
        continue;
      }
      break;
    }

    if (!udsBytes || udsBytes.length < 1) {
      throw new Error(`UDS timeout waiting for response on ${formatCanId(req.rxId, req.rxId > 0x7ff)} (${req.timeoutMs} ms).`);
    }
    if (udsBytes[0] === 0x7f && udsBytes.length >= 3) {
      const code = udsBytes[2];
      return {
        positive: false,
        serviceId: `0x${udsBytes[1].toString(16).toUpperCase().padStart(2, '0')}`,
        nrc: `0x${code.toString(16).toUpperCase().padStart(2, '0')}`,
        nrcName: UDS_NRC_NAMES[code] ?? 'unknownNRC',
        rawHex: formatHexBytes(udsBytes),
        decodedText: `Negative response: ${UDS_NRC_NAMES[code] ?? 'unknownNRC'} (${`0x${code.toString(16).toUpperCase().padStart(2, '0')}`})`,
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

  async xcpCommand(
    sessionName: string,
    cmd: { operation: string; address: number; addressExt: number; length: number; dataType: string; writeValue: number; txId?: number; rxId?: number; timeoutMs?: number },
  ): Promise<XcpResult> {
    const s = this.require(sessionName);
    const op = cmd.operation.trim().toLowerCase();

    if (!s.simulated) {
      // ASAM MCD-1 XCP-over-CAN CTO frames over real hardware (NI-XNET / PEAK / Vector XL)
      const txId = cmd.txId ?? 0x554;
      const rxId = cmd.rxId ?? 0x555;
      const timeoutMs = cmd.timeoutMs ?? 2000;
      const cto = new Uint8Array(8);
      const view = new DataView(cto.buffer);
      let txLen = 1;
      switch (op) {
        case 'connect': cto[0] = 0xff; cto[1] = 0x00; txLen = 2; break;
        case 'disconnect': cto[0] = 0xfe; txLen = 1; break;
        case 'getstatus': cto[0] = 0xfd; txLen = 1; break;
        case 'synch': cto[0] = 0xfc; txLen = 1; break;
        case 'setmta':
          cto[0] = 0xf6; cto[3] = cmd.addressExt & 0xff;
          view.setUint32(4, cmd.address >>> 0, true);
          txLen = 8;
          break;
        case 'shortupload':
          cto[0] = 0xf4; cto[1] = Math.max(1, Math.min(4, Math.floor(cmd.length || 4))); cto[3] = cmd.addressExt & 0xff;
          view.setUint32(4, cmd.address >>> 0, true);
          txLen = 8;
          break;
        case 'download': {
          const encoded = encodeXcpValue(cmd.writeValue, cmd.dataType);
          const n = Math.min(6, encoded.length);
          cto[0] = 0xf0; cto[1] = n;
          cto.set(encoded.subarray(0, n), 2);
          txLen = 2 + n;
          break;
        }
        default:
          throw new Error(`Unsupported hardware XCP operation "${cmd.operation}".`);
      }
      this.transmit(sessionName, { arbId: txId, data: cto.subarray(0, txLen), extended: txId > 0x7ff });
      const rx = await this.receive(sessionName, rxId, 0x1fffffff, timeoutMs);
      if (!rx || rx.data.length < 1) {
        throw new Error(`XCP timeout waiting for DTO response on ${formatCanId(rxId, rxId > 0x7ff)} (${timeoutMs} ms).`);
      }
      if (rx.data[0] === 0xfe) {
        throw new Error(`XCP negative response (ERR 0x${(rx.data[1] ?? 0).toString(16).toUpperCase().padStart(2, '0')}): ${formatHexBytes(rx.data)}`);
      }
      const payload = op === 'shortupload' ? rx.data.slice(1, 1 + Math.max(1, Math.min(7, cmd.length || 4))) : rx.data;
      return { data: op === 'shortupload' ? decodeXcpValue(payload, cmd.dataType) : payload[1] ?? 0, rawHex: formatHexBytes(rx.data), bytes: rx.data };
    }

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
    if (s.nixnet) {
      try { s.nixnet.close(); } catch { /* ignore */ }
    }
    if (s.vector) {
      try { s.vector.close(); } catch { /* ignore */ }
    }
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
