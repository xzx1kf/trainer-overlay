import { join } from 'node:path';
import { app, BrowserWindow, globalShortcut, ipcMain, shell } from 'electron';
import { IpcChannel, type AppInfo, type OverlayFrame } from '../preload/api';
import { attachBluetoothPicker, registerBluetoothIpc } from './bluetooth-picker';
import { guardWindowClose } from './close-guard';
import { OverlayWindow } from './overlay-window';
import { SettingsStore } from './settings-store';

const PRELOAD = join(import.meta.dirname, '../preload/index.cjs');

/** Toggles click-through on the overlay. Ctrl+Alt+O: unused by browsers and video apps. */
const CLICK_THROUGH_SHORTCUT = 'Control+Alt+O';

/** Load the renderer; `view` picks a page other than the main window (e.g. 'overlay'). */
function loadRenderer(win: BrowserWindow, view?: string): void {
  const devServerUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devServerUrl) {
    void win.loadURL(view ? `${devServerUrl}#${view}` : devServerUrl);
  } else {
    const file = join(import.meta.dirname, '../renderer/index.html');
    void win.loadFile(file, view ? { hash: view } : {});
  }
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 900,
    height: 600,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD,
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

  loadRenderer(win);
  return win;
}

function broadcast(channel: string, value: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, value);
}

function registerIpc(settings: SettingsStore, overlay: OverlayWindow): void {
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
      broadcast(IpcChannel.settingsChanged, result.settings);
      overlay.applySettings(result.settings);
    }
    return result;
  });

  ipcMain.handle(IpcChannel.setOverlayVisible, (_event, visible: unknown) => {
    if (typeof visible === 'boolean') overlay.setVisible(visible);
  });
  ipcMain.handle(IpcChannel.getOverlayStatus, () => overlay.status);
  // Live data is passed through untouched; the overlay only displays it.
  ipcMain.on(IpcChannel.publishOverlayFrame, (_event, frame: OverlayFrame) => {
    overlay.forward(frame);
  });
}

void app.whenReady().then(async () => {
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
  await settings.load();
  const overlay = new OverlayWindow({
    preload: PRELOAD,
    load: (win) => loadRenderer(win, 'overlay'),
    getSettings: () => settings.get(),
    saveBounds: (overlayBounds) =>
      void settings.update({ overlayBounds }).then((result) => {
        if (result.ok) broadcast(IpcChannel.settingsChanged, result.settings);
      }),
    broadcast: (status) => broadcast(IpcChannel.overlayStatus, status),
  });
  registerIpc(settings, overlay);
  registerBluetoothIpc();

  overlay.setShortcut(
    globalShortcut.register(CLICK_THROUGH_SHORTCUT, () => overlay.toggleClickThrough())
      ? CLICK_THROUGH_SHORTCUT
      : null,
  );

  // The overlay belongs to the main window: it goes when the main window does.
  createMainWindow().on('closed', () => overlay.destroy());
});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
