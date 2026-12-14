// Every Adapter, by id. Append one import and one entry per adapter.
import type { Adapter } from '../engine/contracts';
import { pythonAdapter } from './python';
import { unsupportedAdapters } from './unsupported';
import { dotnetAdapter } from './dotnet';
import { cviAdapter, dllAdapter } from './native';
import { comAdapter } from './com';
import { labflowAdapter, labviewAdapter } from './labflow';
import { scpiAdapter } from './scpi';
import { executableAdapter } from './exec';

export const adapters: Adapter[] = [
  // ---- adapters (append below) ----
  pythonAdapter,
  ...unsupportedAdapters,
  dotnetAdapter,
  dllAdapter,
  cviAdapter,
  comAdapter,
  labviewAdapter,
  labflowAdapter,
  scpiAdapter,
  executableAdapter,
];

export function getAdapter(id: string): Adapter | undefined {
  return adapters.find((a) => a.id === id);
}
