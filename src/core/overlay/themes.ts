/**
 * Overlay themes (#46). A theme only changes how the overlay windows look
 * (colours, fonts, sizes, tile shapes, line widths), never their layout or
 * behaviour, so every theme works at every window size. The CSS for each
 * theme lives in overlay.css as one block of custom properties; the few
 * values drawn on a canvas live here.
 */

export const OVERLAY_THEMES = ['classic', 'bold'] as const;
export type OverlayTheme = (typeof OVERLAY_THEMES)[number];

export function isOverlayTheme(value: unknown): value is OverlayTheme {
  return (OVERLAY_THEMES as readonly unknown[]).includes(value);
}

export interface OverlayThemeSpec {
  /** Name shown to the rider. */
  title: string;
  /** One line describing the look, for the theme picker. */
  description: string;
  /** Graph line widths in CSS px (canvas drawing can't read CSS). */
  graph: { powerLine: number; hrLine: number; cursor: number };
}

export const OVERLAY_THEME_SPECS: Record<OverlayTheme, OverlayThemeSpec> = {
  classic: {
    title: 'Classic',
    description: 'Light text on a translucent dark panel',
    graph: { powerLine: 1.5, hrLine: 1.5, cursor: 1 },
  },
  bold: {
    title: 'Bold HUD',
    description: 'Big numbers on solid tiles, power coloured by zone',
    graph: { powerLine: 2.5, hrLine: 2.5, cursor: 2 },
  },
};

export const DEFAULT_OVERLAY_THEME: OverlayTheme = 'classic';
