// Automotive bus & protocol step types: CAN / CAN-FD, UDS (ISO 14229), and XCP (ASAM MCD-1).
// Supports built-in stateful SIM::CAN / SIM::ECU simulation plus optional Windows hardware transports
// (PCAN-Basic, J2534, Vector XL).
import { register } from '../catalog';
import { bool, container, num, str } from '../../model/property';
import { defineStepType, exprProp } from './custom';

const CATEGORY = 'Automotive (CAN / UDS / XCP)';

export const CAN_INIT = defineStepType({
  type: 'STAF_CanInit',
  displayName: 'CAN Init / Open',
  category: CATEGORY,
  editTabs: ['CAN Settings'],
  description: 'Opens a CAN or CAN-FD session (SIM::CAN0, PCAN::USBBUS1, J2534::Default, or VectorXL::0).',
  props: () => [
    str('SessionName', 'CAN0'),
    str('Interface', 'SIM::CAN0'),
    num('Bitrate', 500000),
    bool('CanFd', false),
    num('DataBitrate', 2000000),
    bool('ExtendedId', false),
    bool('ListenOnly', false),
    exprProp('Destination', 'Step.Result.ReportText'),
  ],
});

export const CAN_TRANSMIT = defineStepType({
  type: 'STAF_CanTransmit',
  displayName: 'CAN Transmit',
  category: CATEGORY,
  editTabs: ['CAN Settings'],
  description: 'Transmits a classic CAN or CAN-FD frame on an open session.',
  props: () => [
    str('SessionName', 'CAN0'),
    str('ArbId', '0x123'),
    str('DataHex', '01 02 03 04 05 06 07 08'),
    bool('ExtendedId', false),
    bool('CanFd', false),
    bool('BrSwitch', false),
  ],
});

export const CAN_RECEIVE = defineStepType({
  type: 'STAF_CanReceive',
  displayName: 'CAN Receive / Expect',
  category: CATEGORY,
  editTabs: ['CAN Settings'],
  description: 'Waits for a matching CAN / CAN-FD frame and optionally asserts its payload bytes.',
  result: () => [
    container('Frame', [
      str('ArbId', ''),
      str('DataHex', ''),
      num('Dlc', 0),
      num('TimestampMs', 0),
      bool('CanFd', false),
    ]),
  ],
  props: () => [
    str('SessionName', 'CAN0'),
    str('FilterId', '0x0'),
    str('FilterMask', '0x0'),
    num('TimeoutMs', 1000),
    str('ExpectedDataHex', ''),
    exprProp('Destination', 'Step.Result.Frame'),
  ],
});

export const UDS_REQUEST = defineStepType({
  type: 'STAF_UdsRequest',
  displayName: 'UDS Diagnostic Request',
  category: CATEGORY,
  editTabs: ['UDS Settings'],
  description: 'Sends an ISO 14229 UDS diagnostic request over ISO-TP/CAN and decodes positive or NRC responses.',
  result: () => [
    container('UdsResponse', [
      bool('Positive', false),
      str('ServiceId', ''),
      str('Nrc', ''),
      str('NrcName', ''),
      str('RawHex', ''),
      str('DecodedText', ''),
    ]),
  ],
  props: () => [
    str('SessionName', 'CAN0'),
    str('TxId', '0x7E0'),
    str('RxId', '0x7E8'),
    str('Service', '0x22'),
    str('SubFunctionOrDid', '0xF190'),
    str('PayloadHex', ''),
    num('TimeoutMs', 2000),
    bool('ExpectPositive', true),
    str('ExpectedResponseHex', ''),
    exprProp('Destination', 'Step.Result.UdsResponse'),
  ],
});

export const XCP_COMMAND = defineStepType({
  type: 'STAF_XcpCommand',
  displayName: 'XCP Measure / Calibrate',
  category: CATEGORY,
  editTabs: ['XCP Settings'],
  description: 'Executes an ASAM MCD-1 XCP command (Connect, Disconnect, GetStatus, SetMta, ShortUpload, Download, Synch).',
  result: () => [
    container('Reading', [
      num('Data', 0),
      str('RawHex', ''),
    ]),
  ],
  props: () => [
    str('SessionName', 'CAN0'),
    str('TxId', '0x554'),
    str('RxId', '0x555'),
    str('Operation', 'ShortUpload'),
    str('AddressHex', '0x08001000'),
    num('AddressExt', 0),
    num('Length', 4),
    str('DataType', 'float32'),
    exprProp('WriteValueExpr', '0'),
    num('TimeoutMs', 2000),
    exprProp('Destination', 'Step.Result.Reading'),
  ],
});

export const CAN_CLOSE = defineStepType({
  type: 'STAF_CanClose',
  displayName: 'CAN Close',
  category: CATEGORY,
  editTabs: ['CAN Settings'],
  description: 'Closes an open CAN / CAN-FD session and releases any hardware handle.',
  props: () => [
    str('SessionName', 'CAN0'),
  ],
});

export const AUTOMOTIVE_TYPES = [CAN_INIT, CAN_TRANSMIT, CAN_RECEIVE, UDS_REQUEST, XCP_COMMAND, CAN_CLOSE];
for (const t of AUTOMOTIVE_TYPES) register(t);
