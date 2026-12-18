// Clean-room STAF Result Processing Plug-In templates:
// - STAF_ResultProcessor_Template.seq (14 standard Model Plugin - * entry points)
// - STAF_ReportGen_HTML.seq (HTML report generator plug-in template)
// - STAF_ReportGen_ATML.seq (ATML report generator plug-in template)
import type { SequenceDoc, SequenceFileDoc } from '../../shared/model/doc';
import { bool, container, str } from '../../shared/model/property';
import { modelFile, op, seq, uutContainer } from './build';

function pluginEntry(name: string, comment: string, params: ReturnType<typeof container>[] = []): SequenceDoc {
  return seq(name, 'Normal', {
    comment,
    params,
    main: [op(`${name} (Placeholder)`, 'Noop')],
  });
}

/** 14-sequence Result Processing plug-in template (clean-room equivalent of NI_ResultsProcessorTemplate.seq). */
export function buildResultProcessorTemplateDoc(path = 'STAF_ResultProcessor_Template.seq'): SequenceFileDoc {
  return modelFile(path, [
    pluginEntry('Model Plugin - Configure Standard Options', 'Opens the standard configuration UI for this result processor plug-in.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - Configure Additional Options', 'Opens custom plug-in-specific options UI.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - Initialize', 'Runs once before Begin to allocate resources or validate options.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - Begin', 'Runs once when a test execution begins.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - Pre Batch', 'Runs before each batch round (Batch model).', [container('ModelPlugin'), bool('ContinueTesting', true)]),
    pluginEntry('Model Plugin - Pre UUT', 'Runs before each UUT starts (after PreUUT).', [container('ModelPlugin'), uutContainer(), bool('ContinueTesting', true)]),
    pluginEntry('Model Plugin - Batch Start', 'Runs when a batch starts executing.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - UUT Start', 'Runs immediately before MainSequence begins for a UUT.', [container('ModelPlugin'), uutContainer()]),
    pluginEntry('Model Plugin - OnTheFly Step Results', 'Receives incremental client step results when on-the-fly logging is enabled.', [container('ModelPlugin'), container('ResultList')]),
    pluginEntry('Model Plugin - UUT Done', 'Runs after MainSequence completes for a UUT with full results.', [container('ModelPlugin'), uutContainer()]),
    pluginEntry('Model Plugin - Batch Done', 'Runs after all sockets in a batch finish MainSequence.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - Post UUT', 'Runs after UUT Done (before PostUUT banner).', [container('ModelPlugin'), uutContainer()]),
    pluginEntry('Model Plugin - Post Batch', 'Runs after Batch Done and PostUUT.', [container('ModelPlugin')]),
    pluginEntry('Model Plugin - End', 'Runs once in Cleanup when the execution ends or terminates.', [container('ModelPlugin')]),
  ], 'STAF Sequencer Result Processing Plug-In template (14 standard Model Plugin entry points).');
}

function reportGenTemplate(format: 'HTML' | 'ATML', fileName: string, extraHelper: string): SequenceFileDoc {
  return modelFile(fileName, [
    pluginEntry('Model Plugin - Begin', `Initializes ${format} report generator state for an execution.`, [container('ModelPlugin')]),
    pluginEntry('Model Plugin - UUT Start', `Opens ${format} report context for a UUT.`, [container('ModelPlugin'), uutContainer()]),
    pluginEntry('Model Plugin - OnTheFly Step Results', `Buffers or streams incremental step results to ${format}.`, [container('ModelPlugin'), container('ResultList')]),
    pluginEntry('Model Plugin - UUT Done', `Builds and writes the ${format} report for the completed UUT.`, [container('ModelPlugin'), uutContainer()]),
    pluginEntry('Model Plugin - Post UUT', `Finalizes ${format} report metadata after UUT Done.`, [container('ModelPlugin'), uutContainer()]),
    pluginEntry('Model Plugin - End', `Cleans up ${format} report generator resources.`, [container('ModelPlugin')]),
    seq('AddReportHeader', 'Normal', { comment: `Adds header fields to the ${format} report.`, params: [str('ReportText')], main: [op('Header Placeholder', 'Noop')] }),
    seq('AddReportBody', 'Normal', { comment: `Formats step results into the ${format} report body.`, params: [container('ResultList')], main: [op('Body Placeholder', 'Noop')] }),
    seq('AddReportFooter', 'Normal', { comment: `Adds summary footer fields to the ${format} report.`, params: [str('ReportText')], main: [op('Footer Placeholder', 'Noop')] }),
    seq('ModifyReportHeader', 'Normal', { comment: 'Extension hook to customize header entries.', params: [str('ReportHeader')], main: [op('Hook Placeholder', 'Noop')] }),
    seq('ModifyReportEntry', 'Normal', { comment: 'Extension hook to customize individual step entries.', params: [str('ReportEntry')], main: [op('Hook Placeholder', 'Noop')] }),
    seq('ModifyReportFooter', 'Normal', { comment: 'Extension hook to customize footer entries.', params: [str('ReportFooter')], main: [op('Hook Placeholder', 'Noop')] }),
    seq(extraHelper, 'Normal', { comment: `Format-specific helper for ${format} output.`, main: [op('Helper Placeholder', 'Noop')] }),
  ], `STAF Sequencer ${format} report generator plug-in template (clean-room).`);
}

export function buildReportGenHtmlTemplateDoc(path = 'STAF_ReportGen_HTML.seq'): SequenceFileDoc {
  return reportGenTemplate('HTML', path, 'AddUUTReportAndSave');
}

export function buildReportGenAtmlTemplateDoc(path = 'STAF_ReportGen_ATML.seq'): SequenceFileDoc {
  return reportGenTemplate('ATML', path, 'GetATMLReport');
}
