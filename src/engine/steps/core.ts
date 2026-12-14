// Core step behaviours (engine lane): Action and Sequence Call call their module (the executor maps the
// parameters and, for Sequence Call, runs the subsequence and takes its status); Statement's expression is
// its Post-Expression (action 19); Label does nothing.
import type { StepBehavior } from '../contracts';

export const coreBehaviors: StepBehavior[] = [
  { type: 'Action', run: async (sx) => { await sx.callModule(); } },
  { type: 'SequenceCall', run: async (sx) => { await sx.callModule(); } },
  { type: 'Statement', run: (sx) => sx.setStatus('Done') },
  { type: 'Label', run: (sx) => sx.setStatus('Done') },
];
