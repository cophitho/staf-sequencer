// Synchronization step types (Task 19). Property names and enum values follow NI's step reference
// (NI docs: steps/{lock,rendezvous,queue,notification,wait,...}-step.txt). Operation and lifetime
// values are numbers, as in files.
import { register } from '../catalog';
import { array, bool, num, str } from '../../model/property';
import { defineStepType, exprProp, timeoutProps } from './custom';

/** Lifetime values shared by every Create operation. */
export const LIFETIME = { Sequence: 0, Thread: 1, ObjectRef: 2, Execution: 3 } as const;

export const SYNC_OPS = {
  lock: { Create: 0, Lock: 1, EarlyUnlock: 2, GetStatus: 3 },
  rendezvous: { Create: 0, Rendezvous: 1, GetStatus: 2 },
  queue: { Create: 0, Enqueue: 1, Dequeue: 2, Flush: 3, GetStatus: 4 },
  notification: { Create: 0, Set: 1, Clear: 2, Pulse: 3, Wait: 4, GetStatus: 5 },
  // NI's Semaphore page repeats the Thread Priority values by mistake; these are the operations its edit tab lists.
  semaphore: { Create: 0, Acquire: 1, Release: 2, GetStatus: 3 },
  wait: { TimeInterval: 0, TimeMultiple: 1, Thread: 2, Execution: 3 },
  batchSync: { Enter: 0, Exit: 1 },
  batchSection: { Serial: 1, Parallel: 2, OneThreadOnly: 3 },
  batchSpec: { Create: 0, AddThread: 1, RemoveThread: 2, GetStatus: 3 },
  threadPriority: { Set: 0, Get: 1 },
  cpuAffinity: { GetSystem: 0, GetProcess: 1, SetProcess: 2, GetThread: 3, SetThread: 4 },
} as const;

const common = () => [exprProp('NameOrRefExpr', '""'), exprProp('LifetimeRefExpr'), num('Lifetime', LIFETIME.Sequence), exprProp('AlreadyExistsExpr')];

export const LOCK = defineStepType({
  type: 'Lock', displayName: 'Lock', category: 'Synchronization', editTabs: ['Lock Settings'],
  description: 'Lets only one thread at a time use a resource or run a section of steps.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...common(), ...timeoutProps(), exprProp('NumThreadsWaitingExpr'),
    num('Operation', SYNC_OPS.lock.Lock), num('LockLifetime', LIFETIME.Sequence), bool('CreateIfDoesNotExist', true),
  ],
});

export const RENDEZVOUS = defineStepType({
  type: 'Rendezvous', displayName: 'Rendezvous', category: 'Synchronization', editTabs: ['Rendezvous Settings'],
  description: 'Makes threads wait for each other before they continue past this point.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...common(), ...timeoutProps(), exprProp('RendezvousCountExpr', '2'), exprProp('NumThreadsWaitingExpr'),
    num('Operation', SYNC_OPS.rendezvous.Rendezvous), exprProp('RendezvousCountOutExpr'),
  ],
});

export const QUEUE = defineStepType({
  type: 'Queue', displayName: 'Queue', category: 'Synchronization', editTabs: ['Queue Settings'],
  description: 'Passes data between threads: enqueue blocks when full, dequeue blocks when empty.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...common(), ...timeoutProps(), exprProp('MaxNumElementsExpr', '0'), exprProp('MaxNumElementsOutExpr'),
    exprProp('NumThreadsWaitingEnqueueExpr'), exprProp('NumThreadsWaitingDequeueExpr'),
    num('Operation', SYNC_OPS.queue.Enqueue), exprProp('NumElementsExpr'), exprProp('DataExpr'), bool('ByRef', false),
    num('EnqueueLocation', 1), num('DequeueLocation', 0), num('FullQueueOption', 0), bool('RemoveElement', true), exprProp('WhichQueueExpr'),
  ],
});

export const NOTIFICATION = defineStepType({
  type: 'Notification', displayName: 'Notification', category: 'Synchronization', editTabs: ['Notification Settings'],
  description: 'Notifies waiting threads that an event happened, optionally with data.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...common(), ...timeoutProps(), exprProp('NumThreadsWaitingExpr'),
    num('Operation', SYNC_OPS.notification.Set), exprProp('DataExpr'), bool('ByRef', false), exprProp('WhichNotificationExpr'),
    exprProp('IsSetExpr'), exprProp('IsAutoClearExpr'), bool('AutoClear', false), num('PulseNotifyOpt', 0),
  ],
});

export const WAIT = defineStepType({
  type: 'Wait', displayName: 'Wait', category: 'Synchronization', editTabs: ['Wait Settings'],
  description: 'Waits for a time interval, or for a thread or execution to finish.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...timeoutProps(), exprProp('ThreadRefExpr'), str('SeqCallName'), num('SeqCallStepGroupIdx', 1),
    num('WaitForTarget', SYNC_OPS.wait.TimeInterval), exprProp('TimeExpr', '1'), exprProp('ExecutionRefExpr'), bool('SpecifyBySeqCall', true),
  ],
});

export const BATCH_SYNCHRONIZATION = defineStepType({
  type: 'BatchSynchronization', displayName: 'Batch Synchronization', category: 'Synchronization', editTabs: ['Batch Synchronization Settings'],
  description: 'Starts or ends a section in which the threads of a batch run serially, in parallel, or one thread only.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...timeoutProps(), num('Operation', SYNC_OPS.batchSync.Enter), exprProp('SectionNameExpr', '""'),
    num('SectionType', SYNC_OPS.batchSection.Serial),
  ],
});

export const AUTO_SCHEDULE = defineStepType({
  type: 'AutoSchedule', displayName: 'Auto Schedule', category: 'Synchronization', editTabs: ['Auto Schedule Settings'],
  description: 'Runs each Use Auto Scheduled Resource block inside it once, in the order their resources become free.',
  opensBlock: true, loops: true,
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [bool('TimeoutEnabled', false), exprProp('TimeoutExpression', '60'), bool('TimeoutIsRuntimeError', true), bool('DisplayRuntimeDescription', true)],
});

export const USE_AUTO_SCHEDULED_RESOURCE = defineStepType({
  type: 'UseAutoScheduledResource', displayName: 'Use Auto Scheduled Resource', category: 'Synchronization', editTabs: ['Auto Scheduled Resource Settings'],
  description: 'A block inside Auto Schedule that locks one of its resource alternatives while its steps run.',
  opensBlock: true, loops: true,
  props: () => [array('ResourceExpressions', { kind: 'String' }, [str('[0]', '"Resource"')]), exprProp('SelectedResourceExpression')],
});

export const SEMAPHORE = defineStepType({
  type: 'Semaphore', displayName: 'Semaphore', category: 'Synchronization', editTabs: ['Semaphore Settings'],
  description: 'Limits how many threads use a resource at the same time.',
  result: () => [bool('TimeoutOccurred', false)],
  props: () => [
    ...common(), bool('AutoRelease', false), ...timeoutProps(), exprProp('InitialCountExpr', '1'), exprProp('NumThreadsWaitingExpr'),
    num('Operation', SYNC_OPS.semaphore.Acquire), exprProp('InitialCountOutExpr'), num('AcquireLifetime', LIFETIME.Sequence), exprProp('CurrentCountExpr'),
  ],
});

export const BATCH_SPECIFICATION = defineStepType({
  type: 'BatchSpecification', displayName: 'Batch Specification', category: 'Synchronization', editTabs: ['Batch Settings'],
  description: 'Defines a group of threads that Batch Synchronization steps coordinate.',
  props: () => [
    ...common(), num('Operation', SYNC_OPS.batchSpec.Create), exprProp('ThreadRefExpr'), exprProp('OrderNumExpr', '0'),
    exprProp('NumThreadsWaitingExpr'), exprProp('NumThreadsInBatchExpr'), exprProp('DefaultBatchSyncExpr', '0'), exprProp('DefaultBatchSyncOutExpr'),
  ],
});

export const THREAD_PRIORITY = defineStepType({
  type: 'ThreadPriority', displayName: 'Thread Priority', category: 'Synchronization', editTabs: ['Thread Priority Settings'],
  description: 'Sets or gets the priority of the current thread. Recorded; Node threads have no OS priority control.',
  props: () => [num('Operation', SYNC_OPS.threadPriority.Set), exprProp('SetPriorityExpr', '0'), exprProp('GetPriorityExpr')],
});

export const CPU_AFFINITY = defineStepType({
  type: 'CPUAffinity', displayName: 'CPU Affinity', category: 'Synchronization', editTabs: ['CPU Affinity Settings'],
  description: 'Gets or sets which CPUs the process or thread may run on (a bit mask). Set is recorded where the OS gives no control.',
  props: () => [num('Operation', SYNC_OPS.cpuAffinity.GetSystem), exprProp('Expr')],
});

export const SYNC_TYPES = [
  LOCK, RENDEZVOUS, QUEUE, NOTIFICATION, WAIT, BATCH_SYNCHRONIZATION, AUTO_SCHEDULE, USE_AUTO_SCHEDULED_RESOURCE,
  SEMAPHORE, BATCH_SPECIFICATION, THREAD_PRIORITY, CPU_AFFINITY,
];
register(...SYNC_TYPES);
