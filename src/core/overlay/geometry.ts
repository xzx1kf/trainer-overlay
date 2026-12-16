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

/**
 * How a panel arranges its contents (#57). Horizontal is the wide strip every
 * panel has; vertical is a tall, narrow column (metrics only) for the space
 * beside a video.
 */
export const OVERLAY_LAYOUTS = ['horizontal', 'vertical'] as const;
export type OverlayLayout = (typeof OVERLAY_LAYOUTS)[number];
export const DEFAULT_OVERLAY_LAYOUT: OverlayLayout = 'horizontal';

export function isOverlayLayout(value: unknown): value is OverlayLayout {
  return (OVERLAY_LAYOUTS as readonly unknown[]).includes(value);
}

/** A panel's size limits and default size in one layout. */
export interface OverlayPanelSize {
  minWidth: number;
  minHeight: number;
  defaultWidth: number;
  defaultHeight: number;
}

/** The horizontal sizes sit on the spec itself; other layouts are optional. */
export interface OverlayPanelSpec extends OverlayPanelSize {
  /** Name shown to the rider. */
  title: string;
  /** Where a panel without saved bounds goes on the primary display. */
  anchor: 'bottom-center' | 'bottom-right';
  /** Sizes in the vertical layout; a panel without them is horizontal only. */
  vertical?: OverlayPanelSize;
}

export const OVERLAY_PANEL_SPECS: Record<OverlayPanel, OverlayPanelSpec> = {
  // A strip along the bottom: wide, not tall. A timeline, so never vertical.
  graph: {
    title: 'Graph',
    minWidth: 240,
    minHeight: 70,
    defaultWidth: 480,
    defaultHeight: 120,
    anchor: 'bottom-center',
  },
  // Numbers in the corner, or a column down the side of a video.
  metrics: {
    title: 'Metrics',
    minWidth: 200,
    minHeight: 90,
    defaultWidth: 300,
    defaultHeight: 110,
    anchor: 'bottom-right',
    vertical: { minWidth: 110, minHeight: 260, defaultWidth: 140, defaultHeight: 340 },
  },
};

/** The layouts a panel offers, horizontal first. */
export function overlayLayouts(panel: OverlayPanel): OverlayLayout[] {
  return OVERLAY_PANEL_SPECS[panel].vertical ? ['horizontal', 'vertical'] : ['horizontal'];
}

/** A panel's sizes in `layout`; horizontal for a layout the panel doesn't offer. */
export function overlayPanelSize(panel: OverlayPanel, layout: OverlayLayout): OverlayPanelSize {
  const spec = OVERLAY_PANEL_SPECS[panel];
  if (layout === 'vertical' && spec.vertical) return spec.vertical;
  const { minWidth, minHeight, defaultWidth, defaultHeight } = spec;
  return { minWidth, minHeight, defaultWidth, defaultHeight };
}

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

/** Bounds as stored: whole pixels, at least the panel's minimum size in `layout`. */
export function validateOverlayBounds(
  value: unknown,
  panel: OverlayPanel,
  layout: OverlayLayout = DEFAULT_OVERLAY_LAYOUT,
): Validation<Rect> {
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
  const { title } = OVERLAY_PANEL_SPECS[panel];
  const { minWidth, minHeight } = overlayPanelSize(panel, layout);
  if (rect.width < minWidth || rect.height < minHeight) {
    const which = layout === 'vertical' ? ` (${layout})` : '';
    return {
      ok: false,
      error: `${title} overlay${which} must be at least ${minWidth}×${minHeight} px`,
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
  layout: OverlayLayout = DEFAULT_OVERLAY_LAYOUT,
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
  const size = overlayPanelSize(panel, layout);
  const width = Math.min(size.defaultWidth, primary.width);
  const height = Math.min(size.defaultHeight, primary.height);
  const x =
    spec.anchor === 'bottom-right'
      ? primary.x + Math.max(0, primary.width - width - MARGIN_PX)
      : primary.x + Math.max(0, Math.round((primary.width - width) / 2));
  return { x, y: primary.y + Math.max(0, primary.height - height - MARGIN_PX), width, height };
}

/**
 * Bounds after switching a panel to `layout` (#57): width and height swap,
 * so a wide strip becomes a tall column straight away, and the top-left
 * corner stays put. Grown to the new layout's minimum size if need be.
 * Doesn't look at the screens: see {@link keepOnScreen}.
 */
export function swapLayoutBounds(bounds: Rect, panel: OverlayPanel, layout: OverlayLayout): Rect {
  const { minWidth, minHeight } = overlayPanelSize(panel, layout);
  return {
    x: bounds.x,
    y: bounds.y,
    width: Math.max(bounds.height, minWidth),
    height: Math.max(bounds.width, minHeight),
  };
}

/**
 * Move `rect` (and shrink it, if it is bigger) so it lies wholly inside the
 * work area it overlaps most. Used after a layout swap, which can push a
 * window in a corner off the bottom or the side. Returns `rect` unchanged
 * when it is already inside, and `null` when it is on no work area at all.
 */
export function keepOnScreen(rect: Rect, workAreas: Rect[]): Rect | null {
  let home: Rect | null = null;
  let best = 0;
  for (const area of workAreas) {
    const o = overlap(rect, area);
    const shared = Math.max(0, o.width) * Math.max(0, o.height);
    if (shared > best) {
      best = shared;
      home = area;
    }
  }
  if (!home) return null;
  const width = Math.min(rect.width, home.width);
  const height = Math.min(rect.height, home.height);
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
  return {
    x: clamp(rect.x, home.x, home.x + home.width - width),
    y: clamp(rect.y, home.y, home.y + home.height - height),
    width,
    height,
  };
}
