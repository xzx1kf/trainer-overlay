import { BrowserWindow, screen } from 'electron';
import { OVERLAY_MIN_HEIGHT, OVERLAY_MIN_WIDTH, placeOverlay, type Settings } from '../core';
import {
  IpcChannel,
  type OverlayFrame,
  type OverlayStatus,
  type RideCommand,
} from '../preload/api';

export interface OverlayWindowOptions {
  preload: string;
  /** Load the renderer's overlay view into the window. */
  load(win: BrowserWindow): void;
  getSettings(): Settings;
  /** Persist the overlay's bounds after the user moves or resizes it. */
  saveBounds(bounds: Settings['overlayBounds']): void;
  /** Tell every window the status changed. */
  broadcast(status: OverlayStatus): void;
}

/** Wait this long after the last move/resize before saving bounds. */
const SAVE_DELAY_MS = 400;

/**
 * The always-on-top overlay that sits over a video. Created on first show
 * and kept (hidden) afterwards, so it reopens where it was.
 *
 * - frameless and transparent, at the `screen-saver` level so it stays above
 *   a browser in fullscreen
 * - never in the taskbar and never focused, so it doesn't take keys from the video
 * - click-through on demand, so clicks reach the video underneath
 */
export class OverlayWindow {
  private win: BrowserWindow | null = null;
  private visible = false;
  private clickThrough = false;
  private shortcut: string | null = null;
  private rideShortcuts: Record<RideCommand, string | null> = {
    togglePause: null,
    skipForward: null,
    skipBack: null,
  };
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Latest live data, replayed to the overlay when its page (re)loads. */
  private lastFrame: OverlayFrame | null = null;

  constructor(private readonly options: OverlayWindowOptions) {}

  get status(): OverlayStatus {
    return {
      visible: this.visible,
      clickThrough: this.clickThrough,
      clickThroughShortcut: this.shortcut,
      rideShortcuts: this.rideShortcuts,
    };
  }

  /** Record which global shortcut toggles click-through (for display). */
  setShortcut(accelerator: string | null): void {
    this.shortcut = accelerator;
    this.notify();
  }

  /** Record the ride-control shortcuts that were registered (for display). */
  setRideShortcuts(shortcuts: Record<RideCommand, string | null>): void {
    this.rideShortcuts = shortcuts;
    this.notify();
  }

  setVisible(visible: boolean): void {
    if (visible) {
      const win = this.win ?? this.create();
      // showInactive: appear without taking focus from the video.
      if (win.webContents.isLoading()) win.once('ready-to-show', () => win.showInactive());
      else win.showInactive();
      // Some apps raise themselves when going fullscreen; reassert the level.
      win.setAlwaysOnTop(true, 'screen-saver');
    } else {
      this.win?.hide();
    }
    this.visible = visible;
    this.notify();
  }

  toggleClickThrough(): void {
    this.clickThrough = !this.clickThrough;
    this.applyClickThrough();
    this.notify();
  }

  /** Apply settings that changed elsewhere (opacity, or bounds reset to default). */
  applySettings(settings: Settings): void {
    if (!this.win) return;
    this.win.setOpacity(settings.overlayOpacity);
    if (settings.overlayBounds === null) this.win.setBounds(this.placement(settings));
  }

  forward(frame: OverlayFrame): void {
    this.lastFrame = frame;
    this.win?.webContents.send(IpcChannel.overlayFrame, frame);
  }

  destroy(): void {
    clearTimeout(this.saveTimer);
    this.win?.destroy();
    this.win = null;
  }

  private create(): BrowserWindow {
    const settings = this.options.getSettings();
    const win = new BrowserWindow({
      ...this.placement(settings),
      minWidth: OVERLAY_MIN_WIDTH,
      minHeight: OVERLAY_MIN_HEIGHT,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      show: false,
      title: 'trainer-overlay',
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setOpacity(settings.overlayOpacity);
    // On Windows with display scaling, a frameless transparent window comes
    // out a few px larger than asked (475×205 → 482×208 at 125 %), so a
    // saved size would creep on every restart. Setting the bounds again is exact
    // to within 1 px of rounding, which settles after one save.
    win.setBounds(this.placement(settings));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Never navigate away from the overlay page (e.g. a file dropped on it).
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.on('moved', () => this.scheduleSave());
    win.on('resized', () => this.scheduleSave());
    win.on('closed', () => {
      this.win = null;
      this.visible = false;
    });
    win.webContents.on('did-finish-load', () => {
      this.applyClickThrough();
      // The main window only publishes on change: catch a new page up.
      if (this.lastFrame) win.webContents.send(IpcChannel.overlayFrame, this.lastFrame);
    });

    this.win = win;
    this.options.load(win);
    return win;
  }

  private placement(settings: Settings) {
    const displays = screen.getAllDisplays().map((d) => d.workArea);
    return placeOverlay(settings.overlayBounds, displays, screen.getPrimaryDisplay().workArea);
  }

  private applyClickThrough(): void {
    if (!this.win) return;
    // forward: still deliver mouse moves, so the page can react to hover later.
    this.win.setIgnoreMouseEvents(this.clickThrough, { forward: true });
    this.win.webContents.send(IpcChannel.overlayStatus, this.status);
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (!this.win || this.win.isDestroyed()) return;
      const { x, y, width, height } = this.win.getBounds();
      this.options.saveBounds({ x, y, width, height });
    }, SAVE_DELAY_MS);
  }

  private notify(): void {
    this.options.broadcast(this.status);
  }
}
