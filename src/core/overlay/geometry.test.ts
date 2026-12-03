import { describe, expect, it } from 'vitest';
import {
  OVERLAY_DEFAULT_SIZE,
  placeOverlay,
  validateOverlayBounds,
  validateOverlayOpacity,
} from './geometry';

const primary = { x: 0, y: 0, width: 1920, height: 1040 }; // taskbar excluded
const left = { x: -1280, y: 0, width: 1280, height: 984 };

describe('placeOverlay', () => {
  it('puts a first-time overlay bottom-right on the primary work area', () => {
    expect(placeOverlay(null, [primary], primary)).toEqual({
      x: 1920 - OVERLAY_DEFAULT_SIZE.width - 24,
      y: 1040 - OVERLAY_DEFAULT_SIZE.height - 24,
      ...OVERLAY_DEFAULT_SIZE,
    });
  });

  it('keeps saved bounds that are on a display, including a secondary one', () => {
    const saved = { x: -900, y: 100, width: 400, height: 150 };
    expect(placeOverlay(saved, [primary, left], primary)).toEqual(saved);
  });

  it('keeps bounds that are only partly on screen', () => {
    const saved = { x: 1800, y: 900, width: 400, height: 150 }; // 120 × 140 visible
    expect(placeOverlay(saved, [primary], primary)).toEqual(saved);
  });

  it('moves bounds back when their monitor is gone', () => {
    const saved = { x: -900, y: 100, width: 400, height: 150 };
    expect(placeOverlay(saved, [primary], primary)).toEqual(placeOverlay(null, [primary], primary));
  });

  it('moves bounds back when only a sliver is visible', () => {
    const saved = { x: 1900, y: 100, width: 400, height: 150 }; // 20 px visible
    expect(placeOverlay(saved, [primary], primary).x).toBe(1920 - 420 - 24);
  });

  it('caps the size to the work area', () => {
    const small = { x: 0, y: 0, width: 800, height: 600 };
    const saved = { x: 0, y: 0, width: 1000, height: 200 };
    expect(placeOverlay(saved, [small], small)).toEqual({ x: 0, y: 0, width: 800, height: 200 });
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
  it('accepts whole-pixel bounds at or above the minimum size', () => {
    const b = { x: -10, y: 5, width: 240, height: 100 };
    expect(validateOverlayBounds(b)).toEqual({ ok: true, value: b });
  });

  it('drops extra fields', () => {
    expect(validateOverlayBounds({ x: 0, y: 0, width: 300, height: 120, z: 1 })).toEqual({
      ok: true,
      value: { x: 0, y: 0, width: 300, height: 120 },
    });
  });

  it('rejects a too-small overlay', () => {
    expect(validateOverlayBounds({ x: 0, y: 0, width: 239, height: 100 })).toEqual({
      ok: false,
      error: 'Overlay must be at least 240×100 px',
    });
  });

  it.each([null, 42, { x: 0, y: 0, width: '300', height: 120 }])('rejects %j', (b) => {
    expect(validateOverlayBounds(b).ok).toBe(false);
  });
});
