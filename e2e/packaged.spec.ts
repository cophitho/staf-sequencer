// Task 68: launch the packaged app (not the dev build) and check it opens its window.
// Build first: npx electron-vite build && CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder
//   --config electron-builder.config.cjs --mac dmg --arm64     (or --win / --linux --dir)
// Skips when no packaged app exists for this platform. SQ_PACKAGED_APP=<executable> overrides the search.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';

const repo = path.resolve(__dirname, '..');

function packagedExecutable(): string | null {
  if (process.env.SQ_PACKAGED_APP) return process.env.SQ_PACKAGED_APP;
  const dist = path.join(repo, 'dist');
  const candidates =
    process.platform === 'darwin'
      ? [`mac-${process.arch}`, 'mac', 'mac-universal'].map((d) =>
          path.join(dist, d, 'Test Sequencer.app', 'Contents', 'MacOS', 'Test Sequencer'),
        )
      : process.platform === 'win32'
        ? [path.join(dist, 'win-unpacked', 'Test Sequencer.exe')]
        : [path.join(dist, 'linux-unpacked', 'test-sequencer')];
  return candidates.find((c) => existsSync(c)) ?? null;
}

const exe = packagedExecutable();

test.skip(!exe, 'no packaged app in dist/ for this platform; build it first');

test('packaged app opens one window titled Test Sequencer', async () => {
  const app = await electron.launch({
    executablePath: exe!,
    env: { ...process.env, SQ_USER_DATA: path.join(repo, 'test-results', 'userdata-packaged') },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForLoadState('domcontentloaded');
    expect(await win.title()).toContain('Test Sequencer');
    expect(await app.evaluate(({ app: a }) => a.isPackaged)).toBe(true);
    // The renderer must come from app.asar, not the source tree.
    expect(win.url()).toContain('app.asar');
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  } finally {
    await app.close();
  }
});
