import { Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import type { RideCommand, RideStatus } from '../preload/api';
import {
  trayIconPixels,
  trayMenuItems,
  trayTooltip,
  windowActionFor,
  type TrayItemId,
} from './ride-tray';

export interface RideTrayOptions {
  getMainWindow(): BrowserWindow | null;
  minimizeOnStart(): boolean;
  /** Run a ride control in the main window. */
  sendCommand(command: RideCommand): void;
  /** Ask the main window to end the ride (it saves the file). */
  endRide(): void;
  overlaysShowing(): boolean;
  hideOverlays(): void;
  showOverlays(): void;
  /** Quit the app (closes the main window, which releases the trainer first). */
  quit(): void;
}

/**
 * The tray icon and its menu, and the main window's minimise/restore around
 * a ride (#64). The icon stays while the app runs; it doesn't keep the app
 * alive: closing the main window still quits.
 */
export class RideTray {
  private readonly tray: Tray;
  private status: RideStatus = 'none';
  private minimizedForRide = false;

  constructor(private readonly options: RideTrayOptions) {
    const image = nativeImage.createFromBitmap(trayIconPixels(16), { width: 16, height: 16 });
    image.addRepresentation({
      scaleFactor: 2,
      width: 32,
      height: 32,
      buffer: trayIconPixels(32),
    });
    this.tray = new Tray(image);
    this.tray.on('click', () => this.showMainWindow());
    this.refresh();
  }

  /** The main window reported a new ride state. */
  setRideStatus(next: RideStatus): void {
    if (next === this.status) return;
    const action = windowActionFor(this.status, next, {
      minimizeOnStart: this.options.minimizeOnStart(),
      minimizedForRide: this.minimizedForRide,
    });
    this.status = next;
    const win = this.options.getMainWindow();
    if (action === 'minimize' && win) {
      win.minimize();
      this.minimizedForRide = true;
    } else if (action === 'restore') {
      this.minimizedForRide = false;
      this.showMainWindow();
    }
    this.refresh();
  }

  /** Rebuild the menu (ride state or overlay visibility changed). */
  refresh(): void {
    if (this.tray.isDestroyed()) return;
    const template = trayMenuItems(this.status, this.options.overlaysShowing()).map((entry) =>
      entry === 'separator'
        ? { type: 'separator' as const }
        : { label: entry.label, click: () => this.run(entry.id) },
    );
    this.tray.setContextMenu(Menu.buildFromTemplate(template));
    this.tray.setToolTip(trayTooltip(this.status));
  }

  /** The user asked for the main window: show it, and don't restore it again at ride end. */
  bringBackMainWindow(): void {
    this.minimizedForRide = false;
    this.showMainWindow();
  }

  destroy(): void {
    if (!this.tray.isDestroyed()) this.tray.destroy();
  }

  private showMainWindow(): void {
    const win = this.options.getMainWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  private run(id: TrayItemId): void {
    switch (id) {
      case 'show':
        this.bringBackMainWindow();
        break;
      case 'pause':
      case 'resume':
        this.options.sendCommand('togglePause');
        break;
      case 'hideOverlays':
        this.options.hideOverlays();
        break;
      case 'showOverlays':
        this.options.showOverlays();
        break;
      case 'endRide':
        this.options.endRide();
        break;
      case 'quit':
        this.options.quit();
        break;
    }
  }
}
