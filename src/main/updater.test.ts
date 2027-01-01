import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false, getVersion: () => '0.5.0' }, dialog: {}, shell: { openExternal: vi.fn() } }));
const {
  compareVersions,
  fetchLatestGitHubRelease,
  latestReleaseVersion,
  getUpdateStatus,
  checkForUpdates,
  resolveAutoUpdater,
  UPDATE_POLICY,
  shouldOfferDownload,
} = await import('./updater');

describe('updater', () => {
  it('compares versions', () => {
    expect(compareVersions('0.1.1', '0.1.0')).toBe(1);
    expect(compareVersions('v0.2.0', '0.10.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.0-beta.1')).toBe(1);
  });

  it('reads the latest release tag and metadata', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      tag_name: 'v0.5.0',
      name: 'STAF Sequencer v0.5.0',
      body: '## Highlights\n- Feature Calls\n- Plug-In Studio',
      html_url: 'https://github.com/cophitho/staf-sequencer/releases/tag/v0.5.0',
      published_at: '2026-12-31T10:00:00Z',
    }), { status: 200 }));
    await expect(latestReleaseVersion(fetchImpl as unknown as typeof fetch)).resolves.toBe('0.5.0');
    const info = await fetchLatestGitHubRelease(fetchImpl as unknown as typeof fetch);
    expect(info.name).toBe('STAF Sequencer v0.5.0');
    expect(info.body).toContain('Feature Calls');
    expect(info.url).toContain('releases/tag/v0.5.0');
    const bad = vi.fn(async () => new Response('{}', { status: 403 }));
    await expect(latestReleaseVersion(bad as unknown as typeof fetch)).rejects.toThrow(/403/);
  });

  it('never downloads or installs without a click (fork hardening)', () => {
    expect(UPDATE_POLICY).toEqual({ autoDownload: false, autoInstallOnAppQuit: false });
    const offered = new Set<string>();
    expect(shouldOfferDownload({ manual: false, latest: '0.6.0', current: '0.5.0', offered })).toBe(true);
    offered.add('0.6.0');
    expect(shouldOfferDownload({ manual: false, latest: '0.6.0', current: '0.5.0', offered })).toBe(false);
    expect(shouldOfferDownload({ manual: true, latest: '0.6.0', current: '0.5.0', offered })).toBe(true);
    expect(shouldOfferDownload({ manual: true, latest: '0.5.0', current: '0.5.0', offered })).toBe(false);
  });

  it('exposes update status and returns unsupported in unpackaged builds', async () => {
    const snap = getUpdateStatus();
    expect(snap.currentVersion).toBe('0.5.0');
    expect(snap.isPackaged).toBe(false);
    expect(snap.canSelfUpdate).toBe(false);
    await expect(checkForUpdates()).resolves.toMatchObject({ state: 'unsupported' });
  });

  it('resolves autoUpdater from both named ESM exports and CJS default wrappers', () => {
    const fake = { checkForUpdates: vi.fn() };
    expect(resolveAutoUpdater({ autoUpdater: fake })).toBe(fake);
    expect(resolveAutoUpdater({ default: { autoUpdater: fake } })).toBe(fake);
    expect(() => resolveAutoUpdater({})).toThrow(/autoUpdater/);
    expect(() => resolveAutoUpdater(undefined)).toThrow(/autoUpdater/);
  });
});
