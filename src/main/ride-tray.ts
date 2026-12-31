import type { RideStatus } from '../preload/api';

/** Pure decisions for the tray and the main window during a ride (#64). No Electron here. */

const active = (status: RideStatus) => status === 'running' || status === 'paused';

/**
 * What to do with the main window when the ride goes from `prev` to `next`:
 * minimise it when a ride starts (if the rider wants that), restore it when
 * the ride ends (finished, or ended early) if we minimised it.
 */
export function windowActionFor(
  prev: RideStatus,
  next: RideStatus,
  options: { minimizeOnStart: boolean; minimizedForRide: boolean },
): 'minimize' | 'restore' | null {
  if (!active(prev) && next === 'running') return options.minimizeOnStart ? 'minimize' : null;
  if (active(prev) && !active(next)) return options.minimizedForRide ? 'restore' : null;
  return null;
}

export type TrayItemId =
  'show' | 'pause' | 'resume' | 'hideOverlays' | 'showOverlays' | 'endRide' | 'quit';

export type TrayMenuEntry = { id: TrayItemId; label: string } | 'separator';

/** The tray menu for the ride's state. Ride items only appear while a ride is running or paused. */
export function trayMenuItems(status: RideStatus, overlaysShowing: boolean): TrayMenuEntry[] {
  const items: TrayMenuEntry[] = [{ id: 'show', label: 'Show main window' }];
  if (active(status)) {
    items.push('separator');
    items.push(
      status === 'running'
        ? { id: 'pause', label: 'Pause ride' }
        : { id: 'resume', label: 'Resume ride' },
    );
    items.push(
      overlaysShowing
        ? { id: 'hideOverlays', label: 'Hide overlays' }
        : { id: 'showOverlays', label: 'Show overlays' },
    );
    items.push({ id: 'endRide', label: 'End ride' });
  }
  items.push('separator', { id: 'quit', label: 'Quit trainer-overlay' });
  return items;
}

/** Hover text for the tray icon. */
export function trayTooltip(status: RideStatus): string {
  switch (status) {
    case 'running':
      return 'trainer-overlay: riding';
    case 'paused':
      return 'trainer-overlay: paused';
    default:
      return 'trainer-overlay';
  }
}

/**
 * The tray icon, also the source of build/icon.ico (`npm run icon`): a blue
 * rounded square with three white bars, like a workout's intervals.
 * BGRA pixels, `size` × `size`, for `nativeImage.createFromBitmap`.
 */
export function trayIconPixels(size: number): Buffer {
  const buf = Buffer.alloc(size * size * 4);
  const radius = size * 0.22;
  // Bars: [left, right, top] as fractions of the size; all end at 78 %.
  const bars = [
    [0.2, 0.36, 0.5],
    [0.42, 0.58, 0.26],
    [0.64, 0.8, 0.4],
  ];
  const bottom = 0.78;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      // Distance outside the rounded square's inner rectangle.
      const dx = Math.max(radius - cx, 0, cx - (size - radius));
      const dy = Math.max(radius - cy, 0, cy - (size - radius));
      const inside = Math.hypot(dx, dy) <= radius;
      if (!inside) continue;
      const fx = cx / size;
      const fy = cy / size;
      const onBar = bars.some(([l, r, t]) => fx >= l! && fx <= r! && fy >= t! && fy <= bottom);
      const i = (y * size + x) * 4;
      if (onBar) {
        buf[i] = 255;
        buf[i + 1] = 255;
        buf[i + 2] = 255;
      } else {
        // #2563eb as B, G, R.
        buf[i] = 0xeb;
        buf[i + 1] = 0x63;
        buf[i + 2] = 0x25;
      }
      buf[i + 3] = 255;
    }
  }
  return buf;
}
