/**
 * App settings: schema, defaults and validation. Pure, so the main process
 * (which stores them) and the renderer (which edits them) share one set of rules.
 */

import {
  isOverlayPanel,
  OVERLAY_DEFAULT_OPACITY,
  OVERLAY_PANELS,
  validateOverlayBounds,
  validateOverlayOpacity,
  type OverlayPanel,
  type Rect,
} from '../overlay/geometry';
import {
  DEFAULT_OVERLAY_THEME,
  isOverlayTheme,
  OVERLAY_THEMES,
  type OverlayTheme,
} from '../overlay/themes';

/**
 * Bump when the stored shape changes incompatibly, and teach
 * {@link parseStoredSettings} to migrate. New fields with a default don't need a bump.
 *
 * 2: one overlay window became two (`overlayOpacity`/`overlayBounds` →
 *    `overlays.metrics`).
 */
export const SETTINGS_VERSION = 2;

/** One overlay window's settings. */
export interface OverlayPanelSettings {
  /** Shown when a ride starts (and while the rider leaves it shown). */
  enabled: boolean;
  /** Window opacity, 0.4–1. */
  opacity: number;
  /** Position and size; `null` = the panel's default placement. */
  bounds: Rect | null;
}

export interface Settings {
  version: typeof SETTINGS_VERSION;
  /** Functional threshold power in whole watts. */
  ftp: number;
  /** Rider weight in kg (to 0.1 kg), for virtual speed and distance in saved rides. */
  riderWeightKg: number;
  /** Use the simulated trainer instead of real hardware (development). */
  useSimulatedTrainer: boolean;
  /** The overlay windows: the workout graph and the metrics. */
  overlays: Record<OverlayPanel, OverlayPanelSettings>;
  /** How the overlay windows look (#46). */
  overlayTheme: OverlayTheme;
  /** Power shown in the overlay: averaged over this many seconds, or 0 for instant. */
  powerAverageSec: PowerAverageSec;
  /** Resting heart rate in whole bpm: the bottom of the graph's HR scale. */
  restingHr: number;
  /** Maximum heart rate in whole bpm: the top of the graph's HR scale. */
  maxHr: number;
  /** Upload each saved ride to intervals.icu (when an API key is set). */
  intervalsAutoUpload: boolean;
  // Later: lthr (bpm) for heart-rate targets.
}

export const POWER_AVERAGE_OPTIONS = [0, 3] as const;
export type PowerAverageSec = (typeof POWER_AVERAGE_OPTIONS)[number];

const isPowerAverage = (v: unknown): v is PowerAverageSec =>
  (POWER_AVERAGE_OPTIONS as readonly unknown[]).includes(v);

/**
 * The settings a user can change. Overlay settings are patched per panel and
 * per field, so moving one window never overwrites the other.
 */
export type SettingsPatch = Partial<Omit<Settings, 'version' | 'overlays'>> & {
  overlays?: Partial<Record<OverlayPanel, Partial<OverlayPanelSettings>>>;
};

export const FTP_MIN = 50;
export const FTP_MAX = 600;

export const WEIGHT_MIN_KG = 30;
export const WEIGHT_MAX_KG = 200;

export const HR_MIN = 30;
export const HR_MAX = 230;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  ftp: 200,
  riderWeightKg: 75,
  useSimulatedTrainer: false,
  overlays: {
    graph: { enabled: true, opacity: OVERLAY_DEFAULT_OPACITY, bounds: null },
    metrics: { enabled: true, opacity: OVERLAY_DEFAULT_OPACITY, bounds: null },
  },
  overlayTheme: DEFAULT_OVERLAY_THEME,
  powerAverageSec: 3,
  restingHr: 50,
  maxHr: 180,
  intervalsAutoUpload: true,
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

/** Rider weight: {@link WEIGHT_MIN_KG}–{@link WEIGHT_MAX_KG} kg, rounded to 0.1 kg. */
export function validateRiderWeight(value: unknown): Validation<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: 'Weight must be a number' };
  }
  const rounded = Math.round(value * 10) / 10;
  if (rounded < WEIGHT_MIN_KG || rounded > WEIGHT_MAX_KG) {
    return { ok: false, error: `Weight must be between ${WEIGHT_MIN_KG} and ${WEIGHT_MAX_KG} kg` };
  }
  return { ok: true, value: rounded };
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
      case 'riderWeightKg': {
        const result = validateRiderWeight(value);
        if (result.ok) next.riderWeightKg = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'useSimulatedTrainer':
        if (typeof value === 'boolean') next.useSimulatedTrainer = value;
        else errors[key] = 'useSimulatedTrainer must be true or false';
        break;
      case 'overlayTheme':
        if (isOverlayTheme(value)) next.overlayTheme = value;
        else errors[key] = `overlayTheme must be one of ${OVERLAY_THEMES.join(', ')}`;
        break;
      case 'overlays':
        next.overlays = applyOverlaysPatch(next.overlays, value, errors);
        break;
      case 'powerAverageSec':
        if (isPowerAverage(value)) next.powerAverageSec = value;
        else errors[key] = `powerAverageSec must be one of ${POWER_AVERAGE_OPTIONS.join(', ')}`;
        break;
      case 'intervalsAutoUpload':
        if (typeof value === 'boolean') next.intervalsAutoUpload = value;
        else errors[key] = 'intervalsAutoUpload must be true or false';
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

/** Apply a per-panel overlays patch, collecting errors as `overlays.<panel>.<field>`. */
function applyOverlaysPatch(
  current: Settings['overlays'],
  patch: unknown,
  errors: Record<string, string>,
): Settings['overlays'] {
  if (typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
    errors['overlays'] = 'overlays must be an object';
    return current;
  }
  const next = { graph: { ...current.graph }, metrics: { ...current.metrics } };
  for (const [panel, panelPatch] of Object.entries(patch)) {
    if (!isOverlayPanel(panel)) {
      errors[`overlays.${panel}`] = `Unknown overlay "${panel}"`;
      continue;
    }
    if (typeof panelPatch !== 'object' || panelPatch === null || Array.isArray(panelPatch)) {
      errors[`overlays.${panel}`] = `overlays.${panel} must be an object`;
      continue;
    }
    for (const [field, value] of Object.entries(panelPatch as Record<string, unknown>)) {
      const where = `overlays.${panel}.${field}`;
      switch (field) {
        case 'enabled':
          if (typeof value === 'boolean') next[panel].enabled = value;
          else errors[where] = `${where} must be true or false`;
          break;
        case 'opacity': {
          const result = validateOverlayOpacity(value);
          if (result.ok) next[panel].opacity = result.value;
          else errors[where] = result.error;
          break;
        }
        case 'bounds': {
          if (value === null) {
            next[panel].bounds = null;
            break;
          }
          const result = validateOverlayBounds(value, panel);
          if (result.ok) next[panel].bounds = result.value;
          else errors[where] = result.error;
          break;
        }
        default:
          errors[where] = `Unknown overlay setting "${field}"`;
      }
    }
  }
  return next;
}

/** One panel's stored settings; anything invalid falls back to the default. */
function parseStoredPanel(raw: unknown, panel: OverlayPanel): OverlayPanelSettings {
  const fallback = DEFAULT_SETTINGS.overlays[panel];
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const opacity = validateOverlayOpacity(stored['opacity']);
  const bounds = validateOverlayBounds(stored['bounds'], panel);
  return {
    enabled: typeof stored['enabled'] === 'boolean' ? stored['enabled'] : fallback.enabled,
    opacity: opacity.ok ? opacity.value : fallback.opacity,
    bounds: bounds.ok ? bounds.value : null,
  };
}

/**
 * The overlay settings from a stored file. Version 1 had a single overlay
 * (`overlayOpacity`, `overlayBounds`); its numbers lived in that window, so
 * they become the metrics panel's and the graph starts at its default.
 */
function parseStoredOverlays(stored: Record<string, unknown>): Settings['overlays'] {
  const raw = stored['overlays'];
  if (typeof raw === 'object' && raw !== null) {
    const panels = raw as Record<string, unknown>;
    return Object.fromEntries(
      OVERLAY_PANELS.map((panel) => [panel, parseStoredPanel(panels[panel], panel)]),
    ) as Settings['overlays'];
  }
  return {
    graph: { ...DEFAULT_SETTINGS.overlays.graph },
    metrics: parseStoredPanel(
      { enabled: true, opacity: stored['overlayOpacity'], bounds: stored['overlayBounds'] },
      'metrics',
    ),
  };
}

/**
 * Turn whatever was read from disk into valid settings. Missing or invalid
 * fields fall back to their defaults, so a damaged file never stops the app.
 */
export function parseStoredSettings(raw: unknown): Settings {
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const ftp = validateFtp(stored['ftp']);
  const weight = validateRiderWeight(stored['riderWeightKg']);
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
    riderWeightKg: weight.ok ? weight.value : DEFAULT_SETTINGS.riderWeightKg,
    useSimulatedTrainer:
      typeof stored['useSimulatedTrainer'] === 'boolean'
        ? stored['useSimulatedTrainer']
        : DEFAULT_SETTINGS.useSimulatedTrainer,
    overlays: parseStoredOverlays(stored),
    overlayTheme: isOverlayTheme(stored['overlayTheme'])
      ? stored['overlayTheme']
      : DEFAULT_SETTINGS.overlayTheme,
    powerAverageSec: isPowerAverage(stored['powerAverageSec'])
      ? stored['powerAverageSec']
      : DEFAULT_SETTINGS.powerAverageSec,
    ...hrPair,
    intervalsAutoUpload:
      typeof stored['intervalsAutoUpload'] === 'boolean'
        ? stored['intervalsAutoUpload']
        : DEFAULT_SETTINGS.intervalsAutoUpload,
  };
}
