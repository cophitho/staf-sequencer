// Tests for visible error reporting when a Custom Model Plug-In (.seq) is unconfigured, missing, or errors.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCustomSeqPlugin } from './custom-plugin';
import type { PluginContext, PluginOutput } from './plugins';

function mockCtx(out: PluginOutput[], overrides: Partial<PluginContext> = {}): PluginContext {
  return {
    executionId: 'E1',
    clientFile: 'client.seq',
    modelType: 'Sequential',
    tempDir: tmpdir(),
    now: () => Date.now(),
    emit: (o) => out.push(o),
    ...overrides,
  };
}

describe('Custom Model Plug-In (.seq) missing/failure warnings', () => {
  it('emits a visible error when no .seq file is configured (once per execution)', async () => {
    const out: PluginOutput[] = [];
    const p = createCustomSeqPlugin({
      id: 'c1', kind: 'customSeq', outputName: 'My Plugin', enabled: true, display: false, newThread: 'no',
      options: { sequenceFile: '' },
    });
    const ctx = mockCtx(out);
    await p.begin?.(ctx);
    await p.uutStart?.(ctx, { serialNumber: 'SN1', startedAt: Date.now() });
    await p.end?.(ctx, 'Passed');

    const errors = out.filter((o) => o.t === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].t === 'error' && errors[0].message).toContain('no .seq file configured');
  });

  it('emits a visible file-not-found error once when the .seq path does not exist', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'staf-cp-'));
    const missing = join(dir, 'DoesNotExist_Plugin.seq');
    rmSync(dir, { recursive: true, force: true });

    const out: PluginOutput[] = [];
    const p = createCustomSeqPlugin({
      id: 'c2', kind: 'customSeq', outputName: 'Missing Plugin', enabled: true, display: false, newThread: 'no',
      options: { sequenceFile: missing },
    });
    const ctx = mockCtx(out, { runSequence: async () => true });
    await p.begin?.(ctx);
    await p.uutStart?.(ctx, { serialNumber: 'SN1', startedAt: Date.now() });
    await p.end?.(ctx, 'Passed');

    const errors = out.filter((o) => o.t === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].t === 'error' && errors[0].message).toContain('file not found');
  });

  it('emits an error when the plug-in sequence throws at runtime', async () => {
    const out: PluginOutput[] = [];
    const p = createCustomSeqPlugin({
      id: 'c3', kind: 'customSeq', outputName: 'Broken Plugin', enabled: true, display: false, newThread: 'no',
      options: { sequenceFile: 'relative_plugin.seq' },
    });
    const ctx = mockCtx(out, {
      runSequence: async () => { throw new Error('Plug-in entry point ended with Error'); },
    });
    await p.begin?.(ctx);
    const errors = out.filter((o) => o.t === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].t === 'error' && errors[0].message).toContain('Plug-in entry point ended with Error');
  });
});
