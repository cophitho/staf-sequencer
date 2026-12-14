import { _electron as electron, expect, test } from '@playwright/test';
import pkg from '../package.json';

test('opens one secure window titled Test Sequencer', async () => {
  const app = await electron.launch({ args: ['.'], env: { ...process.env, SQ_USER_DATA: `${__dirname}/../test-results/userdata-smoke` } });
  const win = await app.firstWindow();
  expect(await win.title()).toContain('Test Sequencer');
  expect(await win.evaluate(() => window.sq.app.version())).toBe(pkg.version);
  expect(await win.evaluate(() => typeof (window as any).require)).toBe('undefined');
  const prefs = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences());
  expect(prefs).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true });
  await app.close();
});
