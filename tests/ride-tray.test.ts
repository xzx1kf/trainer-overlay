import { describe, expect, it } from 'vitest';
import { trayIconPixels, trayMenuItems, trayTooltip, windowActionFor } from '../src/main/ride-tray';

describe('windowActionFor', () => {
  const on = { minimizeOnStart: true, minimizedForRide: false };

  it('minimises when a ride starts, if the rider wants that', () => {
    expect(windowActionFor('none', 'running', on)).toBe('minimize');
    // A new ride straight after a finished one starts again.
    expect(windowActionFor('finished', 'running', on)).toBe('minimize');
    expect(windowActionFor('none', 'running', { ...on, minimizeOnStart: false })).toBeNull();
  });

  it('does nothing on pause and resume', () => {
    expect(windowActionFor('running', 'paused', on)).toBeNull();
    expect(windowActionFor('paused', 'running', on)).toBeNull();
  });

  it('restores when the ride ends, finished or ended early, if it minimised the window', () => {
    const minimised = { ...on, minimizedForRide: true };
    expect(windowActionFor('running', 'finished', minimised)).toBe('restore');
    expect(windowActionFor('running', 'none', minimised)).toBe('restore');
    expect(windowActionFor('paused', 'none', minimised)).toBe('restore');
  });

  it("leaves a window it didn't minimise alone", () => {
    expect(windowActionFor('running', 'finished', on)).toBeNull();
    expect(windowActionFor('finished', 'none', { ...on, minimizedForRide: true })).toBeNull();
  });
});

describe('trayMenuItems', () => {
  const ids = (status: Parameters<typeof trayMenuItems>[0], overlays = true) =>
    trayMenuItems(status, overlays).map((e) => (e === 'separator' ? '-' : e.id));

  it('offers only the window and quit with no ride', () => {
    expect(ids('none')).toEqual(['show', '-', 'quit']);
    expect(ids('finished')).toEqual(['show', '-', 'quit']);
  });

  it('follows the ride: pause while running, resume while paused', () => {
    expect(ids('running')).toEqual(['show', '-', 'pause', 'hideOverlays', 'endRide', '-', 'quit']);
    expect(ids('paused')).toEqual(['show', '-', 'resume', 'hideOverlays', 'endRide', '-', 'quit']);
  });

  it('offers to show the overlays when they are hidden', () => {
    expect(ids('running', false)).toContain('showOverlays');
    expect(ids('running', false)).not.toContain('hideOverlays');
  });
});

describe('trayTooltip', () => {
  it('says whether a ride is on', () => {
    expect(trayTooltip('none')).toBe('trainer-overlay');
    expect(trayTooltip('running')).toBe('trainer-overlay: riding');
    expect(trayTooltip('paused')).toBe('trainer-overlay: paused');
  });
});

describe('trayIconPixels', () => {
  const pixel = (buf: Buffer, size: number, x: number, y: number) => [
    ...buf.subarray((y * size + x) * 4, (y * size + x) * 4 + 4),
  ];

  it('is size × size BGRA: transparent corners, blue ground, white bars', () => {
    const size = 32;
    const buf = trayIconPixels(size);
    expect(buf.length).toBe(size * size * 4);
    expect(pixel(buf, size, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(pixel(buf, size, 16, 3)).toEqual([0xeb, 0x63, 0x25, 255]);
    // Middle bar, near its bottom.
    expect(pixel(buf, size, 16, 22)).toEqual([255, 255, 255, 255]);
  });
});
