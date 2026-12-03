/**
 * Overlay window geometry and opacity rules. Pure, so the main process (which
 * owns the window) and the settings validation share them, and they can be
 * unit tested without Electron.
 */
import type { Validation } from '../settings/settings';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Smallest overlay: still room for a graph strip and a row of metrics. */
export const OVERLAY_MIN_WIDTH = 240;
export const OVERLAY_MIN_HEIGHT = 100;
export const OVERLAY_DEFAULT_SIZE = { width: 420, height: 160 } as const;

export const OVERLAY_OPACITY_MIN = 0.4;
export const OVERLAY_OPACITY_MAX = 1;
export const OVERLAY_DEFAULT_OPACITY = 0.85;

/** At least this much of the overlay must be on a screen to count as visible. */
const MIN_VISIBLE_PX = 60;
/** Gap from the work-area edge for the default position. */
const MARGIN_PX = 24;

export function validateOverlayOpacity(value: unknown): Validation<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'Overlay opacity must be a number' };
  }
  if (value < OVERLAY_OPACITY_MIN || value > OVERLAY_OPACITY_MAX) {
    return {
      ok: false,
      error: `Overlay opacity must be between ${OVERLAY_OPACITY_MIN * 100} and ${OVERLAY_OPACITY_MAX * 100} %`,
    };
  }
  return { ok: true, value };
}

/** Bounds as stored: whole pixels, at least the minimum size. */
export function validateOverlayBounds(value: unknown): Validation<Rect> {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, error: 'Overlay bounds must be an object' };
  }
  const v = value as Record<string, unknown>;
  const keys = ['x', 'y', 'width', 'height'] as const;
  for (const key of keys) {
    if (typeof v[key] !== 'number' || !Number.isInteger(v[key])) {
      return { ok: false, error: `Overlay bounds ${key} must be a whole number` };
    }
  }
  const rect = { x: v['x'], y: v['y'], width: v['width'], height: v['height'] } as Rect;
  if (rect.width < OVERLAY_MIN_WIDTH || rect.height < OVERLAY_MIN_HEIGHT) {
    return {
      ok: false,
      error: `Overlay must be at least ${OVERLAY_MIN_WIDTH}×${OVERLAY_MIN_HEIGHT} px`,
    };
  }
  return { ok: true, value: rect };
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

/**
 * Where to put the overlay. Uses `saved` when enough of it is on one of the
 * displays' work areas (a monitor may have been unplugged since); otherwise
 * the default size in the bottom-right corner of the primary work area.
 * The size is capped to the work area it ends up on.
 */
export function placeOverlay(saved: Rect | null, workAreas: Rect[], primary: Rect): Rect {
  if (saved) {
    const home = workAreas.find((area) => {
      const o = overlap(saved, area);
      return (
        o.width >= Math.min(MIN_VISIBLE_PX, saved.width) &&
        o.height >= Math.min(MIN_VISIBLE_PX, saved.height)
      );
    });
    if (home) {
      return {
        ...saved,
        width: Math.min(saved.width, home.width),
        height: Math.min(saved.height, home.height),
      };
    }
  }
  const width = Math.min(OVERLAY_DEFAULT_SIZE.width, primary.width);
  const height = Math.min(OVERLAY_DEFAULT_SIZE.height, primary.height);
  return {
    x: primary.x + Math.max(0, primary.width - width - MARGIN_PX),
    y: primary.y + Math.max(0, primary.height - height - MARGIN_PX),
    width,
    height,
  };
}
