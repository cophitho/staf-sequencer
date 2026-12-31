// Engine behavior dispatcher for STAF Feature Calls (STAF_FC_*).
// Executes built-in HAL, Automotive, and MES TestRun exports plus custom user-defined Feature Calls.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StepBehavior, StepExec } from '../contracts';
import { automotiveManager, parseCanId, parseHexBytes } from '../instruments/automotive';
import { getFeatureCallByStepType, type FeatureCallKind } from '../../shared/steps/feature-calls';
import { locate, setStepValue, stepBool, stepNum, stepStr, store } from './util';

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function writeReading(sx: StepExec, value: number, rawHex = ''): void {
  setStepValue(sx, 'Result.Reading.Data', value);
  if (rawHex) setStepValue(sx, 'Result.Reading.RawHex', rawHex);
  const dest = stepStr(sx, 'Destination').trim();
  if (dest && !/^Step\.Result\.Reading$/i.test(dest)) {
    const target = locate(sx, dest);
    if (target?.kind === 'Container') {
      store(sx, `${dest}.Data`, value);
      if (rawHex) store(sx, `${dest}.RawHex`, rawHex);
    } else {
      store(sx, dest, value);
    }
  }
}

export function featureCallBehavior(type: string): StepBehavior {
  return {
    type,
    async run(sx) {
      const def = getFeatureCallByStepType(type);
      const kind = (def?.kind ?? (stepStr(sx, '_FeatureCallKind') || 'sequence')) as FeatureCallKind;

      switch (kind) {
        case 'hal_psu': {
          const res = stepStr(sx, 'Resource') || 'SIM::PSU';
          const v = stepNum(sx, 'Voltage', 5.0);
          const iLim = stepNum(sx, 'CurrentLimit', 1.0);
          const on = stepBool(sx, 'OutputEnable', true);
          if (/^SIM::/i.test(res)) sx.markSimulated();
          setStepValue(sx, 'Result.ReportText', `PSU ${res}: V=${v}V, ILim=${iLim}A, Output=${on ? 'ON' : 'OFF'}`);
          setStepValue(sx, 'Result.Status', 'Passed');
          return;
        }
        case 'hal_dmm': {
          const res = stepStr(sx, 'Resource') || 'SIM::DMM';
          const fn = (stepStr(sx, 'Function') || 'DCV').toUpperCase();
          if (/^SIM::/i.test(res)) sx.markSimulated();
          const reading = fn === 'OHM' ? 100.0 : fn === 'DCI' ? 0.25 : fn === 'ACV' ? 120.0 : 5.0;
          writeReading(sx, reading);
          setStepValue(sx, 'Result.ReportText', `DMM ${res} (${fn}) = ${reading}`);
          setStepValue(sx, 'Result.Status', 'Passed');
          return;
        }
        case 'hal_switch': {
          const dev = stepStr(sx, 'Device') || 'SIM::SWITCH';
          const a = stepStr(sx, 'ChannelA') || 'ch0';
          const b = stepStr(sx, 'ChannelB') || 'com0';
          const act = stepStr(sx, 'Action') || 'Connect';
          if (/^SIM::/i.test(dev)) sx.markSimulated();
          setStepValue(sx, 'Result.ReportText', `Switch ${dev}: ${act} ${a} <-> ${b}`);
          setStepValue(sx, 'Result.Status', 'Passed');
          return;
        }
        case 'auto_uds': {
          const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
          const txId = parseCanId(stepStr(sx, 'TxId') || '0x7E0');
          const rxId = parseCanId(stepStr(sx, 'RxId') || '0x7E8');
          const did = parseHexBytes(stepStr(sx, 'Did') || '0xF190');
          if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();
          const resp = await automotiveManager.udsRequest(sessionName, { txId, rxId, service: 0x22, subOrDid: did, payload: new Uint8Array(0), timeoutMs: 2000 });
          setStepValue(sx, 'Result.UdsResponse.Positive', resp.positive);
          setStepValue(sx, 'Result.UdsResponse.ServiceId', resp.serviceId);
          setStepValue(sx, 'Result.UdsResponse.Nrc', resp.nrc);
          setStepValue(sx, 'Result.UdsResponse.RawHex', resp.rawHex);
          setStepValue(sx, 'Result.UdsResponse.DecodedText', resp.decodedText);
          setStepValue(sx, 'Result.ReportText', resp.decodedText);
          setStepValue(sx, 'Result.Status', resp.positive ? 'Passed' : 'Failed');
          return;
        }
        case 'auto_xcp': {
          const sessionName = stepStr(sx, 'SessionName') || 'CAN0';
          const address = parseCanId(stepStr(sx, 'AddressHex') || '0x08001000');
          const dataType = stepStr(sx, 'DataType') || 'float32';
          if (automotiveManager.isSimulated(sessionName)) sx.markSimulated();
          const res = await automotiveManager.xcpCommand(sessionName, {
            operation: 'ShortUpload', address, addressExt: 0, length: 4, dataType, writeValue: 0,
          });
          writeReading(sx, res.data, res.rawHex);
          setStepValue(sx, 'Result.ReportText', `XCP ShortUpload @ ${stepStr(sx, 'AddressHex') || '0x08001000'} = ${res.data}`);
          setStepValue(sx, 'Result.Status', 'Passed');
          return;
        }
        case 'mes_export': {
          const dir = stepStr(sx, 'OutputDir').trim() || join(tmpdir(), 'STAF-MES');
          const format = (stepStr(sx, 'Format') || 'json').trim().toLowerCase();
          const planGroup = stepStr(sx, 'PlanGroup') || 'Default';
          const planName = stepStr(sx, 'PlanName') || 'ProductionTest';
          const serial = stepStr(sx, 'SerialNumber') || 'UNKNOWN';
          const status = stepStr(sx, 'Status') || 'Passed';
          const ts = new Date().toISOString();
          mkdirSync(dir, { recursive: true });
          const safeSn = serial.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'uut';
          const ext = format === 'xml' ? 'xml' : 'json';
          const outPath = join(dir, `TestRun_${safeSn}_${Date.now()}.${ext}`);
          if (ext === 'xml') {
            const xml = [
              '<?xml version="1.0" encoding="utf-8"?>',
              `<TestRun schema="staf.testrun.v1" timestamp="${escapeXml(ts)}">`,
              `  <TestPlan group="${escapeXml(planGroup)}" name="${escapeXml(planName)}" />`,
              `  <UUT serialNumber="${escapeXml(serial)}" status="${escapeXml(status)}" />`,
              '</TestRun>',
              '',
            ].join('\n');
            writeFileSync(outPath, xml, 'utf8');
          } else {
            writeFileSync(outPath, JSON.stringify({
              schema: 'staf.testrun.v1',
              timestamp: ts,
              planGroup,
              planName,
              serialNumber: serial,
              status,
            }, null, 2), 'utf8');
          }
          setStepValue(sx, 'Result.ReportText', `MES TestRun exported: ${outPath}`);
          setStepValue(sx, 'Result.Status', 'Passed');
          return;
        }
        default: {
          const target = def?.targetPath || def?.entry || def?.name || type;
          sx.markSimulated();
          setStepValue(sx, 'Result.ReportText', `Feature Call "${def?.name ?? type}" -> ${target}`);
          setStepValue(sx, 'Result.Status', 'Passed');
        }
      }
    },
  };
}
