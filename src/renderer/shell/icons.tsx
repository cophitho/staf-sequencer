// The Icon component (Task 2): our own 16px icons as inline SVG in currentColor. Tones (run, stop, adapter
// colours...) map to theme tokens through `.sq-tone-<name>` rules in shell.css, so no colour lives here.
import { memo } from 'react';
import { iconParts, isIconName, type IconName } from './icon-data';

export type { IconName } from './icon-data';
export { isIconName } from './icon-data';

export interface IconProps {
  name: IconName | string;
  size?: number;
  className?: string;
  title?: string;
  /** Draws every part in currentColor, ignoring tones (for disabled buttons). */
  mono?: boolean;
}

export const Icon = memo(function Icon({ name, size = 16, className, title, mono }: IconProps) {
  const known = isIconName(name) ? name : 'file';
  return (
    <svg
      className={className ? `sq-icon ${className}` : 'sq-icon'}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      data-icon={known}
    >
      {title ? <title>{title}</title> : null}
      {iconParts(known).map((p, i) => (
        <path
          key={i}
          d={p.d}
          className={!mono && p.tone ? `sq-tone-${p.tone}` : undefined}
          fill={p.fill ? 'currentColor' : 'none'}
          stroke={p.fill ? 'none' : undefined}
        />
      ))}
    </svg>
  );
});

/** Icon for a step type name (as in files) or its palette category. Unknown types get the generic test icon. */
export function stepTypeIcon(type: string, category?: string): IconName {
  const byType: Record<string, IconName> = {
    PassFailTest: 'stepPassFail', NumericLimitTest: 'stepNumeric', NI_MultipleNumericLimitTest: 'stepMultiNumeric',
    MultipleNumericLimitTest: 'stepMultiNumeric', StringValueTest: 'stepString', Action: 'stepAction',
    SequenceCall: 'stepSequenceCall', Statement: 'stepStatement', Label: 'stepLabel', MessagePopup: 'stepPopup',
    CallExecutable: 'stepExecutable', PropertyLoader: 'stepPropertyLoader', NI_PropertyLoader: 'stepPropertyLoader',
    AdditionalResults: 'stepAdditionalResults', NI_FTPFiles: 'stepFtp', FTPFiles: 'stepFtp',
    If: 'stepIf', ElseIf: 'stepIf', Else: 'stepElse', For: 'stepLoop', ForEach: 'stepLoop', While: 'stepLoop',
    DoWhile: 'stepLoop', End: 'stepEnd', Select: 'stepSelect', Case: 'stepSelect', Goto: 'stepGoto',
    Break: 'stepBreak', Continue: 'stepBreak',
  };
  if (byType[type]) return byType[type];
  const byCategory: Record<string, IconName> = {
    Tests: 'stepTest', Actions: 'stepAction', 'Flow Control': 'stepFlow', Synchronization: 'stepSync',
    Database: 'stepDb', 'Data Streams': 'stepDataStream', Instruments: 'stepInstrument', Switching: 'stepSwitch',
    'Sequence Call': 'stepSequenceCall', 'Message Popup': 'stepPopup', 'Call Executable': 'stepExecutable',
    'Property Loader': 'stepPropertyLoader', 'FTP Files': 'stepFtp', Statement: 'stepStatement', Label: 'stepLabel',
    'Additional Results': 'stepAdditionalResults', 'LabVIEW Utility': 'adapterLabVIEW', 'IO Configuration': 'stepIoConfig',
    Custom: 'stepCustom',
  };
  return (category && byCategory[category]) || 'stepTest';
}

/** Icon for an adapter id. */
export function adapterIcon(adapter: string | undefined): IconName {
  const map: Record<string, IconName> = {
    None: 'adapterNone', LabVIEW: 'adapterLabVIEW', LabVIEWNXG: 'adapterNXG', CVI: 'adapterCVI', DLL: 'adapterDLL',
    DotNet: 'adapterDotNet', ActiveX: 'adapterActiveX', Python: 'adapterPython', Sequence: 'adapterSequence',
    HTBasic: 'adapterHTBasic', LabFlow: 'adapterLabFlow', SCPI: 'adapterSCPI', Executable: 'adapterExecutable',
  };
  return (adapter && map[adapter]) || 'adapterNone';
}

/** Icon for a step status. */
export function statusIcon(status: string): IconName {
  const map: Record<string, IconName> = {
    Passed: 'statusPassed', Failed: 'statusFailed', Done: 'statusDone', Error: 'statusError', Skipped: 'statusSkipped',
    Terminated: 'statusTerminated', Running: 'statusRunning', Looping: 'statusLooping',
  };
  return map[status] ?? 'dot';
}
