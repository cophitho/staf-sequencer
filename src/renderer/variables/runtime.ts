// Run-mode hook for the Variables pane. The run lane registers a provider while an execution is shown; the
// pane then lists the execution's live values and edits them only while that execution is paused.
import { create } from 'zustand';
import type { PropertyObject, Scalar } from '../../shared/model/property';

export interface VariablesRuntime {
  /** Label shown in the pane title, e.g. "Execution 2 - MainSequence". */
  label: string;
  /** True while the execution is suspended at a breakpoint or step. */
  paused: boolean;
  /** Live roots of the selected call-stack frame: Locals, Parameters, FileGlobals, StationGlobals, RunState. */
  roots: { key: string; prop: PropertyObject }[];
  /** Writes a value in the paused execution (lookup like "Locals.Count"). Rejects when not paused. */
  setValue(lookup: string, value: Scalar): Promise<void>;
}

export const useVariablesRuntime = create<{ runtime: VariablesRuntime | null }>(() => ({ runtime: null }));

/** Called by the run lane; pass null when the execution view closes. Call again whenever values change. */
export function setVariablesRuntime(runtime: VariablesRuntime | null): void {
  useVariablesRuntime.setState({ runtime });
}
