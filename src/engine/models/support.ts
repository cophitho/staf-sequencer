// Clean-room STAF equivalent of NI TestStand ModelSupport.seq (plug-in utility sequences & configuration helpers).
import type { SequenceFileDoc } from '../../shared/model/doc';
import { bool, container, str } from '../../shared/model/property';
import { callback, modelFile, modelOptionsContainer, op, seq, supportSequences } from './build';

export function buildModelSupportDoc(path = 'ModelSupport.seq'): SequenceFileDoc {
  return modelFile(path, [
    ...supportSequences(),
    seq('Load Configuration', 'Normal', {
      comment: 'Loads configured Result Processing model plug-ins for the current execution.',
      main: [op('Load Plug-In Configuration', 'LoadPlugins')],
    }),
    seq('Initialize Model Plugins', 'Normal', {
      comment: 'Initializes enabled Result Processing plug-in instances.',
      main: [op('Initialize Plug-Ins', 'LoadPlugins')],
    }),
    seq('DisplayResultProcessingConfigurationDialog', 'Normal', {
      comment: 'Opens the Result Processing configuration dialog.',
      main: [op('Result Processing', 'Config.ResultProcessing')],
    }),
    seq('Configure Report Options', 'Normal', {
      comment: 'Compatibility helper for report options configuration.',
      params: [container('ReportOptions')],
      main: [op('Configure Report Options', 'Noop')],
    }),
    callback('ModelOptions', [modelOptionsContainer(1)]),
    callback('ModelPluginOptions', [container('ModelPlugin')]),
    callback('ModelPluginConfiguration', [container('Configuration')]),
    callback('ProcessModelPostResults', [container('ResultList'), bool('MoreData', false), str('Status')]),
  ], 'STAF Sequencer model support library (clean-room equivalent of ModelSupport.seq).');
}
