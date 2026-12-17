// SeqEditOp: the one edit path (plan Architecture, Task 6). The mouse and the agent both edit only through
// these ops applied to SeqDocStore. Paths address the document:
//   seq: sequence name; group: 'Setup' | 'Main' | 'Cleanup'; step addressed by id.
//   Property targets (PropTarget) say which tree a lookup string is relative to.
import type { PropertyObject, Scalar } from '../model/property';
import type { ModelOption, ModuleCall, SequenceDoc, SequenceKind, StepDoc, StepGroupName, StepSettings, TypeDef } from '../model/doc';

export type PropTarget =
  | { tree: 'fileGlobals' }
  | { tree: 'fileProps' }
  | { tree: 'locals'; seq: string }
  | { tree: 'parameters'; seq: string }
  | { tree: 'seqProps'; seq: string }
  | { tree: 'step'; stepId: string }
  | { tree: 'type'; typeName: string };

export type SeqEditOp =
  | { op: 'setValue'; target: PropTarget; path: string; value: Scalar }
  | { op: 'insertProperty'; target: PropTarget; parentPath: string; prop: PropertyObject; index?: number }
  | { op: 'deleteProperty'; target: PropTarget; path: string }
  | { op: 'renameProperty'; target: PropTarget; path: string; newName: string }
  | { op: 'replaceProperty'; target: PropTarget; path: string; prop: PropertyObject }
  | { op: 'insertSteps'; seq: string; group: StepGroupName; index: number; steps: StepDoc[] }
  | { op: 'deleteSteps'; stepIds: string[] }
  | { op: 'moveSteps'; stepIds: string[]; seq: string; group: StepGroupName; index: number }
  | { op: 'renameStep'; stepId: string; name: string }
  | { op: 'setStepSettings'; stepId: string; settings: Partial<StepSettings> }
  | { op: 'setStepComment'; stepId: string; comment: string }
  | { op: 'setModule'; stepId: string; adapter: string; module?: ModuleCall }
  | { op: 'addSequence'; sequence: SequenceDoc; index?: number }
  | { op: 'deleteSequence'; name: string }
  | { op: 'renameSequence'; name: string; newName: string }
  | { op: 'setSequenceComment'; name: string; comment: string }
  | { op: 'setSequenceKind'; name: string; kind: SequenceKind }
  | { op: 'setModelOption'; option: ModelOption }
  | { op: 'setFileProtection'; protection: 'none' | 'lockedForEdit' | 'lockedForView' }
  | { op: 'addType'; type: TypeDef }
  /** `password` unlocks an edit- or view-protected type; without it a protected type is refused. */
  | { op: 'updateType'; type: TypeDef; password?: string }
  | { op: 'deleteType'; name: string }
  | { op: 'overrideCallback'; name: string; sequence: SequenceDoc };
