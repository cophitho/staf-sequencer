// The three built-in process models as sequence file documents, for the files lane to save as
// models/SequentialModel.seq, models/ParallelModel.seq and models/BatchModel.seq.
import type { SequenceFileDoc } from '../../shared/model/doc';
import { buildSequentialModel } from './sequential';
import { buildParallelModel } from './parallel';
import { buildBatchModel } from './batch';
import { buildModelSupportDoc } from './support';
import {
  buildReportGenAtmlTemplateDoc, buildReportGenHtmlTemplateDoc, buildResultProcessorTemplateDoc,
} from './result-processor-template';

export { buildSequentialModel, buildParallelModel, buildBatchModel };
export { buildModelSupportDoc } from './support';
export {
  buildResultProcessorTemplateDoc, buildReportGenHtmlTemplateDoc, buildReportGenAtmlTemplateDoc,
} from './result-processor-template';
export { MODEL_ADAPTER } from './build';

/** File name -> executable process model document, in the order a model picker lists them. */
export function builtinModelDocs(): { fileName: string; doc: SequenceFileDoc }[] {
  return [
    { fileName: 'SequentialModel.seq', doc: buildSequentialModel('SequentialModel.seq') },
    { fileName: 'ParallelModel.seq', doc: buildParallelModel('ParallelModel.seq') },
    { fileName: 'BatchModel.seq', doc: buildBatchModel('BatchModel.seq') },
  ];
}

/** All shipped files under models/: the 3 process models plus support and result-processor templates. */
export function shippedModelDocs(): { fileName: string; doc: SequenceFileDoc }[] {
  return [
    ...builtinModelDocs(),
    { fileName: 'ModelSupport.seq', doc: buildModelSupportDoc('ModelSupport.seq') },
    { fileName: 'STAF_ResultProcessor_Template.seq', doc: buildResultProcessorTemplateDoc('STAF_ResultProcessor_Template.seq') },
    { fileName: 'STAF_ReportGen_HTML.seq', doc: buildReportGenHtmlTemplateDoc('STAF_ReportGen_HTML.seq') },
    { fileName: 'STAF_ReportGen_ATML.seq', doc: buildReportGenAtmlTemplateDoc('STAF_ReportGen_ATML.seq') },
  ];
}
