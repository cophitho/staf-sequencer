// Adapters we load and keep but never run (plan A4 and Task 38): LabVIEW NXG, HTBasic, the IO Configuration steps
// and the LabVIEW RT utilities, plus any adapter id we do not know. The step keeps its ModuleCall untouched (the
// files lane re-emits it byte for byte), the editor shows a flag, and running it raises the A4 run-time error.
import { AdapterError, type Adapter } from '../engine/contracts';
import { notSupportedMessage } from './framework';

/** Adapter ids TestStand files may name that only NI products can run, with the reason the flag tooltip shows. */
export const NI_ONLY_ADAPTERS: Record<string, string> = {
  LabVIEWNXG: 'LabVIEW NXG code modules need LabVIEW NXG, which Test Sequencer cannot host.',
  HTBasic: 'HTBasic subroutines need the HTBasic server.',
  IOConfiguration: 'IO Configuration steps need NI device configuration.',
  LabVIEWRT: 'LabVIEW RT utility steps need a LabVIEW Real-Time target.',
  SwitchExecutive: 'Switch Executive routes need NI Switch Executive.',
  CheckRemoteSystemStatus: 'Check Remote System Status needs LabVIEW Real-Time.',
  DeployLibrary: 'Deploy Library needs LabVIEW Real-Time.',
};

const cache = new Map<string, Adapter>();

/** An adapter that never runs. `detail` goes in the flag tooltip; the run-time error is exactly plan A4's. */
export function unsupportedAdapter(id: string, displayName = id, detail = NI_ONLY_ADAPTERS[id]): Adapter {
  const hit = cache.get(id);
  if (hit) return hit;
  const a: Adapter & { detail?: string; unsupported: true } = {
    id,
    displayName,
    detail,
    unsupported: true,
    unsupportedReason: () => notSupportedMessage(id),
    async call() {
      throw new AdapterError(notSupportedMessage(id), -17001);
    },
  };
  cache.set(id, a);
  return a;
}

/** True for adapters that load and save but never run. The editor uses it for the flag icon. */
export function isUnsupportedAdapter(a: Adapter | undefined): boolean {
  return !!a && (a as { unsupported?: boolean }).unsupported === true;
}

export const unsupportedAdapters: Adapter[] = [
  unsupportedAdapter('LabVIEWNXG', 'LabVIEW NXG'),
  unsupportedAdapter('HTBasic', 'HTBasic'),
  unsupportedAdapter('IOConfiguration', 'IO Configuration'),
  unsupportedAdapter('LabVIEWRT', 'LabVIEW RT utilities'),
];
