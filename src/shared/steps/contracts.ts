// Step type catalog contracts (Task 15). Each step family registers its types from its own file in
// src/shared/steps/builtins/<family>.ts; registry.ts imports them all. Behaviours (what a step does at run
// time) live in the engine side: src/engine/steps/<family>.ts exporting StepBehavior[].
import type { StepDoc } from '../model/doc';

export type PaletteCategory =
  | 'Tests' | 'Actions' | 'Flow Control' | 'Synchronization' | 'Database' | 'Data Streams' | 'Instruments' | 'DAQ' | 'Automotive (CAN / UDS / XCP)' | 'Feature Calls'
  | 'Sequence Call' | 'Message Popup' | 'Call Executable' | 'Property Loader' | 'FTP Files' | 'Statement' | 'Label'
  | 'Additional Results' | 'Switching' | 'LabVIEW Utility' | 'IO Configuration' | 'Custom';

export type FlowKind =
  | 'If' | 'ElseIf' | 'Else' | 'For' | 'ForEach' | 'While' | 'DoWhile' | 'Break' | 'Continue'
  | 'Select' | 'Case' | 'Goto' | 'End';

/**
 * Flow-control property names (Step.<name>), shared by the engine, file readers/writers, the editor and the agent:
 *   If, ElseIf, While, DoWhile: ConditionExpr
 *   For: InitializationExpr, ConditionExpr, IncrementExpr; or NumLoops + LoopVariable when UseCustomLoop is false
 *   ForEach: ArrayExpr, IterationVariable (lookup), OffsetVariable (lookup)
 *   Select: ItemExpr;  Case: ItemExpr, IsDefault (Boolean)
 *   Goto: Target (step id);  End: nothing
 */
export const FLOW_PROPS = {
  condition: 'ConditionExpr',
  init: 'InitializationExpr',
  increment: 'IncrementExpr',
  useCustomLoop: 'UseCustomLoop',
  numLoops: 'NumLoops',
  loopVariable: 'LoopVariable',
  arrayExpr: 'ArrayExpr',
  iterationVariable: 'IterationVariable',
  offsetVariable: 'OffsetVariable',
  item: 'ItemExpr',
  isDefault: 'IsDefault',
  target: 'Target',
} as const;

export interface StepTypeInfo {
  /** Name as in files, e.g. "NumericLimitTest". */
  type: string;
  /** Name shown in the Insertion Palette, e.g. "Numeric Limit Test". */
  displayName: string;
  category: PaletteCategory;
  /** Whether the step calls a code module ("Tests" and "Action" do; flow control does not). */
  usesModule: boolean;
  /** Fixed adapter, e.g. 'Sequence' for Sequence Call. */
  fixedAdapter?: string;
  flow?: FlowKind;
  /** Opens a block that an End step closes (If, For, ForEach, While, DoWhile, Select, Case). */
  opensBlock?: boolean;
  /** Edit tabs shown in Step Settings for this type, beside the common Properties panels. */
  editTabs: string[];
  description: string;
  /** Builds a new step of this type with its default instance props and settings. */
  create(name?: string): StepDoc;
  /** True when NI defines this type but we only load, keep and flag it (plan A4). */
  unsupported?: boolean;
  /**
   * Block opener whose matching End jumps back to it (Sweep Loop, Stream Loop, Auto Schedule). The engine
   * drives it through StepBehavior.loop (src/engine/contracts.ts LoopBehavior). Steps lane.
   */
  loops?: boolean;
  /** Why the type is unsupported here, shown in the run-time error. */
  unsupportedReason?: string;
}
