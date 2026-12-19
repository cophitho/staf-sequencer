// Updates from the GitHub releases of cophitho/staf-sequencer.
//   Windows (NSIS) and Linux (AppImage): electron-updater checks for a new version, but never downloads or
//     installs it on its own (fork hardening): the user is asked first, and only an explicit Download click
//     starts the download; installing still needs an explicit Restart Now.
//   macOS: the app is not signed with an Apple Developer ID, and macOS only lets signed apps replace themselves.
//     The app asks GitHub for the latest release and offers to open its download page.
// Checks run in packaged builds only: 15 s after start, then every 6 hours, and from Help > Check for Updates.
// SQ_NO_UPDATE=1 turns the automatic checks off. The operator runtime never checks on its own (a production station
// should not change version mid-shift); Help > Check for Updates still works there.
import { app, dialog, shell, type BrowserWindow } from 'electron';

export const RELEASES_API = 'https://api.github.com/repos/cophitho/staf-sequencer/releases/latest';
export const RELEASES_PAGE = 'https://github.com/cophitho/staf-sequencer/releases/latest';

export type UpdateResult =
  | { state: 'unsupported'; reason: string }
  | { state: 'current'; version: string }
  | { state: 'available'; version: string }
  | { state: 'error'; message: string };

/** -1, 0 or 1: semver-style compare of "1.2.3" strings; a pre-release suffix sorts before the release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre = ''] = v.trim().replace(/^v/i, '').split('-', 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre > y.pre ? 1 : -1;
}

/** Latest released version on GitHub ("0.1.1"), from the releases API. */
export async function latestReleaseVersion(fetchImpl: typeof fetch = fetch): Promise<string> {
  const r = await fetchImpl(RELEASES_API, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Test-Sequencer-updater' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
  const body = (await r.json()) as { tag_name?: string };
  if (!body.tag_name) throw new Error('The latest release has no version tag.');
  return body.tag_name.replace(/^v/i, '');
}

/** Fork hardening: updates are opt-in at every step. Nothing downloads or installs without a click. */
export const UPDATE_POLICY = { autoDownload: false, autoInstallOnAppQuit: false } as const;

/** Ask before downloading: always on a manual check, once per version on automatic checks. */
export function shouldOfferDownload(opts: { manual: boolean; latest: string; current: string; offered: ReadonlySet<string> }): boolean {
  return compareVersions(opts.latest, opts.current) > 0 && (opts.manual || !opts.offered.has(opts.latest));
}

type Deps = { getWindow: () => BrowserWindow | null; runtime: boolean };

let deps: Deps | null = null;
let selfUpdating = false;
let busy: Promise<UpdateResult> | null = null;
const offered = new Set<string>();
let downloadedVersion: string | null = null;
let downloadingVersion: string | null = null;

/** Windows installs and Linux AppImages can replace themselves; macOS (unsigned) and other Linux packages cannot. */
function canSelfUpdate(): boolean {
  if (process.platform === 'win32') return true;
  if (process.platform === 'linux') return Boolean(process.env.APPIMAGE);
  return false;
}

async function messageBox(opts: Electron.MessageBoxOptions): Promise<number> {
  const w = deps?.getWindow();
  const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts);
  return r.response;
}

async function updaterModule() {
  const { autoUpdater } = await import('electron-updater');
  return autoUpdater;
}

async function setUpSelfUpdate(): Promise<void> {
  const autoUpdater = await updaterModule();
  autoUpdater.autoDownload = UPDATE_POLICY.autoDownload;
  autoUpdater.autoInstallOnAppQuit = UPDATE_POLICY.autoInstallOnAppQuit;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;
  autoUpdater.on('update-downloaded', async (info) => {
    if (downloadedVersion === info.version) return;
    downloadedVersion = info.version;
    const choice = await messageBox({
      type: 'info',
      title: 'Update ready',
      message: `STAF Sequencer ${info.version} is ready to install.`,
      detail: 'Restart now to update, or keep working: nothing installs until you restart from here or check again.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) autoUpdater.quitAndInstall();
  });
}

async function check(manual: boolean): Promise<UpdateResult> {
  if (!app.isPackaged) return { state: 'unsupported', reason: 'Updates are checked in installed builds only.' };
  const current = app.getVersion();
  try {
    if (selfUpdating) {
      const autoUpdater = await updaterModule();
      const r = await autoUpdater.checkForUpdates();
      const latest = r?.updateInfo.version;
      if (latest && compareVersions(latest, current) > 0) {
        if (downloadingVersion === latest || downloadedVersion === latest) {
          if (manual) {
            await messageBox({ type: 'info', title: 'Update available', message: `STAF Sequencer ${latest} is ${downloadedVersion === latest ? 'downloaded' : 'downloading'}.`, detail: 'You will be asked to restart when it is ready.', buttons: ['OK'] });
          }
        } else if (shouldOfferDownload({ manual, latest, current, offered })) {
          offered.add(latest);
          const choice = await messageBox({
            type: 'info',
            title: 'Update available',
            message: `STAF Sequencer ${latest} is available. You have ${current}.`,
            detail: 'Download it now? Nothing is downloaded or installed without your OK.',
            buttons: ['Download', 'Later'],
            defaultId: 1,
            cancelId: 1,
          });
          if (choice === 0) {
            downloadingVersion = latest;
            try { await autoUpdater.downloadUpdate(); } finally { downloadingVersion = null; }
          }
        }
        return { state: 'available', version: latest };
      }
    } else {
      const latest = await latestReleaseVersion();
      if (compareVersions(latest, current) > 0) {
        if (manual || !offered.has(latest)) {
          offered.add(latest);
          const choice = await messageBox({
            type: 'info',
            title: 'Update available',
            message: `STAF Sequencer ${latest} is available. You have ${current}.`,
            detail: process.platform === 'darwin'
              ? 'Download the new version and drag it to Applications to replace this one. Your settings and files stay.'
              : 'Download and install the new version. Your settings and files stay.',
            buttons: ['Download', 'Later'],
            defaultId: 0,
            cancelId: 1,
          });
          if (choice === 0) await shell.openExternal(RELEASES_PAGE);
        }
        return { state: 'available', version: latest };
      }
    }
    if (manual) await messageBox({ type: 'info', title: 'No updates', message: `STAF Sequencer ${current} is the latest version.`, buttons: ['OK'] });
    return { state: 'current', version: current };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (manual) await messageBox({ type: 'warning', title: 'Update check failed', message: 'Could not check for updates.', detail: message, buttons: ['OK'] });
    return { state: 'error', message };
  }
}

/** Help > Check for Updates. Shows the result in a dialog. */
export function checkForUpdates(manual = true): Promise<UpdateResult> {
  busy ??= check(manual).finally(() => { busy = null; });
  return busy;
}

/** Starts the update service. Call once, after the app is ready. */
export function startUpdater(d: Deps): void {
  deps = d;
  if (!app.isPackaged) return;
  selfUpdating = canSelfUpdate();
  const ready = selfUpdating ? setUpSelfUpdate() : Promise.resolve();
  if (d.runtime || process.env.SQ_NO_UPDATE === '1') return;
  const auto = () => void ready.then(() => checkForUpdates(false));
  setTimeout(auto, 15_000).unref?.();
  setInterval(auto, 6 * 60 * 60 * 1000).unref?.();
}
