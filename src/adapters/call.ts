// The entry points the engine uses (Task 24 wires these): StepExec.callModule delegates to callModule, Abort calls
// abortAll, and the end of an execution calls releaseExecution. Kept apart from index.ts so index stays a plain list.
import type { ExecutionId, StepExec } from '../engine/contracts';
import { abortExecution, endExecution, runModuleCall, unloadAfterSequence } from './framework';
import { adapters, getAdapter } from './index';
import { unsupportedAdapter } from './unsupported';

/** Runs the step's module call through its adapter; unknown adapter ids get the plan A4 error. */
export function callModule(sx: StepExec) {
  return runModuleCall(sx, (id) => getAdapter(id) ?? unsupportedAdapter(id));
}

/** Abort: kill every host serving the execution, now. */
export function abortAll(executionId: ExecutionId): void {
  abortExecution(executionId, adapters);
}

/** The execution finished: release its modules and the hosts it owned. */
export function releaseExecution(executionId: ExecutionId): Promise<void> {
  return endExecution(executionId, adapters);
}

/** A sequence call returned: unload modules marked "Unload after sequence executes". */
export function sequenceReturned(executionId: ExecutionId, threadId: number): Promise<void> {
  return unloadAfterSequence(executionId, threadId);
}
