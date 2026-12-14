// The step type map. Family files import register() from here (not from registry.ts, to avoid an import cycle).
import type { StepTypeInfo } from './contracts';

const types = new Map<string, StepTypeInfo>();

export function register(...infos: StepTypeInfo[]): void {
  for (const i of infos) types.set(i.type, i);
}
export function getStepType(type: string): StepTypeInfo | undefined {
  return types.get(type);
}
export function stepTypes(): StepTypeInfo[] {
  return [...types.values()];
}
