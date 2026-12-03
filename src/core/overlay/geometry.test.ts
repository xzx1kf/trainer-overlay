import { describe, expect, it } from 'vitest';
import {
  isOverlayPanel,
  OVERLAY_PANEL_SPECS,
  placeOverlay,
  validateOverlayBounds,
  validateOverlayOpacity,
} from './geometry';

const primary = { x: 0, y: 0, width: 1920, height: 1040 }; // taskbar excluded
const left = { x: -1280, y: 0, width: 1280, height: 984 };
const { graph, metrics } = OVERLAY_PANEL_SPECS;

describe('placeOverlay', () => {
  it('puts a first-time metrics panel bottom-right', () => {
    expect(placeOverlay('metrics', null, [primary], primary)).toEqual({
      x: 1920 - metrics.defaultWidth - 24,
      y: 1040 - metrics.defaultHeight - 24,
      width: metrics.defaultWidth,
      height: metrics.defaultHeight,
    });
  });

  it('puts a first-time graph panel bottom-centre, clear of the metrics', () => {
    const g = placeOverlay('graph', null, [primary], primary);
    expect(g).toEqual({
      x: (1920 - graph.defaultWidth) / 2,
      y: 1040 - graph.defaultHeight - 24,
      width: graph.defaultWidth,
      height: graph.defaultHeight,
    });
    const m = placeOverlay('metrics', null, [primary], primary);
    expect(g.x + g.width).toBeLessThan(m.x);
  });

  it('keeps saved bounds that are on a display, including a secondary one', () => {
    const saved = { x: -900, y: 100, width: 400, height: 150 };
    expect(placeOverlay('metrics', saved, [primary, left], primary)).toEqual(saved);
  });

  it('keeps bounds that are only partly on screen', () => {
    const saved = { x: 1800, y: 900, width: 400, height: 150 }; // 120 × 140 visible
    expect(placeOverlay('graph', saved, [primary], primary)).toEqual(saved);
  });

  it('moves bounds back to the panel default when their monitor is gone', () => {
    const saved = { x: -900, y: 100, width: 400, height: 150 };
    expect(placeOverlay('graph', saved, [primary], primary)).toEqual(
      placeOverlay('graph', null, [primary], primary),
    );
  });

  it('moves bounds back when only a sliver is visible', () => {
    const saved = { x: 1900, y: 100, width: 400, height: 150 }; // 20 px visible
    expect(placeOverlay('metrics', saved, [primary], primary).x).toBe(
      1920 - metrics.defaultWidth - 24,
    );
  });

  it('caps the size to the work area', () => {
    const small = { x: 0, y: 0, width: 800, height: 600 };
    const saved = { x: 0, y: 0, width: 1000, height: 200 };
    expect(placeOverlay('graph', saved, [small], small)).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 200,
    });
  });
});

describe('validateOverlayOpacity', () => {
  it.each([0.4, 0.85, 1])('accepts %s', (v) => {
    expect(validateOverlayOpacity(v)).toEqual({ ok: true, value: v });
  });

  it('says what the range is', () => {
    expect(validateOverlayOpacity(0.1)).toEqual({
      ok: false,
      error: 'Overlay opacity must be between 40 and 100 %',
    });
  });
});

describe('validateOverlayBounds', () => {
  it("accepts whole-pixel bounds at or above the panel's minimum size", () => {
    const g = { x: -10, y: 5, width: graph.minWidth, height: graph.minHeight };
    expect(validateOverlayBounds(g, 'graph')).toEqual({ ok: true, value: g });
    const m = { x: 0, y: 0, width: metrics.minWidth, height: metrics.minHeight };
    expect(validateOverlayBounds(m, 'metrics')).toEqual({ ok: true, value: m });
  });

  it('drops extra fields', () => {
    expect(validateOverlayBounds({ x: 0, y: 0, width: 300, height: 120, z: 1 }, 'graph')).toEqual({
      ok: true,
      value: { x: 0, y: 0, width: 300, height: 120 },
    });
  });

  it('names the panel and its minimum when too small', () => {
    expect(validateOverlayBounds({ x: 0, y: 0, width: 239, height: 100 }, 'graph')).toEqual({
      ok: false,
      error: 'Graph overlay must be at least 240×70 px',
    });
    expect(validateOverlayBounds({ x: 0, y: 0, width: 300, height: 89 }, 'metrics')).toEqual({
      ok: false,
      error: 'Metrics overlay must be at least 200×90 px',
    });
  });

  it.each([null, 42, { x: 0, y: 0, width: '300', height: 120 }])('rejects %j', (b) => {
    expect(validateOverlayBounds(b, 'metrics').ok).toBe(false);
  });
});

describe('isOverlayPanel', () => {
  it('knows the two panels', () => {
    expect(isOverlayPanel('graph')).toBe(true);
    expect(isOverlayPanel('metrics')).toBe(true);
    expect(isOverlayPanel('map')).toBe(false);
  });
});
