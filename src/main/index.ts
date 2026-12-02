import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { IpcChannel, type AppInfo } from '../preload/api';
import { attachBluetoothPicker, registerBluetoothIpc } from './bluetooth-picker';
import { guardWindowClose } from './close-guard';
import { SettingsStore } from './settings-store';

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 900,
    height: 600,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());
  attachBluetoothPicker(win);
  guardWindowClose(win);

  // Never open new Electron windows from content; send http(s) links to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  return win;
}

function registerIpc(settings: SettingsStore): void {
  ipcMain.handle(IpcChannel.getAppInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  }));

  ipcMain.handle(IpcChannel.getSettings, () => settings.get());

  // The patch comes from a renderer, so it is untrusted: SettingsStore validates it.
  ipcMain.handle(IpcChannel.updateSettings, async (_event, patch: unknown) => {
    const result = await settings.update(patch);
    if (result.ok) {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send(IpcChannel.settingsChanged, result.settings);
      }
    }
    return result;
  });
}

void app.whenReady().then(async () => {
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
  await settings.load();
  registerIpc(settings);
  registerBluetoothIpc();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
