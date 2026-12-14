// Data Streams step types (Task 21) and the Sweep Loop (Task 18). NI documents these through their edit
// tabs, not their property names, so the property names here follow the tab controls
// (NI docs: steps/{new-csv-input-record-stream,new-csv-output-record-stream,write-record,stream-loop}-edit-tab.txt,
// sweep-parameters-tab.txt, input-/output-tab-configure-sweep-loop-dialog-box.txt, loop-information-tab.txt).
import { register } from '../catalog';
import { array, bool, container, num, str, type PropertyObject } from '../../model/property';
import { defineStepType, exprProp } from './custom';

export const NEW_CSV_INPUT_STREAM = defineStepType({
  type: 'NI_NewCsvInputRecordStream', displayName: 'New CSV Input Stream', category: 'Data Streams', editTabs: ['New CSV Input Record Stream'],
  description: 'Opens a CSV file as an input record stream and stores the stream reference.',
  props: () => [
    str('FilePath', ''), bool('FilePathByExpr', false), exprProp('StreamRef', ''), exprProp('FieldMapping', ''), str('Separator', ','),
    bool('ScanForTag', false), exprProp('Tag', '""'), bool('IgnoreCase', false), bool('SkipLinesEnabled', false), exprProp('SkipLines', '0'),
    bool('ParsePrototype', false), exprProp('Prototype', ''), bool('AllowExtraFields', false),
  ],
});

export const NEW_CSV_OUTPUT_STREAM = defineStepType({
  type: 'NI_NewCsvOutputRecordStream', displayName: 'New CSV Output Stream', category: 'Data Streams', editTabs: ['New CSV Output Record Stream'],
  description: 'Creates a CSV file as an output record stream, optionally attached to the execution by name.',
  props: () => [
    str('FilePath', ''), bool('FilePathByExpr', false), exprProp('FileOpenMode', 'FileOpenMode_Truncate'), bool('AutoFlush', false), str('Separator', ','),
    exprProp('StreamRef', ''), exprProp('Tag', ''), exprProp('FieldHeaders', ''), bool('SpecifyPrototype', false), exprProp('HeaderMapping', ''),
    bool('AttachToExecution', false), exprProp('StreamName', '""'), exprProp('ExecutionStreamRef', ''), num('RecordsToDisplay', 100),
  ],
});

export const WRITE_RECORD = defineStepType({
  type: 'NI_WriteRecord', displayName: 'Write Record', category: 'Data Streams', editTabs: ['Write Record'],
  description: 'Writes a container or array as one record to an output stream or a named execution stream.',
  props: () => [exprProp('Stream', ''), exprProp('Record', ''), exprProp('Mapping', '')],
});

export const STREAM_LOOP = defineStepType({
  type: 'NI_StreamLoop', displayName: 'Stream Loop', category: 'Data Streams', editTabs: ['Stream Loop'],
  description: 'Runs its block once for each record of an input stream, optionally writing a record per pass.',
  opensBlock: true, loops: true,
  props: () => [
    container('Input', [exprProp('Stream', ''), bool('AutoClose', true), exprProp('Record', ''), exprProp('Mapping', ''), exprProp('Iteration', '')]),
    container('Output', [bool('Enabled', false), exprProp('Stream', ''), bool('AutoClose', true), exprProp('Record', ''), bool('UseInputRecord', true), exprProp('Mapping', '')]),
  ],
});

export const SWEEP_STRATEGIES = ['StartStopStep', 'StartStopCount', 'Array', 'Constant', 'CaptureValue', 'Stream'] as const;
export type SweepStrategy = typeof SWEEP_STRATEGIES[number];

/** One sweep parameter (a row of the Sweep Parameters table). */
export function sweepParameter(name: string, strategy: SweepStrategy, over: Partial<Record<'Value' | 'Start' | 'Stop' | 'Step' | 'Count' | 'Array' | 'Constant' | 'FieldId' | 'Distribution' | 'Type', string>> & { level?: number; log?: boolean; enabled?: boolean } = {}): PropertyObject {
  return container('[0]', [
    bool('Enabled', over.enabled ?? true), str('Name', name), num('Level', over.level ?? 0), str('Type', over.Type ?? 'Number'),
    bool('Log', over.log ?? false), str('Value', over.Value ?? ''), str('Strategy', strategy),
    str('Start', over.Start ?? '0'), str('Stop', over.Stop ?? '10'), str('Step', over.Step ?? '1'), str('Count', over.Count ?? '2'),
    str('Distribution', over.Distribution ?? 'Linear'), str('Array', over.Array ?? ''), str('Constant', over.Constant ?? '0'), str('FieldId', over.FieldId ?? '0'),
  ], 'SweepParameter');
}

export const SWEEP_LOOP = defineStepType({
  type: 'NI_SweepLoop', displayName: 'Sweep Loop', category: 'Flow Control', editTabs: ['Sweep Parameters', 'Input', 'Output', 'Loop Information'],
  description: 'Loops its block over every test vector of its sweep parameters; nested levels multiply, same-level parameters advance together.',
  opensBlock: true, loops: true,
  props: () => [
    str('Mode', 'Dynamic'),
    array('Parameters', { kind: 'Container', typeName: 'SweepParameter' }, []),
    container('Input', [
      bool('Enabled', false), str('Source', 'CSV'), str('FilePath', ''), bool('FilePathByExpr', false), exprProp('DataTag', ''), bool('IgnoreCase', false),
      exprProp('SkipLines', '0'), str('Separator', ','), exprProp('Stream', ''), bool('AutoClose', true),
    ]),
    container('Output', [
      bool('Enabled', false), str('Dest', 'CSV'), bool('PathByExpr', false), str('Directory', ''), str('FileName', ''), exprProp('DataTag', ''),
      exprProp('FileOpenMode', 'FileOpenMode_Truncate'), str('Separator', ','), exprProp('Stream', ''), bool('AutoClose', true),
    ]),
    container('LoopInfo', [exprProp('Offset', ''), exprProp('Iteration', '')]),
  ],
});

export const DATA_STREAM_TYPES = [NEW_CSV_INPUT_STREAM, NEW_CSV_OUTPUT_STREAM, WRITE_RECORD, STREAM_LOOP, SWEEP_LOOP];
register(...DATA_STREAM_TYPES);
