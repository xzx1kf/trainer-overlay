import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OVERLAY_THEME,
  isOverlayTheme,
  OVERLAY_THEME_SPECS,
  OVERLAY_THEMES,
} from '../src/core';

const css = readFileSync(
  new URL('../src/renderer/src/overlay/overlay.css', import.meta.url),
  'utf8',
);

describe('overlay themes (#46)', () => {
  it('has a spec for every theme, with positive graph line widths', () => {
    for (const theme of OVERLAY_THEMES) {
      const spec = OVERLAY_THEME_SPECS[theme];
      expect(spec.title).not.toBe('');
      for (const width of Object.values(spec.graph)) expect(width).toBeGreaterThan(0);
    }
  });

  it('styles every theme other than the default in overlay.css', () => {
    for (const theme of OVERLAY_THEMES.filter((t) => t !== DEFAULT_OVERLAY_THEME)) {
      expect(css, `no CSS block for theme "${theme}"`).toContain(
        `html.overlay-view[data-theme='${theme}'] {`,
      );
    }
  });

  it('only styles themes that exist', () => {
    const styled = [...css.matchAll(/data-theme='([a-z0-9-]+)'/g)].map((m) => m[1]);
    for (const theme of styled) expect(isOverlayTheme(theme), theme).toBe(true);
  });
});
