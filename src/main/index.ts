// STAF Sequencer main process (Task 1): one secure window, the doc store, and every lane's IPC handlers.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { SeqDocStore } from '../shared/store/doc-store';
import type { StationDoc } from '../shared/model/doc';
import { container } from '../shared/model/property';
import { handlerModules } from './handlers/index';
import { isRuntimeVariant, openOperatorInterface, startupOperatorInterface } from './handlers/station';
import {
  checkForUpdates, downloadAvailableUpdate, getUpdateStatus, installDownloadedUpdate, openReleasesPage, startUpdater,
} from './updater';
import type { MainServices } from './services';

const store = new SeqDocStore();
let station: StationDoc = {
  stationGlobals: container('StationGlobals'),
  options: container('StationOptions'),
  searchDirectories: [],
  typePalettes: [],
  modelPath: 'Sequential.seq',
};

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 1000,
    minWidth: 1024,
    minHeight: 640,
    title: 'STAF Sequencer - Sequence Editor [Edit]',
    show: false,
    backgroundColor: '#1a1d21',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

// Deny every navigation and every new window.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
});

app.setAboutPanelOptions({
  applicationName: 'STAF Sequencer',
  applicationVersion: app.getVersion(),
  copyright: '© 2026 STAF Automations. Based on Test Sequencer by TestFlow Technologies Inc., MIT licensed.',
});

const userData = process.env['SQ_USER_DATA'];
if (userData) {
  mkdirSync(userData, { recursive: true });
  app.setPath('userData', userData);
}

void app.whenReady().then(() => {
  const getWindow = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
  const services: MainServices = {
    store,
    getWindow,
    broadcast: (channel, payload) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(channel, payload);
    },
    dataDir: app.getPath('userData'),
    station: () => station,
    setStation: (s) => { station = s; },
  };
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:checkForUpdates', (_e, showDialog = true) => checkForUpdates(true, Boolean(showDialog)));
  ipcMain.handle('app:updateStatus', () => getUpdateStatus());
  ipcMain.handle('app:downloadUpdate', () => downloadAvailableUpdate());
  ipcMain.handle('app:installUpdate', () => installDownloadedUpdate());
  ipcMain.handle('app:openReleasesPage', () => openReleasesPage());
  startUpdater({
    getWindow,
    runtime: isRuntimeVariant(),
    onStatus: (s) => services.broadcast('app:updateStatus', s),
  });
  for (const register of handlerModules) register(ipcMain, services);
  // --oi and the runtime-only package ("sqVariant": "runtime") start the Operator Station, not the editor;
  // the station handlers open that window.
  const oi = startupOperatorInterface();
  if (!oi) createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length > 0) return;
    if (oi) openOperatorInterface(oi);
    else createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
