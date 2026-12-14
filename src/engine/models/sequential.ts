// The Sequential process model (Sequential_Process_Model.txt): Test UUTs and Single Pass, configuration
// entry points, model callbacks and the plug-in utility sequences, as one sequence file.
import type { SequenceFileDoc } from '../../shared/model/doc';
import { bool } from '../../shared/model/property';
import {
  call, commonCallbacks, configEntryPoints, end, entryLocals, initCall, modelFile, op, seq, singlePassBody,
  supportSequences, uutContainer, uutLoopBody, whileLoop,
} from './build';

export function buildSequentialModel(path = 'SequentialModel.seq'): SequenceFileDoc {
  const uutArgs: [string, string][] = [['UUT', 'Parameters.UUT'], ['ContinueTesting', 'Parameters.ContinueTesting']];
  return modelFile(path, [
    // Test_UUTs_Execution_Entry_Point_in_the_Sequential_Process_Model.txt, in order.
    seq('Test UUTs', 'ExecutionEntryPoint', {
      locals: entryLocals(1),
      main: [
        initCall(),
        call('Model Plugins – Begin'),
        call('ProcessSetup'),
        call('PreUUTLoop'),
        whileLoop('UUT Loop', 'Locals.ContinueTesting'),
        ...uutLoopBody(),
        end('End UUT Loop'),
        call('PostUUTLoop'),
      ],
      cleanup: [call('ProcessCleanup'), call('Model Plugins – End')],
    }),
    seq('Single Pass', 'ExecutionEntryPoint', {
      locals: entryLocals(1),
      main: [initCall(), call('Model Plugins – Begin'), call('ProcessSetup'), ...singlePassBody()],
      cleanup: [call('ProcessCleanup'), call('Model Plugins – End')],
    }),
    ...configEntryPoints(),
    ...commonCallbacks([call('DoPreUUT', uutArgs)], [call('DoPostUUT', [['UUT', 'Parameters.UUT']])]),
    seq('DoPreUUT', 'Normal', { params: [uutContainer(), bool('ContinueTesting', true)], main: [op('Identify UUT', 'IdentifyUUT')] }),
    seq('DoPostUUT', 'Normal', { params: [uutContainer()], main: [op('Display UUT Status', 'UUTBanner')] }),
    ...supportSequences(),
  ], 'Sequential process model (Test Sequencer).');
}
