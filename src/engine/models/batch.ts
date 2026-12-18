// The Batch process model (Batch_Process_Model.txt): a controlling execution and one execution per socket,
// meeting at the documented synchronization points (Initialize, GetUUTSerialNumber, ReadyToRun,
// PostMainSequence, ReAddToBatch, AfterPostUUT). Steps with batch synchronization run once per batch,
// serially or in parallel across the sockets of the batch.
import type { SequenceFileDoc } from '../../shared/model/doc';
import { bool } from '../../shared/model/property';
import {
  breakStep, call, callback, commonCallbacks, configEntryPoints, end, entryLocals, ifStep, initCall, modelFile, op, seq,
  singlePassBody, supportSequences, uutContainer, whileLoop,
} from './build';

export const BATCH_SOCKET_TEST_UUTS = 'Test UUTs - Test Socket Entry Point';
export const BATCH_SOCKET_SINGLE_PASS = 'Single Pass - Test Socket Entry Point';

const wait = (point: string) => op(`Wait For Test Sockets (${point})`, 'Batch.WaitForTestSockets', { point });
const allow = (point: string) => op(`Allow Test Sockets To Continue (${point})`, 'Batch.AllowTestSocketsToContinue', { point });
const sync = (point: string, nowait = false) => op(`Sync With Controller (${point})`, 'Batch.SyncWithController', { point, nowait });

export function buildBatchModel(path = 'BatchModel.seq'): SequenceFileDoc {
  return modelFile(path, [
    // Test_UUTs_Execution_Entry_Point_in_the_Batch_Process_Model.txt, in order.
    seq('Test UUTs', 'ExecutionEntryPoint', {
      locals: entryLocals(2),
      main: [
        initCall(),
        op('Initialize ModelData', 'Batch.InitializeModelData'),
        call('Model Plugins – Begin'),
        call('ProcessSetup'),
        call('PreBatchLoop'),
        op('Create Test Socket Executions', 'CreateSocketExecutions', { entry: BATCH_SOCKET_TEST_UUTS }),
        call('Run Batch Info Dialog'),
        wait('Initialize'),
        op('Add TestSocket Threads to Batch', 'Batch.AddThreadsToBatch'),
        allow('Initialize'),
        whileLoop('Batch Loop', 'Locals.ContinueTesting'),
        wait('GetUUTSerialNumber'),
        call('PreBatch', [['ContinueTesting', 'Locals.ContinueTesting']]),
        call('Model Plugins – Pre Batch', [['ContinueTesting', 'Locals.ContinueTesting']]),
        op('Set Test Socket ContinueTesting', 'Batch.SetContinueTesting'),
        op('Add TestSocket Threads to Batch', 'Batch.AddThreadsToBatch'),
        allow('GetUUTSerialNumber'),
        ifStep('No More UUTs', '!Locals.ContinueTesting'),
        breakStep('Leave Batch Loop'),
        end(),
        call('Model Plugins – Batch Start'),
        wait('ReadyToRun'),
        op('Tile Execution Windows', 'Noop'),
        allow('ReadyToRun'),
        wait('PostMainSequence'),
        call('Model Plugins – Batch Done'),
        wait('ReAddToBatch'),
        op('Add TestSocket Threads to Batch', 'Batch.AddThreadsToBatch'),
        allow('ReAddToBatch'),
        wait('AfterPostUUT'),
        call('Model Plugins – Post Batch'),
        call('PostBatch'),
        allow('AfterPostUUT'),
        end('End Batch Loop'),
        op('Wait For Test Sockets To Complete', 'WaitForSockets'),
        call('PostBatchLoop'),
      ],
      cleanup: [call('ProcessCleanup'), call('Model Plugins – End')],
    }),
    seq('Single Pass', 'ExecutionEntryPoint', {
      locals: entryLocals(2),
      main: [
        initCall(),
        op('Initialize ModelData', 'Batch.InitializeModelData'),
        call('Model Plugins – Begin'),
        call('ProcessSetup'),
        op('Create Test Socket Executions', 'CreateSocketExecutions', { entry: BATCH_SOCKET_SINGLE_PASS }),
        op('Add TestSocket Threads to Batch', 'Batch.AddThreadsToBatch'),
        op('Wait For Test Sockets To Complete', 'WaitForSockets'),
      ],
      cleanup: [call('ProcessCleanup'), call('Model Plugins – End')],
    }),
    // Test_UUTs_–_Test_Socket_Entry_Point...Batch...txt, in order.
    seq(BATCH_SOCKET_TEST_UUTS, 'ExecutionEntryPoint', {
      hidden: true,
      locals: entryLocals(2),
      main: [
        initCall(),
        sync('Initialize'),
        call('Model Plugins – Begin'),
        call('PreUUTLoop'),
        whileLoop('UUT Loop', 'Locals.ContinueTesting'),
        op('Sync With Controller At Restart (GetUUTSerialNumber)', 'Batch.SyncWithControllerAtRestart', { point: 'GetUUTSerialNumber' }),
        ifStep('No More UUTs', '!Locals.ContinueTesting'),
        breakStep('Leave UUT Loop'),
        end(),
        call('PreUUT', [['UUT', 'Locals.UUT'], ['ContinueTesting', 'Locals.ContinueTesting']]),
        call('Model Plugins – Pre UUT', [['UUT', 'Locals.UUT'], ['ContinueTesting', 'Locals.ContinueTesting']]),
        ifStep('No More UUTs', '!Locals.ContinueTesting'),
        breakStep('Leave UUT Loop'),
        end(),
        call('PreMainSequence'),
        call('Model Plugins – UUT Start', [['UUT', 'Locals.UUT']]),
        sync('ReadyToRun'),
        call('MainSequence', [], true),
        op('Remove Thread From Batch', 'Batch.RemoveFromBatch'),
        sync('PostMainSequence', true),
        call('PostMainSequence'),
        call('Model Plugins – UUT Done', [['UUT', 'Locals.UUT']]),
        call('Model Plugins – Post UUT', [['UUT', 'Locals.UUT']]),
        sync('ReAddToBatch'),
        call('PostUUT', [['UUT', 'Locals.UUT']]),
        sync('AfterPostUUT'),
        end('End UUT Loop'),
        call('PostUUTLoop'),
      ],
      cleanup: [op('Leave Batch', 'Batch.SocketDone'), call('Model Plugins – End')],
    }),
    seq(BATCH_SOCKET_SINGLE_PASS, 'ExecutionEntryPoint', {
      hidden: true,
      locals: entryLocals(2),
      main: [initCall(), call('Model Plugins – Begin'), ...singlePassBody()],
      cleanup: [op('Leave Batch', 'Batch.SocketDone'), call('Model Plugins – End')],
    }),
    ...configEntryPoints(),
    // PreUUT in the Batch model reads the serial number the PreBatch dialog collected.
    ...commonCallbacks(
      [call('DoPreUUT', [['UUT', 'Parameters.UUT'], ['ContinueTesting', 'Parameters.ContinueTesting']])],
      [call('DoPostUUT', [['UUT', 'Parameters.UUT']])],
    ),
    callback('PreBatch', [bool('ContinueTesting', true)], [call('DoPreBatch', [['ContinueTesting', 'Parameters.ContinueTesting']])]),
    callback('PostBatch', [], [call('DoPostBatch')]),
    callback('PreBatchLoop'),
    callback('PostBatchLoop'),
    callback('BatchReport'),
    callback('ModifyBatchReportHeader'),
    callback('ModifyBatchReportEntry'),
    callback('ModifyBatchReportFooter'),
    seq('DoPreUUT', 'Normal', { params: [uutContainer(), bool('ContinueTesting', true)], main: [op('Socket UUT', 'Batch.SocketUUT')] }),
    seq('DoPostUUT', 'Normal', { params: [uutContainer()], main: [] }),
    seq('DoPreBatch', 'Normal', { params: [bool('ContinueTesting', true)], main: [op('Batch UUT Info', 'Batch.BatchInfoDialog')] }),
    seq('DoPostBatch', 'Normal', { main: [op('Display Batch Status', 'Batch.Banner')] }),
    seq('Run Batch Info Dialog', 'Normal', { main: [op('Batch Info Dialog Thread', 'Noop')] }),
    ...supportSequences(),
  ], 'Batch process model (STAF Sequencer).');
}
