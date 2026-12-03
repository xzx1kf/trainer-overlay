/**
 * Overlay window geometry and opacity rules. Pure, so the main process (which
 * owns the windows) and the settings validation share them, and they can be
 * unit tested without Electron.
 *
 * There are two overlay windows ("panels"): the workout graph and the
 * metrics. Each has its own size limits and default spot, so they can be
 * placed separately over a video.
 */
import type { Validation } from '../settings/settings';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const OVERLAY_PANELS = ['graph', 'metrics'] as const;
export type OverlayPanel = (typeof OVERLAY_PANELS)[number];

export function isOverlayPanel(value: unknown): value is OverlayPanel {
  return (OVERLAY_PANELS as readonly unknown[]).includes(value);
}

export interface OverlayPanelSpec {
  /** Name shown to the rider. */
  title: string;
  minWidth: number;
  minHeight: number;
  defaultWidth: number;
  defaultHeight: number;
  /** Where a panel without saved bounds goes on the primary display. */
  anchor: 'bottom-center' | 'bottom-right';
}

export const OVERLAY_PANEL_SPECS: Record<OverlayPanel, OverlayPanelSpec> = {
  // A strip along the bottom: wide, not tall.
  graph: {
    title: 'Graph',
    minWidth: 240,
    minHeight: 70,
    defaultWidth: 480,
    defaultHeight: 120,
    anchor: 'bottom-center',
  },
  // Numbers in the corner.
  metrics: {
    title: 'Metrics',
    minWidth: 200,
    minHeight: 90,
    defaultWidth: 300,
    defaultHeight: 110,
    anchor: 'bottom-right',
  },
};

export const OVERLAY_OPACITY_MIN = 0.4;
export const OVERLAY_OPACITY_MAX = 1;
export const OVERLAY_DEFAULT_OPACITY = 0.85;

/** At least this much of an overlay must be on a screen to count as visible. */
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

/** Bounds as stored: whole pixels, at least the panel's minimum size. */
export function validateOverlayBounds(value: unknown, panel: OverlayPanel): Validation<Rect> {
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
  const { minWidth, minHeight, title } = OVERLAY_PANEL_SPECS[panel];
  if (rect.width < minWidth || rect.height < minHeight) {
    return {
      ok: false,
      error: `${title} overlay must be at least ${minWidth}×${minHeight} px`,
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
 * Where to put a panel. Uses `saved` when enough of it is on one of the
 * displays' work areas (a monitor may have been unplugged since); otherwise
 * the panel's default size and spot on the primary work area. The size is
 * capped to the work area it ends up on.
 */
export function placeOverlay(
  panel: OverlayPanel,
  saved: Rect | null,
  workAreas: Rect[],
  primary: Rect,
): Rect {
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
  const spec = OVERLAY_PANEL_SPECS[panel];
  const width = Math.min(spec.defaultWidth, primary.width);
  const height = Math.min(spec.defaultHeight, primary.height);
  const x =
    spec.anchor === 'bottom-right'
      ? primary.x + Math.max(0, primary.width - width - MARGIN_PX)
      : primary.x + Math.max(0, Math.round((primary.width - width) / 2));
  return { x, y: primary.y + Math.max(0, primary.height - height - MARGIN_PX), width, height };
}
