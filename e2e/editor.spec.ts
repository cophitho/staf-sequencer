// Sequence Editor shell (Tasks 3, 40, 41, 42): menus, toolbar, docking, persistence, palette and grid.
// The renderer menu bar is forced on (SQ_RENDERER_MENU=1) so the same checks run on every platform.
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const dataDir = (name: string) => join(__dirname, '..', 'test-results', `editor-${name}`);

async function launch(name: string, fresh = true): Promise<{ app: ElectronApplication; win: Page; errors: string[] }> {
  const dir = dataDir(name);
  if (fresh) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const app = await electron.launch({ args: ['.'], env: { ...process.env, SQ_USER_DATA: dir, SQ_RENDERER_MENU: '1' } });
  const win = await app.firstWindow();
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForSelector('[data-testid="sq-app"]');
  // 1920x1080 at scale 1 whatever the display: CDP device metrics, so a laptop screen gives the same layout.
  // Applied after the window is shown, because showing it resets the metrics.
  await app.evaluate(({ BrowserWindow }) => new Promise<void>((done) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w.isVisible()) done(); else w.once('show', () => done());
  }));
  const cdp = await win.context().newCDPSession(win);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await win.waitForFunction(() => window.innerWidth === 1920);
  await win.waitForSelector('[data-testid="sq-dock"] .dv-groupview');
  // The users lane asks for a login at start; the default administrator has no password.
  const login = win.getByRole('dialog', { name: 'Login' });
  if (await login.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await login.getByRole('button', { name: 'Login' }).click();
    await expect(login).toHaveCount(0);
  }
  return { app, win, errors };
}

async function newFile(win: Page) {
  await win.click('[data-testid="sq-tool-file.newSequenceFile"]');
  await expect(win.locator('[data-testid="sq-steps-grid"]')).toBeVisible();
}

/** Brings a pane forward when it shares a tab group (the right group also holds other lanes' panes). */
async function showPane(win: Page, id: string) {
  const tab = win.locator(`[data-testid="sq-tab-${id}"]`);
  if (await tab.count()) await tab.click();
  await expect(win.locator(`[data-testid="sq-pane-${id}"]`)).toBeVisible();
}

async function addStep(win: Page, type: string) {
  await win.dblclick(`[data-testid="sq-palette-type-${type}"]`);
}

test('ten menus in order', async () => {
  const { app, win, errors } = await launch('menus');
  const labels = await win.locator('[data-testid="sq-menubar"] [role="menuitem"]').allTextContents();
  expect(labels).toEqual(['File', 'Edit', 'View', 'Execute', 'Debug', 'Configure', 'Source Control', 'Tools', 'Window', 'Help']);
  expect(await win.title()).toBe('Test Sequencer - Sequence Editor [Edit]');
  expect(errors).toEqual([]);
  await app.close();
});

test('every menu item wired or disabled with reason', async () => {
  const { app, win } = await launch('wired');
  await newFile(win);
  const ids = ['file', 'edit', 'view', 'execute', 'debug', 'configure', 'sourceControl', 'tools', 'window', 'help'];
  const bad: string[] = [];
  const check = async (scope: string) => {
    const items = await win.$$eval(`${scope} > .sq-menu-entry > [role="menuitem"]`, (els) => els.map((e) => ({
      label: e.querySelector('.sq-menu-label')?.textContent ?? '', disabled: e.getAttribute('aria-disabled') === 'true',
      reason: e.getAttribute('title') ?? '', sub: (e.getAttribute('data-testid') ?? '').startsWith('sq-sub-'),
    })));
    for (const it of items) if (!it.sub && it.disabled && !it.reason.trim()) bad.push(it.label);
    return items;
  };
  for (const id of ids) {
    await win.click(`[data-testid="sq-menu-${id}"]`);
    const list = `[data-testid="sq-menu-list-${id}"]`;
    const items = await check(list);
    expect(items.length).toBeGreaterThan(0);
    for (const sub of items.filter((i) => i.sub)) {
      await win.hover(`${list} [data-testid="sq-sub-${sub.label}"]`);
      await check(`${list} .sq-menu.is-sub`);
    }
    await win.keyboard.press('Escape');
  }
  expect(bad).toEqual([]);
  await app.close();
});

test('unpinned pane becomes a side tab', async () => {
  const { app, win } = await launch('unpin');
  await showPane(win, 'sequences');
  await win.click('[data-testid="sq-pin-sequences"]');
  await expect(win.locator('[data-testid="sq-sidetab-sequences"]')).toBeVisible();
  await expect(win.locator('[data-testid="sq-pane-sequences"]')).toHaveCount(0);
  await win.click('[data-testid="sq-sidetab-sequences"]');
  await expect(win.locator('[data-testid="sq-flyout-sequences"]')).toBeVisible();
  // Pinning from the flyout docks it again.
  await win.click('[data-testid="sq-flyout-sequences"] [data-testid="sq-pin-sequences"]');
  await expect(win.locator('[data-testid="sq-sidetab-sequences"]')).toHaveCount(0);
  await showPane(win, 'sequences');
  await app.close();
});

test('layout survives restart', async () => {
  let { app, win } = await launch('restart');
  await win.click('[data-testid="sq-pin-insertionPalette"]');
  await expect(win.locator('[data-testid="sq-sidetab-insertionPalette"]')).toBeVisible();
  await showPane(win, 'sequences');
  await win.click('[data-testid="sq-close-sequences"]');
  await expect(win.locator('[data-testid="sq-pane-sequences"]')).toHaveCount(0);
  await win.waitForTimeout(500);
  await app.close();
  ({ app, win } = await launch('restart', false));
  await expect(win.locator('[data-testid="sq-sidetab-insertionPalette"]')).toBeVisible();
  await expect(win.locator('[data-testid="sq-pane-sequences"]')).toHaveCount(0);
  // Reset brings the defaults back.
  await win.click('[data-testid="sq-menu-view"]');
  await win.click('[data-testid="sq-cmd-view.resetUi"]');
  await showPane(win, 'sequences');
  await expect(win.locator('[data-testid="sq-pane-insertionPalette"]')).toBeVisible();
  await app.close();
});

test('locked panes refuse drag', async () => {
  const { app, win } = await launch('lock');
  await newFile(win);
  await showPane(win, 'sequences');
  await win.click('[data-testid="sq-menu-view"]');
  await win.click('[data-testid="sq-cmd-view.lockUi"]');
  await expect(win.locator('[data-testid="sq-pin-sequences"]')).toHaveCount(0);
  const draggable = await win.$$eval('.dv-tab', (els) => els.map((e) => e.getAttribute('draggable')));
  expect(draggable.length).toBeGreaterThan(0);
  expect(draggable.every((d) => d !== 'true')).toBe(true);
  await expect(win.locator('[data-testid="sq-dock"]')).toHaveClass(/is-locked/);
  // Customize is refused while toolbars and menus are locked.
  await win.click('[data-testid="sq-menu-view"]');
  await expect(win.locator('[data-testid="sq-cmd-view.customize"]')).toHaveAttribute('aria-disabled', 'true');
  await app.close();
});

test('custom toolbar persists', async () => {
  let { app, win } = await launch('toolbar');
  const before = await win.locator('[data-testid="sq-toolbar"] .sq-tool').count();
  const box = (await win.locator('[data-testid="sq-toolbar"]').boundingBox())!;
  await win.click('[data-testid="sq-toolbar"]', { button: 'right', position: { x: box.width - 20, y: 10 } });
  await win.click('[data-testid="sq-context-menu"] [role="menuitem"]');
  await win.click('[data-testid="sq-customize-current"] [role="option"] >> nth=0');
  await win.click('[data-testid="sq-customize-remove"]');
  await win.click('[data-testid="sq-customize-ok"]');
  await expect(win.locator('[data-testid="sq-toolbar"] .sq-tool')).toHaveCount(before - 1);
  await win.waitForTimeout(300);
  await app.close();
  ({ app, win } = await launch('toolbar', false));
  await expect(win.locator('[data-testid="sq-toolbar"] .sq-tool')).toHaveCount(before - 1);
  await app.close();
});

test('palette inserts steps; grid renames, deletes and undoes', async () => {
  const { app, win, errors } = await launch('grid');
  await newFile(win);
  await addStep(win, 'NumericLimitTest');
  await addStep(win, 'Action');
  await expect(win.locator('[data-testid="sq-status-steps"]')).toHaveText('Number of Steps: 2');
  await expect(win.locator('[data-testid="sq-status-selection"]')).toHaveText('1 Step Selected [0]');
  // Rename inline with F2.
  await win.click('[data-testid="sq-step-Action"]');
  await win.keyboard.press('F2');
  await win.fill('[data-testid="sq-rename-input"]', 'Measure Vout');
  await win.keyboard.press('Enter');
  await expect(win.locator('[data-testid="sq-step-Measure Vout"]')).toBeVisible();
  // Surround with If from the context menu.
  await win.click('[data-testid="sq-step-Measure Vout"]', { button: 'right' });
  await win.hover('[data-testid="sq-ctx-surround"]');
  await win.click('[data-testid="sq-ctx-surround-If"]');
  await expect(win.locator('[data-testid="sq-status-steps"]')).toHaveText('Number of Steps: 4');
  // Delete, then undo.
  await win.click('[data-testid="sq-step-Measure Vout"]');
  await win.keyboard.press('Delete');
  await expect(win.locator('[data-testid="sq-step-Measure Vout"]')).toHaveCount(0);
  await win.keyboard.press(`${MOD}+z`);
  await expect(win.locator('[data-testid="sq-step-Measure Vout"]')).toBeVisible();
  // Copy and paste makes a new step with a unique name.
  await win.click('[data-testid="sq-step-Measure Vout"]');
  await win.keyboard.press(`${MOD}+c`);
  await win.keyboard.press(`${MOD}+v`);
  await expect(win.locator('[data-testid="sq-step-Measure Vout 1"]')).toBeVisible();
  // Sequences pane: new sequence.
  await showPane(win, 'sequences');
  await win.click('[data-testid="sq-seq-add"]');
  await win.keyboard.press('Enter');
  await expect(win.locator('[data-testid="sq-seq-Sequence"]')).toBeVisible();
  expect(errors).toEqual([]);
  await app.close();
});

test('screenshot of a new file with a few steps', async () => {
  const { app, win, errors } = await launch('shot');
  // The first layout was built at the real window's size; reset it at 1920x1080 for the default proportions.
  await win.click('[data-testid="sq-menu-view"]');
  await win.click('[data-testid="sq-cmd-view.resetUi"]');
  await newFile(win);
  for (const t of ['NumericLimitTest', 'PassFailTest', 'StringValueTest', 'Action']) await addStep(win, t);
  await win.click('[data-testid="sq-step-Pass/Fail Test"]');
  await win.mouse.move(0, 600);
  await win.waitForTimeout(300);
  mkdirSync(join(__dirname, 'screenshots'), { recursive: true });
  await win.screenshot({ path: join(__dirname, 'screenshots', 'editor.png'), scale: 'css' });
  expect(errors).toEqual([]);
  await app.close();
});
