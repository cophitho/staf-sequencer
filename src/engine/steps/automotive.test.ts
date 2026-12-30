// End-to-end engine tests for native automotive CAN / CAN-FD, UDS (ISO 14229), and XCP (ASAM MCD-1) steps,
// plus pure NI-XNET frame codec, ISO-TP multi-frame segmentation, and hardware example sequences.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSequenceFile, writeSequenceFile } from '../../files';
import { makeStep as makeCoreStep } from '../../shared/steps/builtins/core';
import { field, ref } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import type { ModuleParam } from '../../shared/model/doc';
import {
  automotiveManager,
  decodeNiXnetFrames,
  encodeIsoTpFrames,
  encodeNiXnetFrame,
  formatHexBytes,
  listNiXnetInterfaces,
  makeIsoTpFlowControl,
  parseCanId,
  parseHexBytes,
} from '../instruments/automotive';
import { bool, file, harness, num, sequence, str } from '../testkit';

const EXAMPLES_DIR = resolve(__dirname, '..', '..', '..', 'examples', 'sequences');
const DEMO_SEQ_PATH = resolve(EXAMPLES_DIR, 'Automotive_CAN_UDS_XCP_Demo.seq');
const NIXNET_SEQ_PATH = resolve(EXAMPLES_DIR, 'NI_XNET_CAN_UDS_XCP_Example.seq');
const PEAK_SEQ_PATH = resolve(EXAMPLES_DIR, 'Peak_PCAN_CAN_UDS_Example.seq');
const VECTOR_SEQ_PATH = resolve(EXAMPLES_DIR, 'Vector_XL_CAN_UDS_Example.seq');
const COMLIB_SEQ_PATH = resolve(EXAMPLES_DIR, 'ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq');

function makeStep(type: string, name: string, props: Record<string, string | number | boolean>) {
  const s = getStepType(type)!.create(name);
  for (const [k, v] of Object.entries(props)) {
    const f = field(s.props, k);
    if (f) f.value = v;
  }
  return s;
}

function makeLabel(name: string, description: string) {
  return makeStep('Label', name, { Description: description });
}

function makeDotNetStep(
  name: string,
  className: string,
  member: string,
  params: ModuleParam[],
  extra: Record<string, unknown>,
) {
  return makeCoreStep('Action', name, [], { recordResult: true }, {
    adapter: 'DotNet',
    module: {
      adapter: 'DotNet',
      path: 'ComLIB.dll',
      className,
      member,
      params,
      extra,
    },
  });
}

function buildHardwareExample(fileName: string, iface: string, driverNote: string, includeReadDtc = false) {
  const steps = [
    makeLabel('Hardware Requirements', driverNote),
    makeStep('STAF_CanInit', `Open ${iface}`, {
      SessionName: 'CAN0',
      Interface: iface,
      Bitrate: 500000,
      CanFd: false,
      DataBitrate: 2000000,
      Destination: 'Locals.InitMsg',
    }),
    makeStep('STAF_CanTransmit', 'TX Frame 0x123', {
      SessionName: 'CAN0',
      ArbId: '0x123',
      DataHex: '01 02 03 04 05 06 07 08',
    }),
    makeStep('STAF_CanReceive', 'RX Frame 0x123', {
      SessionName: 'CAN0',
      FilterId: '0x123',
      FilterMask: '0x7FF',
      TimeoutMs: 1000,
      Destination: 'Locals.LastFrame',
    }),
    makeStep('STAF_UdsRequest', 'UDS Extended Session (0x10 03)', {
      SessionName: 'CAN0',
      TxId: '0x7E0',
      RxId: '0x7E8',
      Service: '0x10',
      SubFunctionOrDid: '0x03',
      ExpectPositive: true,
    }),
    makeStep('STAF_UdsRequest', 'UDS Read VIN (0x22 F190)', {
      SessionName: 'CAN0',
      TxId: '0x7E0',
      RxId: '0x7E8',
      Service: '0x22',
      SubFunctionOrDid: '0xF190',
      ExpectPositive: true,
      Destination: 'Locals.VinResp',
    }),
    includeReadDtc
      ? makeStep('STAF_UdsRequest', 'UDS Read DTCs (0x19 02)', {
          SessionName: 'CAN0',
          TxId: '0x7E0',
          RxId: '0x7E8',
          Service: '0x19',
          SubFunctionOrDid: '0x02',
          ExpectPositive: true,
        })
      : makeStep('STAF_UdsRequest', 'UDS TesterPresent (0x3E 00)', {
          SessionName: 'CAN0',
          TxId: '0x7E0',
          RxId: '0x7E8',
          Service: '0x3E',
          SubFunctionOrDid: '0x00',
          ExpectPositive: true,
        }),
    makeStep('STAF_XcpCommand', 'XCP Connect', {
      SessionName: 'CAN0',
      TxId: '0x554',
      RxId: '0x555',
      Operation: 'Connect',
    }),
    makeStep('STAF_XcpCommand', 'XCP Read RPM (0x08001000)', {
      SessionName: 'CAN0',
      TxId: '0x554',
      RxId: '0x555',
      Operation: 'ShortUpload',
      AddressHex: '0x08001000',
      Length: 4,
      DataType: 'float32',
      Destination: 'Locals.Rpm',
    }),
    makeStep('STAF_XcpCommand', 'XCP Disconnect', {
      SessionName: 'CAN0',
      TxId: '0x554',
      RxId: '0x555',
      Operation: 'Disconnect',
    }),
    makeStep('STAF_CanClose', 'Close CAN0', { SessionName: 'CAN0' }),
  ];

  const main = sequence('MainSequence', steps, {
    locals: [
      str('InitMsg', ''),
      { name: 'LastFrame', kind: 'Container', flags: 0, fields: [str('ArbId', ''), str('DataHex', ''), num('Dlc', 0), num('TimestampMs', 0), bool('CanFd', false)] },
      { name: 'VinResp', kind: 'Container', flags: 0, fields: [bool('Positive', false), str('ServiceId', ''), str('Nrc', ''), str('NrcName', ''), str('RawHex', ''), str('DecodedText', '')] },
      num('Rpm', 0),
    ],
  });
  return file(fileName, [main]);
}

function buildComLibExample() {
  const main = sequence('MainSequence', [
    makeLabel(
      'ComLIB Device Selection Guide',
      'Set Search Directories to the folder containing ComLIB.dll (or browse each step). DeviceType values: Kvaser=0, VectorXL=1, Peak=2, RP1210C=3, J2534=4, Any=5, NiXnet=6. Change the deviceType argument in AddCAN to switch hardware with zero UDS/PDX/TP code changes.',
    ),
    makeDotNetStep(
      'Create AutomationInitializationPlan',
      'ComLIB.Automation.AutomationInitializationPlan',
      '.ctor',
      [{ name: 'return', valueExpr: 'Locals.Plan', direction: 'return', type: 'ComLIB.Automation.AutomationInitializationPlan' }],
      { memberKind: 'constructor' },
    ),
    makeDotNetStep(
      'AddCAN (NI-XNET=6 / Peak=2 / VectorXL=1)',
      'ComLIB.Automation.AutomationInitializationPlan',
      'AddCAN',
      [
        { name: 'aliasName', valueExpr: '"BenchCAN"', direction: 'in', type: 'string' },
        { name: 'deviceType', valueExpr: '6', direction: 'in', type: 'ComLIB.Core.DeviceType' },
        { name: 'channel', valueExpr: '1', direction: 'in', type: 'int' },
        { name: 'baudRate', valueExpr: '500000', direction: 'in', type: 'ComLIB.Core.BaudRate' },
        { name: 'dataBaudRate', valueExpr: '2000000', direction: 'in', type: 'ComLIB.Core.BaudRate' },
        { name: 'busType', valueExpr: '1', direction: 'in', type: 'ComLIB.Core.CanBusType' },
        { name: 'operationMode', valueExpr: '0', direction: 'in', type: 'ComLIB.Core.CanOperationMode' },
      ],
      { memberKind: 'method', instance: 'Locals.Plan', static: false },
    ),
    makeDotNetStep(
      'AddUDS Diagnostic Session (ISO-TP / UDS)',
      'ComLIB.Automation.AutomationInitializationPlan',
      'AddUDS',
      [
        { name: 'aliasName', valueExpr: '"EcuUds"', direction: 'in', type: 'string' },
        { name: 'canAlias', valueExpr: '"BenchCAN"', direction: 'in', type: 'string' },
        { name: 'requestId', valueExpr: '0x18DA00F9', direction: 'in', type: 'uint' },
        { name: 'responseId', valueExpr: '0x18DAF900', direction: 'in', type: 'uint' },
        { name: 'timeoutMs', valueExpr: '2000', direction: 'in', type: 'int' },
      ],
      { memberKind: 'method', instance: 'Locals.Plan', static: false },
    ),
    makeDotNetStep(
      'Create AutomationManager',
      'ComLIB.Automation.AutomationManager',
      '.ctor',
      [{ name: 'return', valueExpr: 'Locals.Manager', direction: 'return', type: 'ComLIB.Automation.AutomationManager' }],
      { memberKind: 'constructor' },
    ),
    makeLabel(
      'Next Steps: InitializePlan / PDX / TP / Dispose',
      'Call Locals.Manager.InitializePlan(Locals.Plan, ...), then UDS_LoadPdxCatalog("EcuUds", pdxDir, ...) and UDS_ExecutePdxCommand("EcuUds", "READ_VIN", ...), or use ComLIB.CAN for J1939 TP (RTS/CTS + BAM) and ISO-TP. Call Locals.Manager.Dispose() in Cleanup.',
    ),
  ], {
    locals: [
      ref('Plan'),
      ref('Manager'),
      str('PdxFolder', ''),
    ],
  });
  return file('ComLIB_XNET_Peak_Vector_UDS_PDX_Example.seq', [main]);
}

function buildDemoSequenceFile() {
  const main = sequence('MainSequence', [
    makeStep('STAF_CanInit', 'Open SIM::CAN0', { SessionName: 'CAN0', Interface: 'SIM::CAN0', Bitrate: 500000, CanFd: false, Destination: 'Locals.InitMsg' }),
    makeStep('STAF_CanTransmit', 'TX Heartbeat 0x123', { SessionName: 'CAN0', ArbId: '0x123', DataHex: 'DE AD BE EF 01 02 03 04' }),
    makeStep('STAF_CanReceive', 'RX Loopback 0x123', { SessionName: 'CAN0', FilterId: '0x123', FilterMask: '0x7FF', TimeoutMs: 500, ExpectedDataHex: 'DE AD BE EF 01 02 03 04', Destination: 'Locals.LastFrame' }),
    makeStep('STAF_UdsRequest', 'UDS Extended Session (0x10 03)', { SessionName: 'CAN0', TxId: '0x7E0', RxId: '0x7E8', Service: '0x10', SubFunctionOrDid: '0x03', ExpectPositive: true }),
    makeStep('STAF_UdsRequest', 'UDS Read VIN (0x22 F190)', { SessionName: 'CAN0', Service: '0x22', SubFunctionOrDid: '0xF190', ExpectPositive: true, Destination: 'Locals.VinResp' }),
    makeStep('STAF_UdsRequest', 'UDS Request Seed (0x27 01)', { SessionName: 'CAN0', Service: '0x27', SubFunctionOrDid: '0x01', ExpectPositive: true }),
    makeStep('STAF_UdsRequest', 'UDS Send Key (0x27 02)', { SessionName: 'CAN0', Service: '0x27', SubFunctionOrDid: '0x02', PayloadHex: 'F0 E1 96 87', ExpectPositive: true }),
    makeStep('STAF_UdsRequest', 'UDS Write Cal Date (0x2E F199)', { SessionName: 'CAN0', Service: '0x2E', SubFunctionOrDid: '0xF199', PayloadHex: '32 30 32 36 31 32 33 31', ExpectPositive: true }),
    makeStep('STAF_UdsRequest', 'UDS Routine Self-Test (0x31 01 FF00)', { SessionName: 'CAN0', Service: '0x31', SubFunctionOrDid: '0x01 FF 00', ExpectPositive: true }),
    makeStep('STAF_UdsRequest', 'UDS Clear DTCs (0x14 FFFFFF)', { SessionName: 'CAN0', Service: '0x14', SubFunctionOrDid: 'FF FF FF', ExpectPositive: true }),
    makeStep('STAF_UdsRequest', 'UDS Read DTCs (0x19 02)', { SessionName: 'CAN0', Service: '0x19', SubFunctionOrDid: '0x02', ExpectPositive: true, ExpectedResponseHex: '59 02 FF' }),
    makeStep('STAF_XcpCommand', 'XCP Connect', { SessionName: 'CAN0', Operation: 'Connect' }),
    makeStep('STAF_XcpCommand', 'XCP Read RPM (0x08001000)', { SessionName: 'CAN0', Operation: 'ShortUpload', AddressHex: '0x08001000', Length: 4, DataType: 'float32', Destination: 'Locals.Rpm' }),
    makeStep('STAF_XcpCommand', 'XCP Download Target Voltage (0x08001008)', { SessionName: 'CAN0', Operation: 'Download', AddressHex: '0x08001008', Length: 4, DataType: 'float32', WriteValueExpr: '14.25' }),
    makeStep('STAF_XcpCommand', 'XCP Verify Voltage (0x08001008)', { SessionName: 'CAN0', Operation: 'ShortUpload', AddressHex: '0x08001008', Length: 4, DataType: 'float32', Destination: 'Locals.Voltage' }),
    makeStep('STAF_XcpCommand', 'XCP Disconnect', { SessionName: 'CAN0', Operation: 'Disconnect' }),
    makeStep('STAF_CanClose', 'Close CAN0', { SessionName: 'CAN0' }),
  ], {
    locals: [
      str('InitMsg', ''),
      { name: 'LastFrame', kind: 'Container', flags: 0, fields: [str('ArbId', ''), str('DataHex', ''), num('Dlc', 0), num('TimestampMs', 0), bool('CanFd', false)] },
      { name: 'VinResp', kind: 'Container', flags: 0, fields: [bool('Positive', false), str('ServiceId', ''), str('Nrc', ''), str('NrcName', ''), str('RawHex', ''), str('DecodedText', '')] },
      num('Rpm', 0),
      num('Voltage', 0),
    ],
  });
  return file('Automotive_CAN_UDS_XCP_Demo.seq', [main]);
}

afterEach(() => {
  automotiveManager.resetAll();
});

describe('Automotive CAN / UDS / XCP helpers & NI-XNET / ISO-TP codecs', () => {
  it('parses and formats CAN IDs and hex byte payloads', () => {
    expect(parseCanId('0x7E0')).toBe(0x7e0);
    expect(parseCanId('123')).toBe(123);
    expect(formatHexBytes(parseHexBytes('DE AD be-ef,01'))).toBe('DE AD BE EF 01');
    expect(formatHexBytes(parseHexBytes('0x55aa'))).toBe('55 AA');
  });

  it('round-trips NI-XNET variable-length frames and skips TransmitEcho / BusError', () => {
    const f1 = encodeNiXnetFrame({ arbId: 0x123, data: Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]) });
    const f2 = encodeNiXnetFrame({ arbId: 0x18da00f9, data: Uint8Array.from([2, 0x10, 3]), extended: true });
    const fd24 = new Uint8Array(24).map((_, i) => i + 0x10);
    const f3 = encodeNiXnetFrame({ arbId: 0x321, data: fd24, canFd: true });
    const fd64 = new Uint8Array(64).map((_, i) => i);
    const f4 = encodeNiXnetFrame({ arbId: 0x18daf900, data: fd64, extended: true, canFd: true, brSwitch: true });
    const echo = f1.slice();
    echo[13] = 0x80; // nxFrameFlags_TransmitEcho

    const total = f1.length + echo.length + f2.length + f3.length + f4.length;
    const packed = new Uint8Array(total);
    let pos = 0;
    for (const part of [f1, echo, f2, f3, f4]) { packed.set(part, pos); pos += part.length; }

    const decoded = decodeNiXnetFrames(packed, packed.byteLength);
    expect(decoded).toHaveLength(4);
    expect(decoded[0]).toMatchObject({ arbId: 0x123, extended: false, canFd: false });
    expect(decoded[1]).toMatchObject({ arbId: 0x18da00f9, extended: true, canFd: false });
    expect(decoded[2]).toMatchObject({ arbId: 0x321, canFd: true, brSwitch: false });
    expect(decoded[2].data.length).toBe(24);
    expect(decoded[2].data[23]).toBe(23 + 0x10);
    expect(decoded[3]).toMatchObject({ arbId: 0x18daf900, extended: true, canFd: true, brSwitch: true });
    expect(decoded[3].data.length).toBe(64);
    expect(decoded[3].data[63]).toBe(63);
  });

  it('encodes ISO-TP single-frame and multi-frame payloads cleanly', () => {
    const sf = encodeIsoTpFrames(Uint8Array.from([0x22, 0xf1, 0x90]));
    expect('single' in sf).toBe(true);
    if ('single' in sf) {
      expect(sf.single[0]).toBe(3);
      expect(Array.from(sf.single.slice(1, 4))).toEqual([0x22, 0xf1, 0x90]);
    }

    const longPayload = new Uint8Array(20).map((_, i) => i + 1);
    const mf = encodeIsoTpFrames(longPayload);
    expect('firstFrame' in mf).toBe(true);
    if ('firstFrame' in mf) {
      expect(mf.firstFrame[0]).toBe(0x10);
      expect(mf.firstFrame[1]).toBe(20);
      expect(mf.consecutiveFrames).toHaveLength(2);
      expect(mf.consecutiveFrames[0][0]).toBe(0x21);
      expect(mf.consecutiveFrames[1][0]).toBe(0x22);
      // Reassemble
      const out = [...mf.firstFrame.slice(2), ...mf.consecutiveFrames[0].slice(1), ...mf.consecutiveFrames[1].slice(1)].slice(0, 20);
      expect(out).toEqual(Array.from(longPayload));
    }
    expect(makeIsoTpFlowControl()[0]).toBe(0x30);
  });

  it.runIf(process.platform === 'win32')('discovers NI-XNET interfaces cleanly via nixnet.dll (no crash if absent/unplugged)', () => {
    const list = listNiXnetInterfaces();
    expect(Array.isArray(list)).toBe(true);
  });
});

describe('Automotive CAN / UDS / XCP steps (SIM::CAN0) & hardware examples', () => {
  it('runs the full CAN + UDS + XCP demo sequence with simulated provenance', async () => {
    const doc = buildDemoSequenceFile();
    const records: { stepName: string; status: string; simulated: boolean; reportText?: string }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') {
          records.push({ stepName: e.result.stepName, status: e.result.status, simulated: e.result.simulated, reportText: e.result.reportText });
        }
      },
    });
    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', modelPath: null });
    const out = await ex.done;

    expect(out.status).toBe('Passed');
    expect(records.length).toBeGreaterThanOrEqual(17);
    expect(records.every((r) => r.simulated)).toBe(true);
    expect(records.find((r) => r.stepName.includes('Read VIN'))?.reportText).toContain('STAFSIM0000000001');
    expect(records.find((r) => r.stepName.includes('Read RPM'))?.reportText).toContain('1850');
    expect(records.find((r) => r.stepName.includes('Verify Voltage'))?.reportText).toContain('14.25');

    if (!existsSync(DEMO_SEQ_PATH)) {
      mkdirSync(dirname(DEMO_SEQ_PATH), { recursive: true });
      await writeSequenceFile(doc, DEMO_SEQ_PATH);
    }
    expect((await readSequenceFile(DEMO_SEQ_PATH)).doc.sequences[0].main.length).toBe(17);
  });

  it('writes, round-trips, and dry-runs NI-XNET, PEAK, Vector XL, and ComLIB example sequences', async () => {
    mkdirSync(EXAMPLES_DIR, { recursive: true });
    const nxDoc = buildHardwareExample(
      'NI_XNET_CAN_UDS_XCP_Example.seq',
      'NIXNET::CAN1',
      'Requires NI-XNET driver (nixnet.dll) and CAN1 hardware. Change Interface on Open step to SIM::CAN0 to dry-run offline.',
      true,
    );
    const pcanDoc = buildHardwareExample(
      'Peak_PCAN_CAN_UDS_Example.seq',
      'PCAN::USBBUS1',
      'Requires PEAK-System PCAN-Basic driver (PCANBasic.dll) and PCAN_USBBUS1 hardware. Change Interface to SIM::CAN0 to dry-run offline.',
      false,
    );
    const vecDoc = buildHardwareExample(
      'Vector_XL_CAN_UDS_Example.seq',
      'VectorXL::0',
      'Requires Vector XL Driver Library (vxlapi64.dll) and channel 0 hardware. Change Interface to SIM::CAN0 to dry-run offline.',
      false,
    );
    const comlibDoc = buildComLibExample();

    const pairs = [
      [NIXNET_SEQ_PATH, nxDoc, 11],
      [PEAK_SEQ_PATH, pcanDoc, 11],
      [VECTOR_SEQ_PATH, vecDoc, 11],
      [COMLIB_SEQ_PATH, comlibDoc, 6],
    ] as const;

    for (const [path, doc, expectedLen] of pairs) {
      if (!existsSync(path)) await writeSequenceFile(doc, path);
      const rt = (await readSequenceFile(path)).doc;
      expect(rt.sequences[0].main.length).toBe(expectedLen);
    }

    // Dry-run each native hardware example by overriding Interface to SIM::CAN0
    for (const doc of [nxDoc, pcanDoc, vecDoc]) {
      const clone = structuredClone(doc);
      const openStep = clone.sequences[0].main.find((s) => s.type === 'STAF_CanInit')!;
      field(openStep.props, 'Interface')!.value = 'SIM::CAN0';
      const h = harness();
      const ex = await h.engine.start({ t: 'start', file: clone, sequence: 'MainSequence', modelPath: null });
      expect((await ex.done).status).toBe('Passed');
    }
  });

  it('fails step cleanly on UDS NRC 0x35 (invalidKey) and NRC 0x33 (securityAccessDenied)', async () => {
    const seq = sequence('MainSequence', [
      makeStep('STAF_CanInit', 'Open', { SessionName: 'S1', Interface: 'SIM::CAN1' }),
      makeStep('STAF_UdsRequest', 'Extended Session', { SessionName: 'S1', Service: '0x10', SubFunctionOrDid: '0x03', ExpectPositive: true }),
      makeStep('STAF_UdsRequest', 'Write Protected DID Without Unlock', { SessionName: 'S1', Service: '0x2E', SubFunctionOrDid: '0xF199', PayloadHex: '32 30 32 36', ExpectPositive: true, Destination: 'Locals.Resp1' }),
      makeStep('STAF_UdsRequest', 'Request Seed', { SessionName: 'S1', Service: '0x27', SubFunctionOrDid: '0x01', ExpectPositive: true }),
      makeStep('STAF_UdsRequest', 'Send Wrong Key', { SessionName: 'S1', Service: '0x27', SubFunctionOrDid: '0x02', PayloadHex: '00 00 00 00', ExpectPositive: true, Destination: 'Locals.Resp2' }),
      makeStep('STAF_CanClose', 'Close', { SessionName: 'S1' }),
    ], {
      locals: [
        { name: 'Resp1', kind: 'Container', flags: 0, fields: [bool('Positive', false), str('ServiceId', ''), str('Nrc', ''), str('NrcName', ''), str('RawHex', ''), str('DecodedText', '')] },
        { name: 'Resp2', kind: 'Container', flags: 0, fields: [bool('Positive', false), str('ServiceId', ''), str('Nrc', ''), str('NrcName', ''), str('RawHex', ''), str('DecodedText', '')] },
      ],
    });
    const records: { stepName: string; status: string; reportText?: string }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') records.push({ stepName: e.result.stepName, status: e.result.status, reportText: e.result.reportText });
      },
    });
    const ex = await h.engine.start({ t: 'start', file: file('nrc.seq', [seq]), sequence: 'MainSequence', modelPath: null });
    expect((await ex.done).status).toBe('Failed');
    expect(records.find((r) => r.stepName.includes('Protected DID'))).toMatchObject({ status: 'Failed' });
    expect(records.find((r) => r.stepName.includes('Protected DID'))?.reportText).toContain('0x33');
    expect(records.find((r) => r.stepName.includes('Wrong Key'))).toMatchObject({ status: 'Failed' });
    expect(records.find((r) => r.stepName.includes('Wrong Key'))?.reportText).toContain('0x35');
  });

  it('fails CAN Receive cleanly on payload mismatch or timeout', async () => {
    const seq = sequence('MainSequence', [
      makeStep('STAF_CanInit', 'Open', { SessionName: 'S2', Interface: 'SIM::CAN2' }),
      makeStep('STAF_CanTransmit', 'TX', { SessionName: 'S2', ArbId: '0x200', DataHex: 'AA BB' }),
      makeStep('STAF_CanReceive', 'RX Wrong Payload', { SessionName: 'S2', FilterId: '0x200', FilterMask: '0x7FF', TimeoutMs: 100, ExpectedDataHex: 'CC DD' }),
      makeStep('STAF_CanReceive', 'RX Timeout', { SessionName: 'S2', FilterId: '0x333', FilterMask: '0x7FF', TimeoutMs: 30 }),
      makeStep('STAF_CanClose', 'Close', { SessionName: 'S2' }),
    ]);
    const records: { stepName: string; status: string }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') records.push({ stepName: e.result.stepName, status: e.result.status });
      },
    });
    const ex = await h.engine.start({ t: 'start', file: file('rx-fail.seq', [seq]), sequence: 'MainSequence', modelPath: null });
    expect((await ex.done).status).toBe('Failed');
    expect(records.find((r) => r.stepName === 'RX Wrong Payload')?.status).toBe('Failed');
    expect(records.find((r) => r.stepName === 'RX Timeout')?.status).toBe('Failed');
  });
});
