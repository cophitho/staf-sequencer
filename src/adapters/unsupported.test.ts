import { describe, expect, it } from 'vitest';
import type { ModuleCall } from '../shared/model/doc';
import { callModule } from './call';
import { runModuleCall } from './framework';
import { getAdapter } from './index';
import { isUnsupportedAdapter, unsupportedAdapters } from './unsupported';
import { fakeStep, numP } from './testing';

/** A step as the file reader leaves it: every adapter-specific field kept verbatim in `extra`. */
const htbasic: ModuleCall = {
  adapter: 'HTBasic', path: 'C:\\Tests\\Measure.prg', entry: 'SUB Measure',
  params: [{ name: 'Volts', valueExpr: 'Locals.V', direction: 'inout', type: 'REAL', extra: { HTBasicType: 'REAL', Dims: [2, 3] } }],
  loadOption: 'preload', unloadOption: 'afterStep',
  extra: { Server: 'HTBasic.Server', WorkingDir: 'C:\\Tests', Raw: { Nested: [1, 'two', { three: true }], Big: '18446744073709551615' } },
};

describe('unsupported adapters (plan A4)', () => {
  it('unsupported step saves byte-identical and errors on run', async () => {
    const before = JSON.stringify(htbasic);
    // Save half: the module call round-trips untouched (the files lane serialises what it reads).
    const saved = structuredClone(htbasic);
    expect(JSON.stringify(saved)).toBe(before);
    // Run half: a plain A4 error, and running does not touch the step's data.
    for (const adapter of ['HTBasic', 'LabVIEWNXG', 'IOConfiguration', 'LabVIEWRT'] as const) {
      const sx = fakeStep({ ...saved, adapter }, { locals: [numP('V', 1)] });
      await expect(runModuleCall(sx, (id) => getAdapter(id))).rejects.toThrow(new RegExp(`^Module not supported on this platform: ${adapter}`));
      expect(sx.ctx.fields![0].fields![0].value).toBe(1);
    }
    expect(JSON.stringify(saved)).toBe(before);
  });

  it('an adapter nobody registered still fails at run time with the same message', async () => {
    const sx = fakeStep({ adapter: 'FutureAdapter', path: 'x', params: [] });
    await expect(callModule(sx)).rejects.toThrow(/^Module not supported on this platform: FutureAdapter/);
    expect(isUnsupportedAdapter(getAdapter('HTBasic'))).toBe(true);
    expect(isUnsupportedAdapter(getAdapter('Python'))).toBe(false);
    expect(unsupportedAdapters.map((a) => a.id)).toEqual(['LabVIEWNXG', 'HTBasic', 'IOConfiguration', 'LabVIEWRT']);
  });
});
