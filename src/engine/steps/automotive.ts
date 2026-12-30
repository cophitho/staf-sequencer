// Engine behaviors for automotive bus & protocol steps:
// STAF_CanInit, STAF_CanTransmit, STAF_CanReceive, STAF_UdsRequest, STAF_XcpCommand, STAF_CanClose.
import type { StepBehavior, StepExec } from '../contracts';
import {
  automotiveManager,
  formatCanId,
  formatHexBytes,
  isSimCan,
  parseCanId,
  parseHexBytes,
} from '../instruments/automotive';
import { evalNum, locate, setStepValue, stepBool, stepNum, stepStr, store } from './util';

function writeDestination(sx: StepExec, defaultName: string, value: unknown): void {
  const dest = stepStr(sx, 'Destination').trim();
  if (!dest || dest.toLowerCase() === defaultName.toLowerCase()) return;
  const target = locate(sx, dest);
  if (target?.kind === 'Container' && value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        store(sx, `${dest}.${k}`, v);
      }
    }
    return;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    store(sx, dest, value);
  }
}

function normalizeHexEq(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  return norm(a) === norm(b);
}

const canInit: StepBehavior = {
  type: 'STAF_CanInit',
  async run(sx) {
    const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
    const iface = stepStr(sx, 'Interface') || 'SIM::CAN0';
    const bitrate = stepNum(sx, 'Bitrate', 500000);
    const canFd = stepBool(sx, 'CanFd', false);
    const dataBitrate = stepNum(sx, 'DataBitrate', 2000000);
    const extendedId = stepBool(sx, 'ExtendedId', false);
    const listenOnly = stepBool(sx, 'ListenOnly', false);
    if (isSimCan(iface)) sx.markSimulated();
    const res = automotiveManager.open({ sessionName, iface, bitrate, canFd, dataBitrate, extendedId, listenOnly });
    setStepValue(sx, 'Result.ReportText', res.message);
    writeDestination(sx, 'Step.Result.ReportText', res.message);
  },
};

const canTransmit: StepBehavior = {
  type: 'STAF_CanTransmit',
  async run(sx) {
    const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
    const arbId = parseCanId(stepStr(sx, 'ArbId') || '0x123');
    const data = parseHexBytes(stepStr(sx, 'DataHex'));
    const extended = stepBool(sx, 'ExtendedId', arbId > 0x7ff);
    const canFd = stepBool(sx, 'CanFd', false);
    const brSwitch = stepBool(sx, 'BrSwitch', false);
    if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();
    automotiveManager.transmit(sessionName, { arbId, data, extended, canFd, brSwitch });
    setStepValue(sx, 'Result.ReportText', `TX ${formatCanId(arbId, extended)} [${data.length}] ${formatHexBytes(data)}`);
  },
};

const canReceive: StepBehavior = {
  type: 'STAF_CanReceive',
  async run(sx) {
    const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
    const filterId = parseCanId(stepStr(sx, 'FilterId') || '0x0');
    const filterMask = parseCanId(stepStr(sx, 'FilterMask') || '0x0');
    const timeoutMs = stepNum(sx, 'TimeoutMs', 1000);
    const expectedHex = stepStr(sx, 'ExpectedDataHex').trim();
    if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();

    const frame = await automotiveManager.receive(sessionName, filterId, filterMask, timeoutMs);
    if (!frame) {
      setStepValue(sx, 'Result.Status', 'Failed');
      setStepValue(sx, 'Result.ReportText', `CAN RX timeout (${timeoutMs} ms) waiting for ${formatCanId(filterId)} mask ${formatCanId(filterMask)}`);
      return;
    }

    const arbIdHex = formatCanId(frame.arbId, frame.extended);
    const dataHex = formatHexBytes(frame.data);
    setStepValue(sx, 'Result.Frame.ArbId', arbIdHex);
    setStepValue(sx, 'Result.Frame.DataHex', dataHex);
    setStepValue(sx, 'Result.Frame.Dlc', frame.data.length);
    setStepValue(sx, 'Result.Frame.TimestampMs', frame.timestampMs);
    setStepValue(sx, 'Result.Frame.CanFd', frame.canFd);
    writeDestination(sx, 'Step.Result.Frame', { ArbId: arbIdHex, DataHex: dataHex, Dlc: frame.data.length, TimestampMs: frame.timestampMs, CanFd: frame.canFd });

    if (expectedHex && !normalizeHexEq(dataHex, expectedHex)) {
      setStepValue(sx, 'Result.Status', 'Failed');
      setStepValue(sx, 'Result.ReportText', `RX ${arbIdHex} payload mismatch: got "${dataHex}", expected "${expectedHex}"`);
      return;
    }
    setStepValue(sx, 'Result.Status', 'Passed');
    setStepValue(sx, 'Result.ReportText', `RX ${arbIdHex} [${frame.data.length}] ${dataHex}`);
  },
};

const udsRequest: StepBehavior = {
  type: 'STAF_UdsRequest',
  async run(sx) {
    const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
    const txId = parseCanId(stepStr(sx, 'TxId') || '0x7E0');
    const rxId = parseCanId(stepStr(sx, 'RxId') || '0x7E8');
    const service = parseCanId(stepStr(sx, 'Service') || '0x22') & 0xff;
    const subOrDid = parseHexBytes(stepStr(sx, 'SubFunctionOrDid'));
    const payload = parseHexBytes(stepStr(sx, 'PayloadHex'));
    const timeoutMs = stepNum(sx, 'TimeoutMs', 2000);
    const expectPositive = stepBool(sx, 'ExpectPositive', true);
    const expectedHex = stepStr(sx, 'ExpectedResponseHex').trim();
    if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();

    const resp = await automotiveManager.udsRequest(sessionName, { txId, rxId, service, subOrDid, payload, timeoutMs });
    setStepValue(sx, 'Result.UdsResponse.Positive', resp.positive);
    setStepValue(sx, 'Result.UdsResponse.ServiceId', resp.serviceId);
    setStepValue(sx, 'Result.UdsResponse.Nrc', resp.nrc);
    setStepValue(sx, 'Result.UdsResponse.NrcName', resp.nrcName);
    setStepValue(sx, 'Result.UdsResponse.RawHex', resp.rawHex);
    setStepValue(sx, 'Result.UdsResponse.DecodedText', resp.decodedText);
    writeDestination(sx, 'Step.Result.UdsResponse', {
      Positive: resp.positive,
      ServiceId: resp.serviceId,
      Nrc: resp.nrc,
      NrcName: resp.nrcName,
      RawHex: resp.rawHex,
      DecodedText: resp.decodedText,
    });

    if (expectPositive && !resp.positive) {
      setStepValue(sx, 'Result.Status', 'Failed');
      setStepValue(sx, 'Result.ReportText', resp.decodedText);
      return;
    }
    if (expectedHex && !normalizeHexEq(resp.rawHex, expectedHex)) {
      setStepValue(sx, 'Result.Status', 'Failed');
      setStepValue(sx, 'Result.ReportText', `UDS response mismatch: got "${resp.rawHex}", expected "${expectedHex}"`);
      return;
    }
    setStepValue(sx, 'Result.Status', 'Passed');
    setStepValue(sx, 'Result.ReportText', resp.decodedText);
  },
};

const xcpCommand: StepBehavior = {
  type: 'STAF_XcpCommand',
  async run(sx) {
    const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
    const txId = parseCanId(stepStr(sx, 'TxId') || '0x554');
    const rxId = parseCanId(stepStr(sx, 'RxId') || '0x555');
    const operation = stepStr(sx, 'Operation') || 'ShortUpload';
    const address = parseCanId(stepStr(sx, 'AddressHex') || '0x08001000');
    const addressExt = stepNum(sx, 'AddressExt', 0);
    const length = stepNum(sx, 'Length', 4);
    const dataType = stepStr(sx, 'DataType') || 'float32';
    const writeExpr = stepStr(sx, 'WriteValueExpr') || '0';
    const writeValue = operation.toLowerCase() === 'download' ? evalNum(sx, writeExpr) : 0;
    if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();

    const timeoutMs = stepNum(sx, 'TimeoutMs', 2000);
    const res = await automotiveManager.xcpCommand(sessionName, { operation, address, addressExt, length, dataType, writeValue, txId, rxId, timeoutMs });
    setStepValue(sx, 'Result.Reading.Data', res.data);
    setStepValue(sx, 'Result.Reading.RawHex', res.rawHex);
    const dest = stepStr(sx, 'Destination').trim();
    if (dest && !/^Step\.Result\.Reading$/i.test(dest)) {
      const target = locate(sx, dest);
      if (target?.kind === 'Container') {
        store(sx, `${dest}.Data`, res.data);
        store(sx, `${dest}.RawHex`, res.rawHex);
      } else {
        store(sx, dest, res.data);
      }
    }
    setStepValue(sx, 'Result.Status', 'Passed');
    setStepValue(sx, 'Result.ReportText', `XCP ${operation} @ ${formatCanId(address, true)} = ${res.data} [${res.rawHex}]`);
  },
};

const canClose: StepBehavior = {
  type: 'STAF_CanClose',
  async run(sx) {
    const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
    if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();
    automotiveManager.close(sessionName);
    setStepValue(sx, 'Result.ReportText', `Closed CAN session "${sessionName}"`);
  },
};

export const automotiveBehaviors: StepBehavior[] = [canInit, canTransmit, canReceive, udsRequest, xcpCommand, canClose];
