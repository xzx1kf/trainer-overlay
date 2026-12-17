import { BrowserWindow, shell } from 'electron';

export interface SettingsWindowOptions {
  preload: string;
  /** Load the renderer's settings view into the window. */
  load(win: BrowserWindow): void;
}

/**
 * The Settings window: rider data, overlays, intervals.icu and other things
 * set once. A child of the main window, so it closes with it and stays above
 * it. Only one at a time: opening it again brings the open one to the front.
 */
export class SettingsWindow {
  private win: BrowserWindow | null = null;

  constructor(private readonly options: SettingsWindowOptions) {}

  open(parent: BrowserWindow | null): void {
    if (this.win) {
      if (this.win.isMinimized()) this.win.restore();
      this.win.focus();
      return;
    }

    const win = new BrowserWindow({
      ...(parent ? { parent } : {}),
      width: 860,
      height: 620,
      minWidth: 600,
      minHeight: 420,
      title: 'Settings',
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.win = win;

    win.once('ready-to-show', () => win.show());
    win.on('closed', () => {
      if (this.win === win) this.win = null;
    });
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://') || url.startsWith('http://')) {
        void shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    this.options.load(win);
  }
}
