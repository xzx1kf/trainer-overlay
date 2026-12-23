/**
 * Formatting for the metrics panel. Pure, so it is unit tested and shared by
 * the overlay and the main window.
 */

/** Shown for data we don't have (no HR strap, not riding, …). */
export const MISSING = '--';

/**
 * Seconds as `m:ss`, or `h:mm:ss` from one hour. `round: 'down'` suits elapsed
 * time (0:59 until a full minute has passed); `'up'` suits time remaining
 * (0:00 only once it is over). Negative values show as 0:00; non-finite ones
 * as {@link MISSING}.
 */
export function formatDuration(sec: number, round: 'down' | 'up' = 'down'): string {
  if (!Number.isFinite(sec)) return MISSING;
  // Guard against 59.9999… from float arithmetic turning into a whole second early/late.
  const nudged = round === 'up' ? Math.ceil(sec - 1e-6) : Math.floor(sec + 1e-6);
  const whole = Math.max(0, nudged);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A workout's length in words, to the nearest minute: "1 h 9 min", "45 min", "2 h". */
export function formatLength(sec: number): string {
  if (!Number.isFinite(sec)) return MISSING;
  const minutes = Math.max(0, Math.round(sec / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** A whole number, or {@link MISSING} when absent or not a finite number. */
export function formatInteger(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(Math.round(value)) : MISSING;
}
