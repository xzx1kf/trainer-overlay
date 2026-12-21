import { BrowserWindow, screen } from 'electron';
import {
  keepOnScreen,
  OVERLAY_PANEL_SPECS,
  OVERLAY_PANELS,
  overlayPanelSize,
  placeOverlay,
  swapLayoutBounds,
  type OverlayLayout,
  type OverlayPanel,
  type OverlayPanelSettings,
  type Rect,
  type Settings,
} from '../core';
import {
  IpcChannel,
  type OverlayFrame,
  type OverlayStatus,
  type RideCommand,
} from '../preload/api';

export interface OverlaysOptions {
  preload: string;
  /** Load the renderer's view for `panel` into the window. */
  load(win: BrowserWindow, panel: OverlayPanel): void;
  getSettings(): Settings;
  /** Persist part of one panel's settings (bounds after a move, enabled after show/hide). */
  savePanel(panel: OverlayPanel, patch: Partial<OverlayPanelSettings>): void;
  /** Tell every window the status changed. */
  broadcast(status: OverlayStatus): void;
}

function sameRect(a: Rect, b: Rect | null): boolean {
  return b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Wait this long after the last move/resize before saving bounds. */
const SAVE_DELAY_MS = 400;

/**
 * One always-on-top overlay window (the graph or the metrics). Created on
 * first show and kept (hidden) afterwards, so it reopens where it was.
 *
 * - frameless and transparent, at the `screen-saver` level so it stays above
 *   a browser in fullscreen
 * - never in the taskbar and never focused, so it doesn't take keys from the video
 */
class OverlayWindow {
  private win: BrowserWindow | null = null;
  /** The layout the window is sized for (its minimum size depends on it). */
  private layout: OverlayLayout | null = null;
  visible = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly panel: OverlayPanel,
    private readonly options: OverlaysOptions,
    /** Called each time the page (re)loads, to bring it up to date. */
    private readonly onLoaded: (win: BrowserWindow) => void,
  ) {}

  get window(): BrowserWindow | null {
    return this.win;
  }

  show(): void {
    const win = this.win ?? this.create();
    // showInactive: appear without taking focus from the video.
    if (win.webContents.isLoading()) win.once('ready-to-show', () => win.showInactive());
    else win.showInactive();
    // Some apps raise themselves when going fullscreen; reassert the level.
    win.setAlwaysOnTop(true, 'screen-saver');
    this.visible = true;
  }

  hide(): void {
    this.win?.hide();
    this.visible = false;
  }

  /** Apply settings that changed elsewhere (opacity, layout, or bounds reset to default). */
  applySettings(settings: Settings): void {
    if (!this.win) return;
    const own = settings.overlays[this.panel];
    this.win.setOpacity(own.opacity);
    if (own.layout !== this.layout) this.applyLayout(this.win, own.layout, own.bounds);
    else if (own.bounds === null) this.win.setBounds(this.placement(settings));
  }

  /**
   * Switch the window to `layout` (#57). The settings have already swapped
   * the saved bounds; a window still at its default spot is swapped here.
   * Either way the result is moved fully onto its screen and saved, since a
   * tall window in a bottom corner would otherwise hang off the bottom.
   */
  private applyLayout(win: BrowserWindow, layout: OverlayLayout, saved: Rect | null): void {
    const before = overlayPanelSize(this.panel, this.layout ?? layout);
    const after = overlayPanelSize(this.panel, layout);
    // Relax the minimum to fit both layouts while resizing, then tighten it.
    win.setMinimumSize(
      Math.min(before.minWidth, after.minWidth),
      Math.min(before.minHeight, after.minHeight),
    );
    const wanted = saved ?? swapLayoutBounds(win.getBounds(), this.panel, layout);
    const displays = screen.getAllDisplays().map((d) => d.workArea);
    const bounds =
      keepOnScreen(wanted, displays) ??
      placeOverlay(this.panel, null, displays, screen.getPrimaryDisplay().workArea, layout);
    win.setBounds(bounds);
    win.setMinimumSize(after.minWidth, after.minHeight);
    this.layout = layout;
    if (!sameRect(bounds, saved)) this.options.savePanel(this.panel, { bounds });
  }

  send(channel: string, value: unknown): void {
    this.win?.webContents.send(channel, value);
  }

  destroy(): void {
    clearTimeout(this.saveTimer);
    this.win?.destroy();
    this.win = null;
    this.layout = null;
    this.visible = false;
  }

  private create(): BrowserWindow {
    const settings = this.options.getSettings();
    const spec = OVERLAY_PANEL_SPECS[this.panel];
    this.layout = settings.overlays[this.panel].layout;
    const size = overlayPanelSize(this.panel, this.layout);
    const win = new BrowserWindow({
      ...this.placement(settings),
      minWidth: size.minWidth,
      minHeight: size.minHeight,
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
      title: `trainer-overlay: ${spec.title}`,
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setOpacity(settings.overlays[this.panel].opacity);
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
      this.layout = null;
      this.visible = false;
    });
    win.webContents.on('did-finish-load', () => this.onLoaded(win));

    this.win = win;
    this.options.load(win, this.panel);
    return win;
  }

  private placement(settings: Settings) {
    const displays = screen.getAllDisplays().map((d) => d.workArea);
    const own = settings.overlays[this.panel];
    return placeOverlay(
      this.panel,
      own.bounds,
      displays,
      screen.getPrimaryDisplay().workArea,
      own.layout,
    );
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      if (!this.win || this.win.isDestroyed()) return;
      const { x, y, width, height } = this.win.getBounds();
      this.options.savePanel(this.panel, { bounds: { x, y, width, height } });
    }, SAVE_DELAY_MS);
  }
}

/**
 * The overlay windows (graph and metrics) and what they share: click-through,
 * the shortcuts shown in their top bars, and the latest live data.
 */
export class Overlays {
  private readonly windows: Record<OverlayPanel, OverlayWindow>;
  private clickThrough = false;
  private shortcut: string | null = null;
  private rideShortcuts: Record<RideCommand, string | null> = {
    togglePause: null,
    skipForward: null,
    skipBack: null,
    intensityUp: null,
    intensityDown: null,
  };
  /** Latest live data, replayed to an overlay when its page (re)loads. */
  private lastFrame: OverlayFrame | null = null;
  /** Panels hidden from the tray, to bring back with showAgain(). */
  private hiddenForNow: OverlayPanel[] = [];

  constructor(private readonly options: OverlaysOptions) {
    const make = (panel: OverlayPanel) =>
      new OverlayWindow(panel, options, (win) => {
        this.applyClickThrough(win);
        // The main window only publishes on change: catch a new page up.
        if (this.lastFrame) win.webContents.send(IpcChannel.overlayFrame, this.lastFrame);
      });
    this.windows = { graph: make('graph'), metrics: make('metrics') };
  }

  get status(): OverlayStatus {
    return {
      visible: { graph: this.windows.graph.visible, metrics: this.windows.metrics.visible },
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

  /**
   * Show or hide one panel because the rider asked to. Remembered as the
   * panel's `enabled` setting, so the next ride shows the same panels.
   */
  setVisible(panel: OverlayPanel, visible: boolean): void {
    if (visible) this.windows[panel].show();
    else this.windows[panel].hide();
    if (this.options.getSettings().overlays[panel].enabled !== visible) {
      this.options.savePanel(panel, { enabled: visible });
    }
    this.notify();
  }

  /** At least one overlay window is showing. */
  get anyVisible(): boolean {
    return OVERLAY_PANELS.some((panel) => this.windows[panel].visible);
  }

  /**
   * Hide the overlays for now (tray menu), without changing which panels are
   * switched on for rides: unlike setVisible, nothing is saved.
   */
  hideForNow(): void {
    this.hiddenForNow = OVERLAY_PANELS.filter((panel) => this.windows[panel].visible);
    for (const panel of this.hiddenForNow) this.windows[panel].hide();
    this.notify();
  }

  /** Bring back what hideForNow() hid, or else the panels switched on for rides. */
  showAgain(): void {
    if (this.hiddenForNow.length === 0) {
      this.showForRide();
      return;
    }
    for (const panel of this.hiddenForNow) this.windows[panel].show();
    this.hiddenForNow = [];
    this.notify();
  }

  /** A ride started: show the panels the rider has switched on. */
  showForRide(): void {
    this.hiddenForNow = [];
    const { overlays } = this.options.getSettings();
    for (const panel of OVERLAY_PANELS) if (overlays[panel].enabled) this.windows[panel].show();
    this.notify();
  }

  /**
   * The pointer moved on or off the ride controls of the overlay showing in
   * `contents`. On them the window takes clicks even in click-through mode;
   * off them, click-through (if on) comes back.
   */
  setInteractive(contents: Electron.WebContents, interactive: boolean): void {
    for (const panel of OVERLAY_PANELS) {
      const win = this.windows[panel].window;
      if (win && !win.isDestroyed() && win.webContents === contents) {
        win.setIgnoreMouseEvents(interactive ? false : this.clickThrough, { forward: true });
      }
    }
  }

  toggleClickThrough(): void {
    this.clickThrough = !this.clickThrough;
    for (const panel of OVERLAY_PANELS) {
      const win = this.windows[panel].window;
      if (win) this.applyClickThrough(win);
    }
    this.notify();
  }

  applySettings(settings: Settings): void {
    for (const panel of OVERLAY_PANELS) this.windows[panel].applySettings(settings);
  }

  forward(frame: OverlayFrame): void {
    this.lastFrame = frame;
    for (const panel of OVERLAY_PANELS) this.windows[panel].send(IpcChannel.overlayFrame, frame);
  }

  destroy(): void {
    for (const panel of OVERLAY_PANELS) this.windows[panel].destroy();
  }

  private applyClickThrough(win: BrowserWindow): void {
    // forward: still deliver mouse moves, so the page can react to hover later.
    win.setIgnoreMouseEvents(this.clickThrough, { forward: true });
    win.webContents.send(IpcChannel.overlayStatus, this.status);
  }

  private notify(): void {
    this.options.broadcast(this.status);
  }
}
