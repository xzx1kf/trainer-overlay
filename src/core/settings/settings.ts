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
  // Later: lthr (bpm) and maxHr (bpm) for heart-rate targets.
}

export const POWER_AVERAGE_OPTIONS = [0, 3] as const;
export type PowerAverageSec = (typeof POWER_AVERAGE_OPTIONS)[number];

const isPowerAverage = (v: unknown): v is PowerAverageSec =>
  (POWER_AVERAGE_OPTIONS as readonly unknown[]).includes(v);

/** The settings a user can change. */
export type SettingsPatch = Partial<Omit<Settings, 'version'>>;

export const FTP_MIN = 50;
export const FTP_MAX = 600;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  ftp: 200,
  useSimulatedTrainer: false,
  overlayOpacity: OVERLAY_DEFAULT_OPACITY,
  overlayBounds: null,
  powerAverageSec: 3,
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
  };
}
