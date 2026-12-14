import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '0.1.0' }, dialog: {}, shell: {} }));
const { compareVersions, latestReleaseVersion, checkForUpdates } = await import('./updater');

describe('updater', () => {
  it('compares versions', () => {
    expect(compareVersions('0.1.1', '0.1.0')).toBe(1);
    expect(compareVersions('v0.2.0', '0.10.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBe(1);
  });

  it('reads the latest release tag', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ tag_name: 'v0.1.1' }), { status: 200 }));
    await expect(latestReleaseVersion(fetchImpl as unknown as typeof fetch)).resolves.toBe('0.1.1');
    const bad = vi.fn(async () => new Response('{}', { status: 403 }));
    await expect(latestReleaseVersion(bad as unknown as typeof fetch)).rejects.toThrow(/403/);
  });

  it('does nothing in an unpackaged build', async () => {
    await expect(checkForUpdates()).resolves.toMatchObject({ state: 'unsupported' });
  });
});
