/**
 * App settings: schema, defaults and validation. Pure, so the main process
 * (which stores them) and the renderer (which edits them) share one set of rules.
 */

import {
  OVERLAY_DEFAULT_OPACITY,
  validateOverlayBounds,
  validateOverlayOpacity,
  type Rect,
} from '../overlay/geometry';

/**
 * Bump when the stored shape changes incompatibly, and teach
 * {@link parseStoredSettings} to migrate. New fields with a default don't need a bump.
 */
export const SETTINGS_VERSION = 1;

export interface Settings {
  version: typeof SETTINGS_VERSION;
  /** Functional threshold power in whole watts. */
  ftp: number;
  /** Use the simulated trainer instead of real hardware (development). */
  useSimulatedTrainer: boolean;
  /** Overlay window opacity, 0.4–1. */
  overlayOpacity: number;
  /** Overlay window position and size; `null` = default placement. */
  overlayBounds: Rect | null;
  /** Power shown in the overlay: averaged over this many seconds, or 0 for instant. */
  powerAverageSec: PowerAverageSec;
  /** Resting heart rate in whole bpm: the bottom of the graph's HR scale. */
  restingHr: number;
  /** Maximum heart rate in whole bpm: the top of the graph's HR scale. */
  maxHr: number;
  // Later: lthr (bpm) for heart-rate targets.
}

export const POWER_AVERAGE_OPTIONS = [0, 3] as const;
export type PowerAverageSec = (typeof POWER_AVERAGE_OPTIONS)[number];

const isPowerAverage = (v: unknown): v is PowerAverageSec =>
  (POWER_AVERAGE_OPTIONS as readonly unknown[]).includes(v);

/** The settings a user can change. */
export type SettingsPatch = Partial<Omit<Settings, 'version'>>;

export const FTP_MIN = 50;
export const FTP_MAX = 600;

export const HR_MIN = 30;
export const HR_MAX = 230;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  ftp: 200,
  useSimulatedTrainer: false,
  overlayOpacity: OVERLAY_DEFAULT_OPACITY,
  overlayBounds: null,
  powerAverageSec: 3,
  restingHr: 50,
  maxHr: 180,
};

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateFtp(value: unknown): Validation<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'FTP must be a number' };
  }
  if (!Number.isInteger(value)) {
    return { ok: false, error: 'FTP must be a whole number of watts' };
  }
  if (value < FTP_MIN || value > FTP_MAX) {
    return { ok: false, error: `FTP must be between ${FTP_MIN} and ${FTP_MAX} W` };
  }
  return { ok: true, value };
}

/** A heart rate setting: whole bpm within {@link HR_MIN}–{@link HR_MAX}. */
export function validateHeartRate(value: unknown, what: string): Validation<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: `${what} must be a number` };
  }
  if (!Number.isInteger(value)) {
    return { ok: false, error: `${what} must be a whole number of bpm` };
  }
  if (value < HR_MIN || value > HR_MAX) {
    return { ok: false, error: `${what} must be between ${HR_MIN} and ${HR_MAX} bpm` };
  }
  return { ok: true, value };
}

export type SettingsUpdate =
  | { ok: true; settings: Settings }
  /** Messages keyed by setting name (`patch` when the patch itself is malformed). */
  | { ok: false; errors: Record<string, string> };

/**
 * Apply a patch from an untrusted source (IPC, a form). Every field present
 * must be valid; unknown fields are rejected so typos don't pass silently.
 * Nothing is applied unless the whole patch is valid.
 */
export function applySettingsPatch(current: Settings, patch: unknown): SettingsUpdate {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
    return { ok: false, errors: { patch: 'Settings update must be an object' } };
  }
  const errors: Record<string, string> = {};
  const next: Settings = { ...current };

  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'ftp': {
        const result = validateFtp(value);
        if (result.ok) next.ftp = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'useSimulatedTrainer':
        if (typeof value === 'boolean') next.useSimulatedTrainer = value;
        else errors[key] = 'useSimulatedTrainer must be true or false';
        break;
      case 'overlayOpacity': {
        const result = validateOverlayOpacity(value);
        if (result.ok) next.overlayOpacity = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'powerAverageSec':
        if (isPowerAverage(value)) next.powerAverageSec = value;
        else errors[key] = `powerAverageSec must be one of ${POWER_AVERAGE_OPTIONS.join(', ')}`;
        break;
      case 'restingHr': {
        const result = validateHeartRate(value, 'Resting heart rate');
        if (result.ok) next.restingHr = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'maxHr': {
        const result = validateHeartRate(value, 'Max heart rate');
        if (result.ok) next.maxHr = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'overlayBounds': {
        if (value === null) {
          next.overlayBounds = null;
          break;
        }
        const result = validateOverlayBounds(value);
        if (result.ok) next.overlayBounds = result.value;
        else errors[key] = result.error;
        break;
      }
      default:
        errors[key] = `Unknown setting "${key}"`;
    }
  }

  // Checked on the result, so a patch that moves both values together works.
  if (!errors['restingHr'] && !errors['maxHr'] && next.restingHr >= next.maxHr) {
    const field = 'restingHr' in patch ? 'restingHr' : 'maxHr';
    errors[field] = 'Resting heart rate must be below max heart rate';
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, settings: next };
}

/**
 * Turn whatever was read from disk into valid settings. Missing or invalid
 * fields fall back to their defaults, so a damaged file never stops the app.
 */
export function parseStoredSettings(raw: unknown): Settings {
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const ftp = validateFtp(stored['ftp']);
  const opacity = validateOverlayOpacity(stored['overlayOpacity']);
  const bounds = validateOverlayBounds(stored['overlayBounds']);
  const resting = validateHeartRate(stored['restingHr'], 'Resting heart rate');
  const max = validateHeartRate(stored['maxHr'], 'Max heart rate');
  // Both or neither: a pair that doesn't make sense falls back to the defaults.
  const hrPair =
    resting.ok && max.ok && resting.value < max.value
      ? { restingHr: resting.value, maxHr: max.value }
      : { restingHr: DEFAULT_SETTINGS.restingHr, maxHr: DEFAULT_SETTINGS.maxHr };
  return {
    version: SETTINGS_VERSION,
    ftp: ftp.ok ? ftp.value : DEFAULT_SETTINGS.ftp,
    useSimulatedTrainer:
      typeof stored['useSimulatedTrainer'] === 'boolean'
        ? stored['useSimulatedTrainer']
        : DEFAULT_SETTINGS.useSimulatedTrainer,
    overlayOpacity: opacity.ok ? opacity.value : DEFAULT_SETTINGS.overlayOpacity,
    overlayBounds: bounds.ok ? bounds.value : null,
    powerAverageSec: isPowerAverage(stored['powerAverageSec'])
      ? stored['powerAverageSec']
      : DEFAULT_SETTINGS.powerAverageSec,
    ...hrPair,
  };
}
