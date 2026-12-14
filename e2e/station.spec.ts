// Operator interfaces (Task 54): the Full OI run loop on the Simulated engine, small-window rules, and
// screenshots at 1920, 1280, 800 and 480 px into e2e/screenshots/.
// Build first: npx electron-vite build. Launched with --oi, so main opens the Operator Station only.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { newStep } from '../src/shared/model/factory';

const shots = join(__dirname, 'screenshots');

async function launch(name: string, kind: 'full' | 'simple' = 'full', engine: 'simulated' | 'host' = 'simulated'): Promise<{ app: ElectronApplication; win: Page; errors: string[] }> {
  const dir = join(__dirname, '..', 'test-results', `station-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const app = await electron.launch({ args: ['.', kind === 'simple' ? '--oi=simple' : '--oi'], env: { ...process.env, SQ_USER_DATA: dir, ...(engine === 'simulated' ? { SQ_STATION_ENGINE: 'simulated' } : {}) } });
  const win = await app.firstWindow();
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector(kind === 'simple' ? '[data-testid="oi-simple"]' : '[data-testid="oi-full"]');
  return { app, win, errors };
}

async function size(app: ElectronApplication, w: number, h: number) {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(320, 320);
    win.setContentSize(cw, ch);
  }, [w, h] as const);
}

async function login(win: Page) {
  if (await win.locator('[data-testid="logout"]').isVisible()) return;
  if (!(await win.locator('sq-login[open]').count())) await win.click('[data-testid="login"]');
  await win.fill('sq-login input[name="user"]', 'administrator');
  await win.fill('sq-login input[name="password"]', '');
  await win.click('sq-login button[type="submit"]');
  await expect(win.locator('[data-testid="logout"]')).toBeVisible();
}

/** A sequence file with Setup, Main and Cleanup steps, made through the doc API (no file dialog). */
async function makeFile(win: Page, actionsOnly = false) {
  const steps = actionsOnly ? {
    setup: [newStep('Action', 'Power On')],
    main: [newStep('Action', 'Configure DUT'), newStep('Action', 'Apply Load'), newStep('Action', 'Release Load')],
    cleanup: [newStep('Action', 'Power Off')],
  } : {
    setup: [newStep('Action', 'Power On')],
    main: [newStep('NumericLimitTest', 'Measure 3V3 Rail'), newStep('PassFailTest', 'Self Test'), newStep('NumericLimitTest', 'Measure Current')],
    cleanup: [newStep('Action', 'Power Off')],
  };
  await win.evaluate(async (s) => {
    const info = await window.sq.doc.create();
    const ops = (['Setup', 'Main', 'Cleanup'] as const).map((group) => ({ op: 'insertSteps', seq: 'MainSequence', group, index: 0, steps: s[group.toLowerCase() as 'setup'] }));
    await window.sq.doc.apply(info.docId, ops as never, 'Add steps');
  }, steps);
  await expect(win.locator('sq-sequence-view [data-step-id]')).toHaveCount(5);
}

async function answerSerial(win: Page, serial: string) {
  const prompt = win.locator('[data-testid="serial-prompt"]');
  await expect(prompt).toBeVisible();
  await prompt.locator('input').fill(serial);
  await prompt.locator('input').press('Enter');
  // Answered: the prompt closes, or (on a fast engine) the next UUT's prompt is already up with an empty field.
  await expect.poll(async () => !(await prompt.isVisible()) || (await prompt.locator('input').inputValue()) === '').toBe(true);
}

test('run loop asks serial, shows verdict, repeats', async () => {
  const { app, win, errors } = await launch('loop');
  await size(app, 1280, 800);
  await login(win);
  await makeFile(win);
  await win.click('[data-testid="execute"]');
  await win.getByRole('menuitem', { name: /^Test UUTs/ }).click();

  // First UUT passes.
  await answerSerial(win, 'SN-0001');
  await expect(win.locator('[data-testid="verdict"]')).toHaveAttribute('data-verdict', 'Passed', { timeout: 15_000 });
  await expect(win.locator('[data-testid="verdict"]')).toContainText('SN-0001');
  // The loop asks again; a serial containing FAIL fails on the Simulated engine.
  await answerSerial(win, 'SN-FAIL-0002');
  await expect(win.locator('[data-testid="verdict"]')).toHaveAttribute('data-verdict', 'Failed', { timeout: 15_000 });
  await expect(win.locator('[data-testid="serial-prompt"]')).toBeVisible();
  for (const w of [1920, 1280, 800, 480]) {
    await size(app, w, w === 1920 ? 1080 : 800);
    await win.waitForTimeout(250);
    await win.screenshot({ path: join(shots, `station-oi-full-${w}.png`) });
  }
  await size(app, 1280, 800);
  // Stop ends Test UUTs; the execution completes with the worst verdict.
  await win.locator('[data-testid="serial-prompt"]').getByRole('button', { name: 'Stop' }).click();
  await expect(win.locator('[data-testid="exec-state"]')).toContainText('Failed', { timeout: 15_000 });
  await expect(win.locator('[data-testid="exec-item"]')).toHaveCount(1);
  // Reports are read from the UUT results.
  await win.getByRole('button', { name: 'View Report(s)' }).click();
  await expect(win.locator('sq-report-view [data-testid="report-uut"]')).toHaveCount(2);
  expect(errors).toEqual([]);
  await app.close();
});

test('480px keeps Logout reachable', async () => {
  const { app, win, errors } = await launch('small');
  await login(win);
  await size(app, 480, 800);
  await win.waitForTimeout(250);
  const box = await win.locator('[data-testid="logout"]').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(480);
  // Below 600px the side pane is a drawer behind the menu button.
  await expect(win.locator('[data-testid="side-pane"]')).not.toBeInViewport();
  await win.getByRole('button', { name: 'Menu' }).click();
  await expect(win.locator('[data-testid="side-pane"]')).toBeInViewport();
  await win.locator('.oi-drawer-scrim').click({ position: { x: 460, y: 300 } });
  await win.click('[data-testid="logout"]');
  await expect(win.locator('sq-login[open]')).toHaveCount(1);
  expect(errors).toEqual([]);
  await app.close();
});

test('simple OI: entry-point buttons, verdict, screenshots', async () => {
  const { app, win, errors } = await launch('simple', 'simple');
  await size(app, 1280, 800);
  await login(win);
  await makeFile(win);
  await win.click('[data-testid="entry-Test UUTs"]');
  await answerSerial(win, 'SN-0100');
  await expect(win.locator('[data-testid="verdict"]')).toHaveAttribute('data-verdict', 'Passed', { timeout: 15_000 });
  for (const w of [1280, 480]) {
    await size(app, w, 800);
    await win.waitForTimeout(250);
    await win.screenshot({ path: join(shots, `station-oi-simple-${w}.png`) });
  }
  await win.locator('[data-testid="serial-prompt"]').getByRole('button', { name: 'Stop' }).click();
  await expect(win.locator('[data-testid="serial-prompt"]')).toBeHidden();
  expect(errors).toEqual([]);
  await app.close();
});

test('the Full OI drives the real engine host', async () => {
  const { app, win, errors } = await launch('host', 'full', 'host');
  await size(app, 1280, 800);
  await login(win);
  // Action steps with no module pass on the real engine; the verdict comes from its UUT result.
  await makeFile(win, true);
  await win.click('[data-testid="execute"]');
  await win.getByRole('menuitem', { name: /^Test UUTs/ }).click();
  await answerSerial(win, 'HOST-01');
  await expect(win.locator('[data-testid="verdict"]')).toHaveAttribute('data-verdict', 'Passed', { timeout: 30_000 });
  await expect(win.locator('[data-testid="verdict"]')).toContainText('HOST-01');
  await expect(win.locator('[data-testid="verdict"] .oi-sim')).toHaveCount(0);
  await win.locator('[data-testid="serial-prompt"]').getByRole('button', { name: 'Stop' }).click();
  await expect(win.locator('[data-testid="exec-state"]')).not.toContainText('Running', { timeout: 30_000 });
  expect(errors).toEqual([]);
  await app.close();
});
