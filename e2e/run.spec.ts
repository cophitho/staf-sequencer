// Execution window (Task 48). The first test drives the window with engine events injected through the
// SQ_TEST_HOOKS test hook (window.__sqRun), so its timing is exact. The second runs a real file on the
// engine through window.sq.run. The third quits while a run is open and expects the Incomplete Executions
// question.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const F = '/tests/Board.seq';

async function launch(name: string): Promise<{ app: ElectronApplication; win: Page; errors: string[] }> {
  const dir = join(__dirname, '..', 'test-results', `run-${name}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const app = await electron.launch({ args: ['.'], env: { ...process.env, SQ_USER_DATA: dir, SQ_TEST_HOOKS: '1', SQ_RENDERER_MENU: '1' } });
  const win = await app.firstWindow();
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.waitForSelector('[data-testid="sq-app"]');
  await win.waitForSelector('[data-testid="sq-dock"] .dv-groupview');
  // The users lane asks for a login at start; the default administrator has no password.
  const login = win.getByRole('dialog', { name: 'Login' });
  if (await login.isVisible().catch(() => false) || await login.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await login.getByRole('button', { name: 'Login' }).click();
    await expect(login).toHaveCount(0);
  }
  await win.waitForFunction(() => !!(window as unknown as { __sqRun?: unknown }).__sqRun);
  return { app, win, errors };
}

const rec = (stepId: string, status: string) => ({
  stepId, stepName: stepId, stepType: 'NumericLimitTest', status, sequencePath: ['MainSequence'], sequenceFile: F, group: 'Main',
  startedAt: 1_000, durationMs: 2, simulated: false, measurements: [{ name: 'Numeric', value: 5, comp: 'GELE', low: 1, high: 9, status }],
});
const inject = (win: Page, evs: unknown[]) => win.evaluate((e) => (window as unknown as { __sqRun: { inject(e: unknown): void } }).__sqRun.inject(e), evs);
const arrowRow = (win: Page) => win.locator('[data-testid="run-grid"] tr[data-current="true"]');

test('single pass shows Passed cells and arrow moves', async () => {
  const { app, win, errors } = await launch('single-pass');
  await inject(win, [
    { t: 'executionStarted', executionId: 'E1', name: 'Single Pass (Board.seq)', file: F },
    { t: 'stepStarted', executionId: 'E1', threadId: 1, stepId: 'Power On', sequence: 'MainSequence', file: F },
  ]);
  await expect(win.locator('[data-testid="run-execution"]')).toBeVisible();
  await expect(arrowRow(win)).toHaveAttribute('data-step-id', 'Power On');
  expect(await win.title()).toContain('[Running...]');

  await inject(win, [
    { t: 'stepFinished', executionId: 'E1', threadId: 1, result: rec('Power On', 'Passed') },
    { t: 'stepStarted', executionId: 'E1', threadId: 1, stepId: 'Rail 3V3', sequence: 'MainSequence', file: F },
  ]);
  await expect(arrowRow(win)).toHaveAttribute('data-step-id', 'Rail 3V3');
  const first = win.locator('[data-testid="run-grid"] tr[data-step-id="Power On"] [data-testid="run-status"] .sqx-cell');
  await expect(first).toHaveText('Passed');
  await expect(first).toHaveClass(/is-passed/);

  await inject(win, [
    { t: 'stepFinished', executionId: 'E1', threadId: 1, result: rec('Rail 3V3', 'Passed') },
    { t: 'uutDone', executionId: 'E1', uut: { executionId: 'E1', serialNumber: 'SN1', status: 'Passed', startedAt: 1_000, durationMs: 4, stationId: 'S', loginName: 'op', sequenceFile: F, entryPoint: 'Single Pass', results: [rec('Power On', 'Passed'), rec('Rail 3V3', 'Passed')] } },
    { t: 'executionFinished', executionId: 'E1', status: 'Passed', results: [rec('Power On', 'Passed'), rec('Rail 3V3', 'Passed')] },
  ]);
  await expect(arrowRow(win)).toHaveCount(0);
  await expect(win.locator('[data-testid="run-grid"] .sqx-cell.is-passed')).toHaveCount(2);
  await expect(win.locator('[data-testid="run-state"]')).toHaveText('Passed');
  await expect.poll(() => win.title()).not.toContain('[Running...]');
  mkdirSync(join(__dirname, 'screenshots'), { recursive: true });
  await win.screenshot({ path: join(__dirname, 'screenshots', 'run-execution-window.png') });

  // The Report tab shows the same values the UUT result carries.
  await win.click('[data-testid="run-tab-report"]');
  await expect(win.locator('[data-testid="report-body"]')).toContainText('SN1');
  await expect(win.locator('[data-testid="report-body"] .sqr-s-passed').first()).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('a real run on the engine fills status cells', async () => {
  const { app, win, errors } = await launch('real');
  // A new file with two Statement steps from the Insertion Palette.
  await win.click('[data-testid="sq-tool-file.newSequenceFile"]');
  await expect(win.locator('[data-testid="sq-steps-grid"]')).toBeVisible();
  await win.dblclick('[data-testid="sq-palette-type-Statement"]');
  await win.dblclick('[data-testid="sq-palette-type-Statement"]');
  const docId = await win.evaluate(async () => (await window.sq.doc.list()).at(-1)!.docId);
  const r = await win.evaluate((id) => window.sq.run.start({ docId: id, sequence: 'MainSequence', entryPoint: null }), docId);
  expect(r).toHaveProperty('executionId');
  await expect(win.locator('[data-testid="run-state"]')).not.toHaveText('Running', { timeout: 15_000 });
  const statuses = await win.locator('[data-testid="run-grid"] [data-testid="run-status"] .sqx-cell').allTextContents();
  expect(statuses).toEqual(['Done', 'Done']);
  expect(errors).toEqual([]);
  await app.close();
});

test('quit during run asks', async () => {
  const { app, win } = await launch('quit');
  await inject(win, [
    { t: 'executionStarted', executionId: 'E9', name: 'Test UUTs', file: F },
    { t: 'stepStarted', executionId: 'E9', threadId: 1, stepId: 'Wait', sequence: 'MainSequence', file: F },
  ]);
  await expect(win.locator('[data-testid="run-execution"]')).toBeVisible();
  // setRunning reaches main asynchronously; quit only after it has.
  await win.waitForTimeout(300);
  await app.evaluate(({ app: a }) => { a.quit(); });
  await expect(win.locator('[data-testid="run-incomplete"]')).toBeVisible();
  await win.click('[data-testid="run-incomplete-cancel"]');
  await expect(win.locator('[data-testid="run-incomplete"]')).toHaveCount(0);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app: a }) => { a.quit(); });
  await win.click('[data-testid="run-incomplete-abort"]');
  await closed;
});
