// Updates from the GitHub releases of cophitho/staf-sequencer.
//   Windows (NSIS) and Linux (AppImage): electron-updater checks for a new version, but never downloads or
//     installs it on its own (fork hardening): the user is asked first, and only an explicit Download click
//     starts the download; installing still needs an explicit Restart Now.
//   macOS: the app is not signed with an Apple Developer ID, and macOS only lets signed apps replace themselves.
//     The app asks GitHub for the latest release and offers to open its download page.
// Checks run in packaged builds only (automatically): 15 s after start, then every 6 hours, and from
// Help > Check for Updates... (which opens the in-app Update Center dialog).
// SQ_NO_UPDATE=1 turns automatic checks off. Operator runtimes never check on their own.
import { app, dialog, shell, type BrowserWindow } from 'electron';
import type { AppUpdater } from 'electron-updater';
import type { UpdateStatus } from '../shared/ipc/api';

export type { UpdateStatus };

export const RELEASES_API = 'https://api.github.com/repos/cophitho/staf-sequencer/releases/latest';
export const RELEASES_PAGE = 'https://github.com/cophitho/staf-sequencer/releases/latest';

export interface GitHubReleaseInfo {
  version: string;
  name: string;
  body: string;
  url: string;
  publishedAt?: string;
}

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

/** Fetches latest release metadata (tag, title, notes, URL) from GitHub Releases API. */
export async function fetchLatestGitHubRelease(fetchImpl: typeof fetch = fetch): Promise<GitHubReleaseInfo> {
  const r = await fetchImpl(RELEASES_API, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'STAF-Sequencer-updater' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
  const body = (await r.json()) as { tag_name?: string; name?: string; body?: string; html_url?: string; published_at?: string };
  if (!body.tag_name) throw new Error('The latest release has no version tag.');
  const version = body.tag_name.replace(/^v/i, '');
  return {
    version,
    name: body.name || `STAF Sequencer v${version}`,
    body: body.body || '',
    url: body.html_url || RELEASES_PAGE,
    publishedAt: body.published_at,
  };
}

/** Latest released version on GitHub ("0.1.1"), from the releases API. */
export async function latestReleaseVersion(fetchImpl: typeof fetch = fetch): Promise<string> {
  return (await fetchLatestGitHubRelease(fetchImpl)).version;
}

/** Fork hardening: updates are opt-in at every step. Nothing downloads or installs without a click. */
export const UPDATE_POLICY = { autoDownload: false, autoInstallOnAppQuit: false } as const;

/** Ask before downloading: always on a manual check, once per version on automatic checks. */
export function shouldOfferDownload(opts: { manual: boolean; latest: string; current: string; offered: ReadonlySet<string> }): boolean {
  return compareVersions(opts.latest, opts.current) > 0 && (opts.manual || !opts.offered.has(opts.latest));
}

type Deps = {
  getWindow: () => BrowserWindow | null;
  runtime: boolean;
  onStatus?: (s: UpdateStatus) => void;
};

let deps: Deps | null = null;
let selfUpdating = false;
let setupPromise: Promise<void> | null = null;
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

let status: UpdateStatus = {
  state: 'idle',
  currentVersion: app.getVersion(),
  releaseUrl: RELEASES_PAGE,
  canSelfUpdate: canSelfUpdate(),
  isPackaged: app.isPackaged,
};

function setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
  status = {
    ...status,
    ...patch,
    currentVersion: app.getVersion(),
    canSelfUpdate: app.isPackaged && canSelfUpdate(),
    isPackaged: app.isPackaged,
  };
  deps?.onStatus?.({ ...status });
  return status;
}

/** Snapshot of the current updater state (safe for IPC and tests). */
export function getUpdateStatus(): UpdateStatus {
  return {
    ...status,
    currentVersion: app.getVersion(),
    canSelfUpdate: app.isPackaged && canSelfUpdate(),
    isPackaged: app.isPackaged,
  };
}

async function messageBox(opts: Electron.MessageBoxOptions): Promise<number> {
  const w = deps?.getWindow();
  const r = w ? await dialog.showMessageBox(w, opts) : await dialog.showMessageBox(opts);
  return r.response;
}

/** Resolves `autoUpdater` from either ESM named exports or a CJS default-wrapped dynamic import. */
export function resolveAutoUpdater(mod: unknown): AppUpdater {
  const m = mod as { autoUpdater?: AppUpdater; default?: { autoUpdater?: AppUpdater } } | null | undefined;
  const u = m?.autoUpdater ?? m?.default?.autoUpdater;
  if (!u) throw new Error('electron-updater did not expose autoUpdater.');
  return u;
}

async function updaterModule(): Promise<AppUpdater> {
  const mod = await import('electron-updater');
  return resolveAutoUpdater(mod);
}

function ensureSelfUpdate(): Promise<void> {
  if (!setupPromise) {
    setupPromise = setUpSelfUpdate().catch((e) => {
      setupPromise = null;
      throw e;
    });
  }
  return setupPromise;
}

async function setUpSelfUpdate(): Promise<void> {
  const autoUpdater = await updaterModule();
  autoUpdater.autoDownload = UPDATE_POLICY.autoDownload;
  autoUpdater.autoInstallOnAppQuit = UPDATE_POLICY.autoInstallOnAppQuit;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = null;
  autoUpdater.on('download-progress', (info) => {
    setStatus({
      state: 'downloading',
      progressPercent: Math.round(Math.max(0, Math.min(100, info.percent ?? 0))),
    });
  });
  autoUpdater.on('update-downloaded', async (info) => {
    if (downloadedVersion === info.version) return;
    downloadedVersion = info.version;
    downloadingVersion = null;
    setStatus({ state: 'downloaded', latestVersion: info.version, progressPercent: 100 });
    const choice = await messageBox({
      type: 'info',
      title: 'Update ready',
      message: `STAF Sequencer ${info.version} is ready to install.`,
      detail: 'Restart now to update, or keep working: nothing installs until you restart from here or the Update Center.',
      buttons: ['Restart Now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) autoUpdater.quitAndInstall();
  });
}

async function check(manual: boolean, showDialog: boolean): Promise<UpdateResult> {
  const current = app.getVersion();
  // When called silently from the in-app Update Center in a dev/unpackaged build, preview GitHub metadata.
  if (!app.isPackaged) {
    if (!showDialog && manual) {
      setStatus({ state: 'checking', error: undefined });
      try {
        const rel = await fetchLatestGitHubRelease();
        const isNewer = compareVersions(rel.version, current) > 0;
        setStatus({
          state: isNewer ? 'available' : 'current',
          latestVersion: rel.version,
          releaseName: rel.name,
          releaseNotes: rel.body,
          releaseUrl: rel.url,
          publishedAt: rel.publishedAt,
          error: undefined,
        });
        return isNewer ? { state: 'available', version: rel.version } : { state: 'current', version: current };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setStatus({ state: 'error', error: message });
        return { state: 'error', message };
      }
    }
    setStatus({ state: 'unsupported', error: 'Updates are installed in packaged builds only.' });
    return { state: 'unsupported', reason: 'Updates are checked in installed builds only.' };
  }

  setStatus({ state: 'checking', error: undefined });
  try {
    // Always fetch rich release notes from GitHub for the Update Center UI.
    let ghInfo: GitHubReleaseInfo | null = null;
    try { ghInfo = await fetchLatestGitHubRelease(); } catch { /* fall back to electron-updater metadata */ }

    if (selfUpdating) {
      let latest: string | undefined = ghInfo?.version;
      let releaseNotesFallback = '';
      let nativeOk = false;
      try {
        await ensureSelfUpdate();
        const autoUpdater = await updaterModule();
        const r = await autoUpdater.checkForUpdates();
        nativeOk = true;
        latest = r?.updateInfo.version ?? ghInfo?.version;
        if (typeof r?.updateInfo.releaseNotes === 'string') releaseNotesFallback = r.updateInfo.releaseNotes;
      } catch (nativeErr) {
        // If GitHub Releases API already responded, fall back to its metadata cleanly.
        if (!ghInfo) throw nativeErr;
      }
      if (latest && compareVersions(latest, current) > 0) {
        const isDl = nativeOk && downloadedVersion === latest;
        const isDoing = nativeOk && downloadingVersion === latest;
        setStatus({
          state: isDl ? 'downloaded' : isDoing ? 'downloading' : 'available',
          latestVersion: latest,
          releaseName: ghInfo?.name ?? `STAF Sequencer v${latest}`,
          releaseNotes: ghInfo?.body ?? releaseNotesFallback,
          releaseUrl: ghInfo?.url ?? RELEASES_PAGE,
          publishedAt: ghInfo?.publishedAt,
          error: undefined,
          ...(nativeOk ? {} : { canSelfUpdate: false }),
        });
        if (showDialog && !isDl && !isDoing && shouldOfferDownload({ manual, latest, current, offered })) {
          offered.add(latest);
          if (nativeOk) {
            const choice = await messageBox({
              type: 'info',
              title: 'Update available',
              message: `STAF Sequencer ${latest} is available. You have ${current}.`,
              detail: 'Download it now? Nothing is downloaded or installed without your OK.',
              buttons: ['Download', 'Later'],
              defaultId: 1,
              cancelId: 1,
            });
            if (choice === 0) await downloadAvailableUpdate();
          } else {
            const choice = await messageBox({
              type: 'info',
              title: 'Update available',
              message: `STAF Sequencer ${latest} is available. You have ${current}.`,
              detail: 'Download the new version from GitHub. Your settings and files stay.',
              buttons: ['Download', 'Later'],
              defaultId: 0,
              cancelId: 1,
            });
            if (choice === 0) await shell.openExternal(ghInfo?.url ?? RELEASES_PAGE);
          }
        }
        return { state: 'available', version: latest };
      }
    } else if (ghInfo && compareVersions(ghInfo.version, current) > 0) {
      setStatus({
        state: 'available',
        latestVersion: ghInfo.version,
        releaseName: ghInfo.name,
        releaseNotes: ghInfo.body,
        releaseUrl: ghInfo.url,
        publishedAt: ghInfo.publishedAt,
        error: undefined,
      });
      if (showDialog && (manual || !offered.has(ghInfo.version))) {
        offered.add(ghInfo.version);
        const choice = await messageBox({
          type: 'info',
          title: 'Update available',
          message: `STAF Sequencer ${ghInfo.version} is available. You have ${current}.`,
          detail: process.platform === 'darwin'
            ? 'Download the new version and drag it to Applications to replace this one. Your settings and files stay.'
            : 'Download and install the new version. Your settings and files stay.',
          buttons: ['Download', 'Later'],
          defaultId: 0,
          cancelId: 1,
        });
        if (choice === 0) await shell.openExternal(ghInfo.url);
      }
      return { state: 'available', version: ghInfo.version };
    }

    setStatus({
      state: 'current',
      latestVersion: ghInfo?.version ?? current,
      releaseName: ghInfo?.name,
      releaseNotes: ghInfo?.body,
      releaseUrl: ghInfo?.url ?? RELEASES_PAGE,
      publishedAt: ghInfo?.publishedAt,
      progressPercent: undefined,
      error: undefined,
    });
    if (showDialog && manual) await messageBox({ type: 'info', title: 'No updates', message: `STAF Sequencer ${current} is the latest version.`, buttons: ['OK'] });
    return { state: 'current', version: current };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    setStatus({ state: 'error', error: message });
    if (showDialog && manual) await messageBox({ type: 'warning', title: 'Update check failed', message: 'Could not check for updates.', detail: message, buttons: ['OK'] });
    return { state: 'error', message };
  }
}

/** Downloads the latest available update (opt-in only; never called automatically). */
export async function downloadAvailableUpdate(): Promise<{ ok: boolean; error?: string }> {
  if (!app.isPackaged || !selfUpdating) {
    await shell.openExternal(status.releaseUrl || RELEASES_PAGE);
    return { ok: true };
  }
  const latest = status.latestVersion ?? 'latest';
  if (downloadedVersion && downloadedVersion === latest) return { ok: true };
  if (downloadingVersion) return { ok: true };
  try {
    await ensureSelfUpdate();
    const autoUpdater = await updaterModule();
    downloadingVersion = latest;
    setStatus({ state: 'downloading', progressPercent: 0, error: undefined });
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (e) {
    downloadingVersion = null;
    const msg = e instanceof Error ? e.message : String(e);
    setStatus({ state: 'error', error: msg });
    return { ok: false, error: msg };
  }
}

/** Installs an already-downloaded update and restarts the app (user click only). */
export async function installDownloadedUpdate(): Promise<{ ok: boolean; error?: string }> {
  if (!app.isPackaged || !selfUpdating || !downloadedVersion) {
    return { ok: false, error: 'No downloaded update is ready to install.' };
  }
  try {
    const autoUpdater = await updaterModule();
    autoUpdater.quitAndInstall();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function openReleasesPage(): Promise<void> {
  await shell.openExternal(status.releaseUrl || RELEASES_PAGE);
}

/** Help > Check for Updates. Shows OS dialog only when `showDialog` is true. */
export function checkForUpdates(manual = true, showDialog = true): Promise<UpdateResult> {
  busy ??= check(manual, showDialog).finally(() => { busy = null; });
  return busy;
}

/** Starts the update service. Call once, after the app is ready. */
export function startUpdater(d: Deps): void {
  deps = d;
  status = { ...status, currentVersion: app.getVersion(), canSelfUpdate: app.isPackaged && canSelfUpdate(), isPackaged: app.isPackaged };
  if (!app.isPackaged) return;
  selfUpdating = canSelfUpdate();
  const ready = selfUpdating ? ensureSelfUpdate().catch(() => { selfUpdating = false; }) : Promise.resolve();
  if (d.runtime || process.env.SQ_NO_UPDATE === '1') return;
  const auto = () => void ready.then(() => checkForUpdates(false, true));
  setTimeout(auto, 15_000).unref?.();
  setInterval(auto, 6 * 60 * 60 * 1000).unref?.();
}
