import { readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  powerSaveBlocker,
  safeStorage,
  shell,
} from 'electron';
import {
  IpcChannel,
  isRideCommand,
  isRideStatus,
  MAX_WORKOUT_FILE_BYTES,
  RIDE_COMMANDS,
  type AppInfo,
  type OverlayFrame,
  type RideCommand,
  type WorkoutFile,
} from '../preload/api';
import { isOverlayPanel } from '../core';
import { attachBluetoothPicker, registerBluetoothIpc } from './bluetooth-picker';
import { guardWindowClose } from './close-guard';
import { Overlays } from './overlay-window';
import { IntervalsService } from './intervals/service';
import { KeepAwake } from './keep-awake';
import { RideFiles } from './ride-files';
import { SettingsStore } from './settings-store';
import { SettingsWindow } from './settings-window';
import { RideTray } from './tray';

const PRELOAD = join(import.meta.dirname, '../preload/index.cjs');

/** Toggles click-through on the overlay. Ctrl+Alt+O: unused by browsers and video apps. */
const CLICK_THROUGH_SHORTCUT = 'Control+Alt+O';

/**
 * Global ride controls, usable while a fullscreen video has focus. Letters
 * rather than arrows: some graphics drivers rotate the screen on Ctrl+Alt+arrow.
 */
const RIDE_SHORTCUTS: Record<RideCommand, string> = {
  togglePause: 'Control+Alt+P',
  skipForward: 'Control+Alt+N',
  skipBack: 'Control+Alt+B',
  intensityUp: 'Control+Alt+=',
  intensityDown: 'Control+Alt+-',
};

/** The main window: owns the trainer connection and the ride. */
let mainWindow: BrowserWindow | null = null;
/** The tray icon; minimises and restores the main window around a ride. */
let tray: RideTray | null = null;
/** Keeps the screen on and the PC awake while a ride runs (#51). */
const keepAwake = new KeepAwake(powerSaveBlocker);

function sendRideCommand(command: RideCommand): void {
  mainWindow?.webContents.send(IpcChannel.rideCommand, command);
}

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
      // This window runs the ride (player tick, ERG ramps, recording) and is
      // usually hidden behind a fullscreen video. Chromium would slow its timers
      // to as little as once a minute while hidden, freezing the ride's
      // recording (found in #38: a 40 s ride saved with 7 s of data).
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  // A file dropped outside the drop zone would otherwise replace the app's page.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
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

function registerIpc(
  settings: SettingsStore,
  overlay: Overlays,
  rides: RideFiles,
  intervals: IntervalsService,
  settingsWindow: SettingsWindow,
): void {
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

  ipcMain.handle(IpcChannel.setOverlayVisible, (_event, panel: unknown, visible: unknown) => {
    if (isOverlayPanel(panel) && typeof visible === 'boolean') overlay.setVisible(panel, visible);
  });
  ipcMain.handle(IpcChannel.showOverlaysForRide, () => overlay.showForRide());
  ipcMain.on(IpcChannel.setOverlayInteractive, (event, interactive: unknown) => {
    if (typeof interactive === 'boolean') overlay.setInteractive(event.sender, interactive);
  });
  ipcMain.handle(IpcChannel.getOverlayStatus, () => overlay.status);
  ipcMain.handle(IpcChannel.openWorkoutFile, async (event): Promise<WorkoutFile | null> => {
    const owner = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: 'Open workout',
      filters: [{ name: 'Zwift workout (.zwo)', extensions: ['zwo'] }],
      properties: ['openFile' as const],
    };
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    const path = result.filePaths[0];
    if (result.canceled || !path) return null;
    const { size } = await stat(path);
    if (size > MAX_WORKOUT_FILE_BYTES) {
      throw new Error(`${basename(path)} is too large for a workout file (${size} bytes)`);
    }
    return { fileName: basename(path), text: await readFile(path, 'utf8') };
  });

  // Ride controls clicked in the overlay run in the main window, which owns the ride.
  ipcMain.on(IpcChannel.sendRideCommand, (_event, command: unknown) => {
    if (isRideCommand(command)) sendRideCommand(command);
  });

  // End ride on the overlay: the main window ends and saves it, as for its own button.
  ipcMain.on(IpcChannel.requestEndRide, () => {
    mainWindow?.webContents.send(IpcChannel.endRide);
  });

  // Only the main window runs a ride, so only it reports one.
  ipcMain.on(IpcChannel.rideStatus, (event, status: unknown) => {
    if (event.sender === mainWindow?.webContents && isRideStatus(status)) {
      tray?.setRideStatus(status);
      keepAwake.setRideStatus(status);
    }
  });

  // Ride files: main validates the bytes and picks the name and folder.
  ipcMain.handle(IpcChannel.saveRide, async (_event, bytes: unknown, info: unknown) => {
    const saved = await rides.save(bytes, info);
    // Upload in the background; the renderer follows progress via rideUpload.
    void intervals.rideSaved(saved);
    return saved;
  });
  ipcMain.handle(IpcChannel.exportRide, (_event, path: unknown) => rides.exportFile(path));
  ipcMain.handle(IpcChannel.showRideInFolder, (_event, path: unknown) => rides.showInFolder(path));
  ipcMain.handle(IpcChannel.openRidesFolder, () => rides.openFolder());

  ipcMain.handle(IpcChannel.openSettingsWindow, () => settingsWindow.open(mainWindow));

  // Live data is passed through untouched; the overlay only displays it.
  ipcMain.on(IpcChannel.publishOverlayFrame, (_event, frame: OverlayFrame) => {
    overlay.forward(frame);
  });
}

async function start(): Promise<void> {
  const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'));
  await settings.load();
  const overlay = new Overlays({
    preload: PRELOAD,
    load: (win, panel) => loadRenderer(win, `overlay-${panel}`),
    getSettings: () => settings.get(),
    savePanel: (panel, patch) =>
      void settings.update({ overlays: { [panel]: patch } }).then((result) => {
        if (result.ok) broadcast(IpcChannel.settingsChanged, result.settings);
      }),
    broadcast: (status) => {
      broadcast(IpcChannel.overlayStatus, status);
      tray?.refresh();
    },
  });
  const rides = new RideFiles({
    dir: join(app.getPath('documents'), 'trainer-overlay', 'rides'),
    chooseExportPath: async (defaultName) => {
      const options = {
        title: 'Export ride',
        defaultPath: join(app.getPath('downloads'), defaultName),
        filters: [{ name: 'FIT activity (.fit)', extensions: ['fit'] }],
      };
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options);
      return result.canceled ? undefined : result.filePath;
    },
    showItemInFolder: (path) => shell.showItemInFolder(path),
    openPath: (path) => shell.openPath(path),
  });
  const intervals = new IntervalsService({
    keyFile: join(app.getPath('userData'), 'intervals-key.json'),
    queueFile: join(app.getPath('userData'), 'intervals-uploads.json'),
    crypto: {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptString(plain),
      decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher)),
    },
    // A generic client name: nothing about the rider.
    userAgent: `trainer-overlay/${app.getVersion()}`,
    autoUpload: () => settings.get().intervalsAutoUpload,
    broadcast,
  });
  await intervals.start();
  app.on('will-quit', () => intervals.dispose());
  const settingsWindow = new SettingsWindow({
    preload: PRELOAD,
    load: (win) => loadRenderer(win, 'settings'),
  });
  registerIpc(settings, overlay, rides, intervals, settingsWindow);
  registerBluetoothIpc();

  overlay.setShortcut(
    globalShortcut.register(CLICK_THROUGH_SHORTCUT, () => overlay.toggleClickThrough())
      ? CLICK_THROUGH_SHORTCUT
      : null,
  );

  const registered = {} as Record<RideCommand, string | null>;
  for (const command of RIDE_COMMANDS) {
    const accelerator = RIDE_SHORTCUTS[command];
    registered[command] = globalShortcut.register(accelerator, () => sendRideCommand(command))
      ? accelerator
      : null;
  }
  overlay.setRideShortcuts(registered);

  tray = new RideTray({
    getMainWindow: () => mainWindow,
    minimizeOnStart: () => settings.get().minimizeOnRideStart,
    sendCommand: sendRideCommand,
    endRide: () => mainWindow?.webContents.send(IpcChannel.endRide),
    overlaysShowing: () => overlay.anyVisible,
    hideOverlays: () => overlay.hideForNow(),
    showOverlays: () => overlay.showAgain(),
    quit: () => app.quit(),
  });
  app.on('will-quit', () => tray?.destroy());

  mainWindow = createMainWindow();
  // The ride lives in this window's renderer: if it dies, so does the ride.
  mainWindow.webContents.on('render-process-gone', () => keepAwake.release());
  // The overlay belongs to the main window: it goes when the main window does.
  mainWindow.on('closed', () => {
    mainWindow = null;
    keepAwake.release();
    overlay.destroy();
    tray?.destroy();
  });
}

// Matches appId in electron-builder.yml, so Windows groups the installed app's windows
// with its Start menu shortcut and taskbar pin.
if (app.isPackaged) app.setAppUserModelId('io.github.xzx1kf.trainer-overlay');

// One copy per user-data folder (#76): a second would share the settings and upload
// queue, without the global shortcuts. It exits here and the first shows its window.
if (app.requestSingleInstanceLock()) {
  // Before the tray exists the app is still starting, and its window is about to show.
  app.on('second-instance', () => tray?.bringBackMainWindow());

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    keepAwake.release();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  void app.whenReady().then(start);
} else {
  app.quit();
}
