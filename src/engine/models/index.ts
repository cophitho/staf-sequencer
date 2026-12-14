// The three built-in process models as sequence file documents, for the files lane to save as
// models/SequentialModel.seq, models/ParallelModel.seq and models/BatchModel.seq.
import type { SequenceFileDoc } from '../../shared/model/doc';
import { buildSequentialModel } from './sequential';
import { buildParallelModel } from './parallel';
import { buildBatchModel } from './batch';

export { buildSequentialModel, buildParallelModel, buildBatchModel };
export { MODEL_ADAPTER } from './build';

/** File name -> document, in the order a model picker lists them. */
export function builtinModelDocs(): { fileName: string; doc: SequenceFileDoc }[] {
  return [
    { fileName: 'SequentialModel.seq', doc: buildSequentialModel('SequentialModel.seq') },
    { fileName: 'ParallelModel.seq', doc: buildParallelModel('ParallelModel.seq') },
    { fileName: 'BatchModel.seq', doc: buildBatchModel('BatchModel.seq') },
  ];
}
