/**
 * App settings: schema, defaults and validation. Pure, so the main process
 * (which stores them) and the renderer (which edits them) share one set of rules.
 */

import {
  DEFAULT_OVERLAY_LAYOUT,
  isOverlayPanel,
  OVERLAY_DEFAULT_OPACITY,
  OVERLAY_PANELS,
  overlayLayouts,
  swapLayoutBounds,
  validateOverlayBounds,
  validateOverlayOpacity,
  type OverlayLayout,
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
  /** Horizontal strip or vertical column (#57); only metrics offers vertical. */
  layout: OverlayLayout;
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
  /** Lactate threshold heart rate in whole bpm: the basis of % LTHR targets (#47). */
  lthr: number;
  /** Heart-rate ERG keeps power at or above this fraction of FTP (#47). */
  hrErgMinFtp: number;
  /** Heart-rate ERG keeps power at or below this fraction of FTP (#47). */
  hrErgMaxFtp: number;
  /** Upload each saved ride to intervals.icu (when an API key is set). */
  intervalsAutoUpload: boolean;
  /** Minimise the main window when a ride starts; restore it when the ride ends (#64). */
  minimizeOnRideStart: boolean;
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

/** Bounds of the heart-rate ERG power range, as fractions of FTP. */
export const HR_ERG_FTP_MIN = 0.2;
export const HR_ERG_FTP_MAX = 1.5;

export const DEFAULT_SETTINGS: Settings = {
  version: SETTINGS_VERSION,
  ftp: 200,
  riderWeightKg: 75,
  useSimulatedTrainer: false,
  overlays: {
    graph: {
      enabled: true,
      opacity: OVERLAY_DEFAULT_OPACITY,
      bounds: null,
      layout: DEFAULT_OVERLAY_LAYOUT,
    },
    metrics: {
      enabled: true,
      opacity: OVERLAY_DEFAULT_OPACITY,
      bounds: null,
      layout: DEFAULT_OVERLAY_LAYOUT,
    },
  },
  overlayTheme: DEFAULT_OVERLAY_THEME,
  powerAverageSec: 3,
  restingHr: 50,
  maxHr: 180,
  lthr: 160,
  hrErgMinFtp: 0.4,
  hrErgMaxFtp: 0.85,
  intervalsAutoUpload: true,
  minimizeOnRideStart: true,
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

/**
 * Resting, LTHR and max heart rate must be in order: resting < LTHR ≤ max.
 * Returns the message, or `null` when they are.
 */
export function checkHeartRateOrder(hr: {
  restingHr: number;
  lthr: number;
  maxHr: number;
}): string | null {
  if (hr.restingHr >= hr.maxHr) return 'Resting heart rate must be below max heart rate';
  if (hr.lthr <= hr.restingHr) return 'LTHR must be above resting heart rate';
  if (hr.lthr > hr.maxHr) return 'LTHR must not be above max heart rate';
  return null;
}

/**
 * One end of the heart-rate ERG power range: a fraction of FTP within
 * {@link HR_ERG_FTP_MIN}–{@link HR_ERG_FTP_MAX}, rounded to whole percent.
 */
export function validateHrErgFtp(value: unknown, what: string): Validation<number> {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, error: `${what} must be a number` };
  }
  if (value < HR_ERG_FTP_MIN || value > HR_ERG_FTP_MAX) {
    return {
      ok: false,
      error: `${what} must be between ${HR_ERG_FTP_MIN * 100} and ${HR_ERG_FTP_MAX * 100} % FTP`,
    };
  }
  // Whole percent, without float noise (0.85 is stored as 0.85, not 0.8500000001).
  return { ok: true, value: Math.round(value * 100) / 100 };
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
      case 'minimizeOnRideStart':
        if (typeof value === 'boolean') next.minimizeOnRideStart = value;
        else errors[key] = 'minimizeOnRideStart must be true or false';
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
      case 'lthr': {
        const result = validateHeartRate(value, 'LTHR');
        if (result.ok) next.lthr = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'hrErgMinFtp': {
        const result = validateHrErgFtp(value, 'HR ERG minimum power');
        if (result.ok) next.hrErgMinFtp = result.value;
        else errors[key] = result.error;
        break;
      }
      case 'hrErgMaxFtp': {
        const result = validateHrErgFtp(value, 'HR ERG maximum power');
        if (result.ok) next.hrErgMaxFtp = result.value;
        else errors[key] = result.error;
        break;
      }
      default:
        errors[key] = `Unknown setting "${key}"`;
    }
  }

  // Checked on the result, so a patch that moves several values together works.
  // The error goes on the first patched field.
  const hrFields = ['restingHr', 'lthr', 'maxHr'] as const;
  if (hrFields.every((f) => !errors[f])) {
    const order = checkHeartRateOrder(next);
    if (order) errors[hrFields.find((f) => f in patch) ?? 'restingHr'] = order;
  }
  if (!errors['hrErgMinFtp'] && !errors['hrErgMaxFtp'] && next.hrErgMinFtp >= next.hrErgMaxFtp) {
    const field = 'hrErgMinFtp' in patch ? 'hrErgMinFtp' : 'hrErgMaxFtp';
    errors[field] = 'HR ERG minimum power must be below the maximum';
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
    const fields = panelPatch as Record<string, unknown>;
    // Layout first: the bounds are checked against the layout they end up in.
    if ('layout' in fields) {
      const value = fields['layout'];
      const layouts = overlayLayouts(panel);
      if (!(layouts as unknown[]).includes(value)) {
        errors[`overlays.${panel}.layout`] =
          `overlays.${panel}.layout must be one of ${layouts.join(', ')}`;
      } else {
        const layout = value as OverlayLayout;
        const { bounds } = next[panel];
        // Switching swaps width and height, unless the patch sets bounds itself.
        if (layout !== next[panel].layout && bounds && !('bounds' in fields)) {
          next[panel].bounds = swapLayoutBounds(bounds, panel, layout);
        }
        next[panel].layout = layout;
      }
    }
    for (const [field, value] of Object.entries(fields)) {
      const where = `overlays.${panel}.${field}`;
      switch (field) {
        case 'layout':
          break;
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
          const result = validateOverlayBounds(value, panel, next[panel].layout);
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
  // Files saved before #57 have no layout: horizontal, as they were.
  const layout = (overlayLayouts(panel) as unknown[]).includes(stored['layout'])
    ? (stored['layout'] as OverlayLayout)
    : fallback.layout;
  const bounds = validateOverlayBounds(stored['bounds'], panel, layout);
  return {
    enabled: typeof stored['enabled'] === 'boolean' ? stored['enabled'] : fallback.enabled,
    opacity: opacity.ok ? opacity.value : fallback.opacity,
    bounds: bounds.ok ? bounds.value : null,
    layout,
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
  // LTHR must fit between them; otherwise the default, moved inside if need be.
  const lthr = validateHeartRate(stored['lthr'], 'LTHR');
  const lthrValue =
    lthr.ok && checkHeartRateOrder({ ...hrPair, lthr: lthr.value }) === null
      ? lthr.value
      : Math.min(hrPair.maxHr, Math.max(hrPair.restingHr + 1, DEFAULT_SETTINGS.lthr));
  const ergMin = validateHrErgFtp(stored['hrErgMinFtp'], 'min');
  const ergMax = validateHrErgFtp(stored['hrErgMaxFtp'], 'max');
  const hrErgRange =
    ergMin.ok && ergMax.ok && ergMin.value < ergMax.value
      ? { hrErgMinFtp: ergMin.value, hrErgMaxFtp: ergMax.value }
      : { hrErgMinFtp: DEFAULT_SETTINGS.hrErgMinFtp, hrErgMaxFtp: DEFAULT_SETTINGS.hrErgMaxFtp };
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
    lthr: lthrValue,
    ...hrErgRange,
    intervalsAutoUpload:
      typeof stored['intervalsAutoUpload'] === 'boolean'
        ? stored['intervalsAutoUpload']
        : DEFAULT_SETTINGS.intervalsAutoUpload,
    minimizeOnRideStart:
      typeof stored['minimizeOnRideStart'] === 'boolean'
        ? stored['minimizeOnRideStart']
        : DEFAULT_SETTINGS.minimizeOnRideStart,
  };
}
