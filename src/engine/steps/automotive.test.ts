// End-to-end engine tests for native automotive CAN / CAN-FD, UDS (ISO 14229), and XCP (ASAM MCD-1) steps.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSequenceFile, writeSequenceFile } from '../../files';
import { field } from '../../shared/model/property';
import { getStepType } from '../../shared/steps/catalog';
import '../../shared/steps/builtins/index';
import { automotiveManager, parseHexBytes, formatHexBytes, parseCanId } from '../instruments/automotive';
import { bool, file, harness, num, sequence, str } from '../testkit';

const DEMO_SEQ_PATH = resolve(__dirname, '..', '..', '..', 'examples', 'sequences', 'Automotive_CAN_UDS_XCP_Demo.seq');

function makeStep(type: string, name: string, props: Record<string, string | number | boolean>) {
  const s = getStepType(type)!.create(name);
  for (const [k, v] of Object.entries(props)) {
    const f = field(s.props, k);
    if (f) f.value = v;
  }
  return s;
}

function buildDemoSequenceFile() {
  const main = sequence('MainSequence', [
    makeStep('STAF_CanInit', 'Open SIM::CAN0', {
      SessionName: 'CAN0',
      Interface: 'SIM::CAN0',
      Bitrate: 500000,
      CanFd: false,
      Destination: 'Locals.InitMsg',
    }),
    makeStep('STAF_CanTransmit', 'TX Heartbeat 0x123', {
      SessionName: 'CAN0',
      ArbId: '0x123',
      DataHex: 'DE AD BE EF 01 02 03 04',
    }),
    makeStep('STAF_CanReceive', 'RX Loopback 0x123', {
      SessionName: 'CAN0',
      FilterId: '0x123',
      FilterMask: '0x7FF',
      TimeoutMs: 500,
      ExpectedDataHex: 'DE AD BE EF 01 02 03 04',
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
      Service: '0x22',
      SubFunctionOrDid: '0xF190',
      ExpectPositive: true,
      Destination: 'Locals.VinResp',
    }),
    makeStep('STAF_UdsRequest', 'UDS Request Seed (0x27 01)', {
      SessionName: 'CAN0',
      Service: '0x27',
      SubFunctionOrDid: '0x01',
      ExpectPositive: true,
    }),
    makeStep('STAF_UdsRequest', 'UDS Send Key (0x27 02)', {
      SessionName: 'CAN0',
      Service: '0x27',
      SubFunctionOrDid: '0x02',
      PayloadHex: 'F0 E1 96 87',
      ExpectPositive: true,
    }),
    makeStep('STAF_UdsRequest', 'UDS Write Cal Date (0x2E F199)', {
      SessionName: 'CAN0',
      Service: '0x2E',
      SubFunctionOrDid: '0xF199',
      PayloadHex: '32 30 32 36 31 32 33 31',
      ExpectPositive: true,
    }),
    makeStep('STAF_UdsRequest', 'UDS Routine Self-Test (0x31 01 FF00)', {
      SessionName: 'CAN0',
      Service: '0x31',
      SubFunctionOrDid: '0x01 FF 00',
      ExpectPositive: true,
    }),
    makeStep('STAF_UdsRequest', 'UDS Clear DTCs (0x14 FFFFFF)', {
      SessionName: 'CAN0',
      Service: '0x14',
      SubFunctionOrDid: 'FF FF FF',
      ExpectPositive: true,
    }),
    makeStep('STAF_UdsRequest', 'UDS Read DTCs (0x19 02)', {
      SessionName: 'CAN0',
      Service: '0x19',
      SubFunctionOrDid: '0x02',
      ExpectPositive: true,
      ExpectedResponseHex: '59 02 FF',
    }),
    makeStep('STAF_XcpCommand', 'XCP Connect', {
      SessionName: 'CAN0',
      Operation: 'Connect',
    }),
    makeStep('STAF_XcpCommand', 'XCP Read RPM (0x08001000)', {
      SessionName: 'CAN0',
      Operation: 'ShortUpload',
      AddressHex: '0x08001000',
      Length: 4,
      DataType: 'float32',
      Destination: 'Locals.Rpm',
    }),
    makeStep('STAF_XcpCommand', 'XCP Download Target Voltage (0x08001008)', {
      SessionName: 'CAN0',
      Operation: 'Download',
      AddressHex: '0x08001008',
      Length: 4,
      DataType: 'float32',
      WriteValueExpr: '14.25',
    }),
    makeStep('STAF_XcpCommand', 'XCP Verify Voltage (0x08001008)', {
      SessionName: 'CAN0',
      Operation: 'ShortUpload',
      AddressHex: '0x08001008',
      Length: 4,
      DataType: 'float32',
      Destination: 'Locals.Voltage',
    }),
    makeStep('STAF_XcpCommand', 'XCP Disconnect', {
      SessionName: 'CAN0',
      Operation: 'Disconnect',
    }),
    makeStep('STAF_CanClose', 'Close CAN0', {
      SessionName: 'CAN0',
    }),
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

describe('Automotive CAN / UDS / XCP helpers', () => {
  it('parses and formats CAN IDs and hex byte payloads', () => {
    expect(parseCanId('0x7E0')).toBe(0x7e0);
    expect(parseCanId('123')).toBe(123);
    expect(formatHexBytes(parseHexBytes('DE AD be-ef,01'))).toBe('DE AD BE EF 01');
    expect(formatHexBytes(parseHexBytes('0x55aa'))).toBe('55 AA');
  });
});

describe('Automotive CAN / UDS / XCP steps (SIM::CAN0)', () => {
  it('runs the full CAN + UDS + XCP demo sequence with simulated provenance', async () => {
    const doc = buildDemoSequenceFile();
    const records: { stepName: string; status: string; simulated: boolean; reportText?: string }[] = [];
    const h = harness({
      emit: (e) => {
        if (e.t === 'stepFinished') {
          records.push({
            stepName: e.result.stepName,
            status: e.result.status,
            simulated: e.result.simulated,
            reportText: e.result.reportText,
          });
        }
      },
    });
    const ex = await h.engine.start({ t: 'start', file: doc, sequence: 'MainSequence', modelPath: null });
    const out = await ex.done;

    expect(out.status).toBe('Passed');
    expect(records.length).toBeGreaterThanOrEqual(17);
    expect(records.every((r) => r.simulated)).toBe(true);
    const vinRec = records.find((r) => r.stepName.includes('Read VIN'));
    expect(vinRec?.reportText).toContain('STAFSIM0000000001');
    const rpmRec = records.find((r) => r.stepName.includes('Read RPM'));
    expect(rpmRec?.reportText).toContain('1850');
    const voltRec = records.find((r) => r.stepName.includes('Verify Voltage'));
    expect(voltRec?.reportText).toContain('14.25');

    // Keep example file in sync on disk if absent or run directly
    if (!existsSync(DEMO_SEQ_PATH)) {
      mkdirSync(dirname(DEMO_SEQ_PATH), { recursive: true });
      await writeSequenceFile(doc, DEMO_SEQ_PATH);
    }
    const roundTrip = (await readSequenceFile(DEMO_SEQ_PATH)).doc;
    expect(roundTrip.sequences[0].main.length).toBe(17);
  });

  it('fails step cleanly on UDS NRC 0x35 (invalidKey) and NRC 0x33 (securityAccessDenied)', async () => {
    const seq = sequence('MainSequence', [
      makeStep('STAF_CanInit', 'Open', { SessionName: 'S1', Interface: 'SIM::CAN1' }),
      makeStep('STAF_UdsRequest', 'Extended Session', { SessionName: 'S1', Service: '0x10', SubFunctionOrDid: '0x03', ExpectPositive: true }),
      makeStep('STAF_UdsRequest', 'Write Protected DID Without Unlock', {
        SessionName: 'S1', Service: '0x2E', SubFunctionOrDid: '0xF199', PayloadHex: '32 30 32 36', ExpectPositive: true, Destination: 'Locals.Resp1',
      }),
      makeStep('STAF_UdsRequest', 'Request Seed', { SessionName: 'S1', Service: '0x27', SubFunctionOrDid: '0x01', ExpectPositive: true }),
      makeStep('STAF_UdsRequest', 'Send Wrong Key', {
        SessionName: 'S1', Service: '0x27', SubFunctionOrDid: '0x02', PayloadHex: '00 00 00 00', ExpectPositive: true, Destination: 'Locals.Resp2',
      }),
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
    const out = await ex.done;
    expect(out.status).toBe('Failed');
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
    const out = await ex.done;
    expect(out.status).toBe('Failed');
    expect(records.find((r) => r.stepName === 'RX Wrong Payload')?.status).toBe('Failed');
    expect(records.find((r) => r.stepName === 'RX Timeout')?.status).toBe('Failed');
  });
});
