// Every StepBehavior, by family. Append one import and spread per family.
import type { StepBehavior } from '../contracts';
import { testBehaviors } from './tests';
import { actionBehaviors } from './actions';
import { syncBehaviors } from './sync';
import { databaseBehaviors } from './database';
import { dataStreamBehaviors } from './datastreams';
import { propertyLoaderBehaviors } from './propertyloader';
import { instrumentBehaviors } from './instruments';
import { daqBehaviors } from './daq';
import { automotiveBehaviors } from './automotive';
import { switchingBehaviors } from './switching';
import { flowBehaviors } from './flow';
import { coreBehaviors } from './core';

export const stepBehaviors: StepBehavior[] = [
  // ---- families (append below) ----
  ...testBehaviors,
  ...actionBehaviors,
  ...syncBehaviors,
  ...databaseBehaviors,
  ...dataStreamBehaviors,
  ...propertyLoaderBehaviors,
  ...instrumentBehaviors,
  ...daqBehaviors,
  ...automotiveBehaviors,
  ...switchingBehaviors,
  ...flowBehaviors,
  ...coreBehaviors,
];
