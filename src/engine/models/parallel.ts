// The Parallel process model (Parallel_Process_Model.txt): a controlling execution starts one execution per
// test socket; each socket runs its own UUT loop, so sockets start and stop independently.
import type { SequenceFileDoc } from '../../shared/model/doc';
import { bool } from '../../shared/model/property';
import {
  call, commonCallbacks, configEntryPoints, end, entryLocals, initCall, modelFile, op, seq, singlePassBody,
  supportSequences, uutContainer, uutLoopBody, whileLoop,
} from './build';

export const PARALLEL_SOCKET_TEST_UUTS = 'Test UUTs - Test Socket Entry Point';
export const PARALLEL_SOCKET_SINGLE_PASS = 'Single Pass - Test Socket Entry Point';

export function buildParallelModel(path = 'ParallelModel.seq'): SequenceFileDoc {
  const uutArgs: [string, string][] = [['UUT', 'Parameters.UUT'], ['ContinueTesting', 'Parameters.ContinueTesting']];
  const controller = (name: string, socketEntry: string) => seq(name, 'ExecutionEntryPoint', {
    locals: entryLocals(2),
    // Test_UUTs_Execution_Entry_Point_in_the_Parallel_Process_Model.txt, in order.
    main: [
      initCall(),
      call('Model Plugins – Begin'),
      call('ProcessSetup'),
      call('Run UUT Info Dialog'),
      op('Create Test Socket Executions', 'CreateSocketExecutions', { entry: socketEntry }),
      call('ProcessDialogRequests'),
      op('Wait For Test Sockets', 'WaitForSockets'),
    ],
    cleanup: [call('ProcessCleanup'), call('Model Plugins – End')],
  });
  return modelFile(path, [
    controller('Test UUTs', PARALLEL_SOCKET_TEST_UUTS),
    controller('Single Pass', PARALLEL_SOCKET_SINGLE_PASS),
    // Hidden socket entry points (Test_UUTs_–_Test_Socket_Entry_Point...Parallel...txt).
    seq(PARALLEL_SOCKET_TEST_UUTS, 'ExecutionEntryPoint', {
      hidden: true,
      locals: entryLocals(2),
      main: [
        initCall(),
        call('Model Plugins – Begin'),
        call('PreUUTLoop'),
        whileLoop('UUT Loop', 'Locals.ContinueTesting'),
        ...uutLoopBody(),
        end('End UUT Loop'),
        call('PostUUTLoop'),
      ],
      cleanup: [call('Model Plugins – End')],
    }),
    seq(PARALLEL_SOCKET_SINGLE_PASS, 'ExecutionEntryPoint', {
      hidden: true,
      locals: entryLocals(2),
      main: [initCall(), call('Model Plugins – Begin'), ...singlePassBody()],
      cleanup: [call('Model Plugins – End')],
    }),
    ...configEntryPoints(),
    ...commonCallbacks([call('DoPreUUT', uutArgs)], [call('DoPostUUT', [['UUT', 'Parameters.UUT']])]),
    seq('DoPreUUT', 'Normal', { params: [uutContainer(), bool('ContinueTesting', true)], main: [op('Identify UUT', 'IdentifyUUT')] }),
    seq('DoPostUUT', 'Normal', { params: [uutContainer()], main: [op('Display UUT Status', 'UUTBanner')] }),
    seq('Run UUT Info Dialog', 'Normal', { main: [op('UUT Info Dialog Thread', 'Noop')] }),
    seq('ProcessDialogRequests', 'Normal', { main: [op('Process Dialog Requests', 'Noop')] }),
    seq('Initialize TestSocket', 'Normal', { comment: 'Initializes per-socket state before the socket UUT loop runs.', main: [op('Initialize Socket', 'Noop')] }),
    seq('Tile Execution Windows', 'Normal', { comment: 'Tiles socket execution views in operator/editor UI.', main: [op('Tile Windows', 'Noop')] }),
    seq('Monitor Threads', 'Normal', { comment: 'Monitors active parallel socket threads.', main: [op('Monitor Socket Threads', 'Noop')] }),
    ...supportSequences(),
  ], 'Parallel process model (STAF Sequencer).');
}
