import { describe, expect, it } from 'vitest';
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  FTP_MAX,
  FTP_MIN,
  parseStoredSettings,
  SETTINGS_VERSION,
  validateFtp,
  validateRiderWeight,
  type Settings,
} from './settings';

describe('validateFtp', () => {
  it.each([FTP_MIN, 250, FTP_MAX])('accepts %s', (ftp) => {
    expect(validateFtp(ftp)).toEqual({ ok: true, value: ftp });
  });

  it.each([FTP_MIN - 1, FTP_MAX + 1, 0, -200])('rejects %s as out of range', (ftp) => {
    expect(validateFtp(ftp)).toEqual({ ok: false, error: 'FTP must be between 50 and 600 W' });
  });

  it('rejects fractional watts', () => {
    expect(validateFtp(250.5)).toEqual({ ok: false, error: 'FTP must be a whole number of watts' });
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, '250', null, undefined])(
    'rejects non-numbers (%s)',
    (ftp) => {
      expect(validateFtp(ftp)).toEqual({ ok: false, error: 'FTP must be a number' });
    },
  );
});

describe('rider weight', () => {
  it.each([30, 68.5, 75, 200])('accepts %s kg', (kg) => {
    expect(validateRiderWeight(kg)).toEqual({ ok: true, value: kg });
  });

  it('keeps 0.1 kg', () => {
    expect(validateRiderWeight(72.34)).toEqual({ ok: true, value: 72.3 });
  });

  it.each([29.9, 200.1, 0, -70])('refuses %s kg', (kg) => {
    expect(validateRiderWeight(kg)).toEqual({
      ok: false,
      error: 'Weight must be between 30 and 200 kg',
    });
  });

  it.each([Number.NaN, '72', null])('refuses %s', (kg) => {
    expect(validateRiderWeight(kg)).toEqual({ ok: false, error: 'Weight must be a number' });
  });

  it('is patched and validated like the other settings', () => {
    const ok = applySettingsPatch(DEFAULT_SETTINGS, { riderWeightKg: 81.2 });
    expect(ok.ok && ok.settings.riderWeightKg).toBe(81.2);
    expect(applySettingsPatch(DEFAULT_SETTINGS, { riderWeightKg: 500 })).toEqual({
      ok: false,
      errors: { riderWeightKg: 'Weight must be between 30 and 200 kg' },
    });
  });

  it('falls back to the default when the stored weight is missing or invalid', () => {
    expect(parseStoredSettings({ ftp: 250 }).riderWeightKg).toBe(75);
    expect(parseStoredSettings({ ftp: 250, riderWeightKg: 'heavy' }).riderWeightKg).toBe(75);
    expect(parseStoredSettings({ ftp: 250, riderWeightKg: 12 }).riderWeightKg).toBe(75);
  });
});

describe('DEFAULT_SETTINGS', () => {
  it('is valid and at the current version', () => {
    expect(DEFAULT_SETTINGS.version).toBe(SETTINGS_VERSION);
    expect(validateFtp(DEFAULT_SETTINGS.ftp).ok).toBe(true);
  });
});

describe('applySettingsPatch', () => {
  const current: Settings = { ...DEFAULT_SETTINGS, ftp: 250 };

  it('applies a valid FTP', () => {
    expect(applySettingsPatch(current, { ftp: 280 })).toEqual({
      ok: true,
      settings: { ...current, ftp: 280 },
    });
  });

  it('does not mutate the current settings', () => {
    applySettingsPatch(current, { ftp: 280 });
    expect(current.ftp).toBe(250);
  });

  it('accepts an empty patch as a no-op', () => {
    expect(applySettingsPatch(current, {})).toEqual({ ok: true, settings: current });
  });

  it('rejects an invalid FTP with a message', () => {
    expect(applySettingsPatch(current, { ftp: 9000 })).toEqual({
      ok: false,
      errors: { ftp: 'FTP must be between 50 and 600 W' },
    });
  });

  it('rejects unknown keys, including version', () => {
    expect(applySettingsPatch(current, { ftp: 280, fpt: 1, version: 2 })).toEqual({
      ok: false,
      errors: { fpt: 'Unknown setting "fpt"', version: 'Unknown setting "version"' },
    });
  });

  it('toggles useSimulatedTrainer', () => {
    expect(applySettingsPatch(current, { useSimulatedTrainer: true })).toEqual({
      ok: true,
      settings: { ...current, useSimulatedTrainer: true },
    });
  });

  it('rejects a non-boolean useSimulatedTrainer', () => {
    expect(applySettingsPatch(current, { useSimulatedTrainer: 'true' })).toEqual({
      ok: false,
      errors: { useSimulatedTrainer: 'useSimulatedTrainer must be true or false' },
    });
  });

  it.each([null, 'ftp=250', 250, [250]])('rejects a non-object patch (%s)', (patch) => {
    expect(applySettingsPatch(current, patch)).toEqual({
      ok: false,
      errors: { patch: 'Settings update must be an object' },
    });
  });
});

describe('overlay settings', () => {
  const current = DEFAULT_SETTINGS;
  const bounds = { x: 10, y: 20, width: 300, height: 120 };

  it('patches one panel field without touching the other panel', () => {
    expect(applySettingsPatch(current, { overlays: { graph: { opacity: 0.5, bounds } } })).toEqual({
      ok: true,
      settings: {
        ...current,
        overlays: {
          ...current.overlays,
          graph: { ...current.overlays.graph, opacity: 0.5, bounds },
        },
      },
    });
  });

  it('switches a panel off and clears bounds with null', () => {
    const placed = {
      ...current,
      overlays: { ...current.overlays, metrics: { ...current.overlays.metrics, bounds } },
    };
    const result = applySettingsPatch(placed, {
      overlays: { metrics: { enabled: false, bounds: null } },
    });
    expect(result.ok && result.settings.overlays.metrics).toEqual({
      ...current.overlays.metrics,
      enabled: false,
      bounds: null,
    });
    expect(result.ok && result.settings.overlays.graph).toEqual(current.overlays.graph);
  });

  it("checks bounds against each panel's own minimum size", () => {
    const small = { x: 0, y: 0, width: 220, height: 80 };
    // 220×80 is too narrow for the graph (240×70 min) …
    expect(applySettingsPatch(current, { overlays: { graph: { bounds: small } } })).toEqual({
      ok: false,
      errors: { 'overlays.graph.bounds': 'Graph overlay must be at least 240×70 px' },
    });
    // … and too short for the metrics (200×90 min).
    expect(applySettingsPatch(current, { overlays: { metrics: { bounds: small } } })).toEqual({
      ok: false,
      errors: { 'overlays.metrics.bounds': 'Metrics overlay must be at least 200×90 px' },
    });
  });

  it.each([
    [{ overlays: { graph: { opacity: 0.2 } } }, 'overlays.graph.opacity'],
    [{ overlays: { graph: { opacity: '0.5' } } }, 'overlays.graph.opacity'],
    [{ overlays: { metrics: { enabled: 'yes' } } }, 'overlays.metrics.enabled'],
    [
      { overlays: { metrics: { bounds: { x: 0.5, y: 0, width: 300, height: 120 } } } },
      'overlays.metrics.bounds',
    ],
    [{ overlays: { metrics: { colour: 'red' } } }, 'overlays.metrics.colour'],
    [{ overlays: { map: {} } }, 'overlays.map'],
    [{ overlays: { graph: 'on' } }, 'overlays.graph'],
    [{ overlays: 'both' }, 'overlays'],
  ])('rejects %j', (patch, field) => {
    const result = applySettingsPatch(current, patch);
    expect(result.ok).toBe(false);
    expect(!result.ok && Object.keys(result.errors)).toEqual([field]);
  });

  it('switches the metrics layout, swapping width and height and keeping the corner', () => {
    const strip = { x: 1500, y: 900, width: 300, height: 110 };
    const placed = {
      ...current,
      overlays: { ...current.overlays, metrics: { ...current.overlays.metrics, bounds: strip } },
    };
    const vertical = applySettingsPatch(placed, { overlays: { metrics: { layout: 'vertical' } } });
    expect(vertical.ok && vertical.settings.overlays.metrics).toEqual({
      ...current.overlays.metrics,
      layout: 'vertical',
      bounds: { x: 1500, y: 900, width: 110, height: 300 },
    });
    // And back again.
    const back = vertical.ok
      ? applySettingsPatch(vertical.settings, { overlays: { metrics: { layout: 'horizontal' } } })
      : vertical;
    expect(back.ok && back.settings.overlays.metrics.bounds).toEqual(strip);
  });

  it('grows swapped bounds to the new layout minimum', () => {
    // 200×90 (horizontal minimum) swaps to 90×200, under the vertical 110×260.
    const tiny = { x: 0, y: 0, width: 200, height: 90 };
    const placed = {
      ...current,
      overlays: { ...current.overlays, metrics: { ...current.overlays.metrics, bounds: tiny } },
    };
    const result = applySettingsPatch(placed, { overlays: { metrics: { layout: 'vertical' } } });
    expect(result.ok && result.settings.overlays.metrics.bounds).toEqual({
      x: 0,
      y: 0,
      width: 110,
      height: 260,
    });
  });

  it('leaves default placement alone and does not swap when the layout is unchanged', () => {
    const vertical = applySettingsPatch(current, { overlays: { metrics: { layout: 'vertical' } } });
    expect(vertical.ok && vertical.settings.overlays.metrics.bounds).toBeNull();
    const bounds = { x: 0, y: 0, width: 300, height: 110 };
    const placed = {
      ...current,
      overlays: { ...current.overlays, metrics: { ...current.overlays.metrics, bounds } },
    };
    const same = applySettingsPatch(placed, { overlays: { metrics: { layout: 'horizontal' } } });
    expect(same.ok && same.settings.overlays.metrics.bounds).toEqual(bounds);
  });

  it('checks bounds in the same patch against the new layout', () => {
    const column = { x: 0, y: 0, width: 120, height: 400 };
    const ok = applySettingsPatch(current, {
      overlays: { metrics: { bounds: column, layout: 'vertical' } },
    });
    expect(ok.ok && ok.settings.overlays.metrics).toMatchObject({
      layout: 'vertical',
      bounds: column,
    });
    expect(
      applySettingsPatch(current, {
        overlays: { metrics: { layout: 'vertical', bounds: { ...column, height: 200 } } },
      }),
    ).toEqual({
      ok: false,
      errors: {
        'overlays.metrics.bounds': 'Metrics overlay (vertical) must be at least 110×260 px',
      },
    });
  });

  it('offers vertical for the metrics only', () => {
    expect(applySettingsPatch(current, { overlays: { graph: { layout: 'vertical' } } })).toEqual({
      ok: false,
      errors: { 'overlays.graph.layout': 'overlays.graph.layout must be one of horizontal' },
    });
    expect(applySettingsPatch(current, { overlays: { metrics: { layout: 'tall' } } })).toEqual({
      ok: false,
      errors: {
        'overlays.metrics.layout': 'overlays.metrics.layout must be one of horizontal, vertical',
      },
    });
  });

  it('rejects the old single-overlay fields', () => {
    expect(applySettingsPatch(current, { overlayOpacity: 0.5 }).ok).toBe(false);
  });
});

describe('overlay settings from disk', () => {
  it('moves a version 1 overlay to the metrics panel; the graph starts at its default', () => {
    const v1 = {
      version: 1,
      ftp: 250,
      overlayOpacity: 0.6,
      overlayBounds: { x: 981, y: 64, width: 475, height: 205 },
    };
    expect(parseStoredSettings(v1).overlays).toEqual({
      graph: DEFAULT_SETTINGS.overlays.graph,
      metrics: {
        enabled: true,
        opacity: 0.6,
        bounds: { x: 981, y: 64, width: 475, height: 205 },
        layout: 'horizontal',
      },
    });
  });

  it('falls back per field for bad stored overlay values', () => {
    const parsed = parseStoredSettings({
      overlays: {
        graph: { enabled: false, opacity: 3, bounds: { x: 1 } },
        metrics: { enabled: 'no', opacity: 0.5, bounds: { x: 0, y: 0, width: 300, height: 120 } },
      },
    });
    expect(parsed.overlays).toEqual({
      graph: { enabled: false, opacity: 0.85, bounds: null, layout: 'horizontal' },
      metrics: {
        enabled: true,
        opacity: 0.5,
        bounds: { x: 0, y: 0, width: 300, height: 120 },
        layout: 'horizontal',
      },
    });
  });

  it('defaults the layout to horizontal for files saved before #57', () => {
    const stored = { enabled: true, opacity: 0.7, bounds: { x: 5, y: 6, width: 300, height: 110 } };
    const parsed = parseStoredSettings({ overlays: { graph: stored, metrics: stored } });
    expect(parsed.overlays.metrics).toEqual({ ...stored, layout: 'horizontal' });
    expect(parsed.overlays.graph).toEqual({ ...stored, layout: 'horizontal' });
  });

  it('keeps a stored vertical metrics layout, checking bounds against its minimum', () => {
    const column = { x: 0, y: 100, width: 140, height: 400 };
    const parsed = parseStoredSettings({
      overlays: { metrics: { layout: 'vertical', bounds: column } },
    });
    expect(parsed.overlays.metrics.layout).toBe('vertical');
    expect(parsed.overlays.metrics.bounds).toEqual(column);
    // 140 px wide would be too narrow for horizontal: only valid because vertical.
    const asHorizontal = parseStoredSettings({ overlays: { metrics: { bounds: column } } });
    expect(asHorizontal.overlays.metrics.bounds).toBeNull();
  });

  it('drops a layout the panel does not offer', () => {
    const parsed = parseStoredSettings({
      overlays: { graph: { layout: 'vertical' }, metrics: { layout: 'diagonal' } },
    });
    expect(parsed.overlays.graph.layout).toBe('horizontal');
    expect(parsed.overlays.metrics.layout).toBe('horizontal');
  });

  it('defaults a missing panel', () => {
    expect(parseStoredSettings({ overlays: {} }).overlays).toEqual(DEFAULT_SETTINGS.overlays);
  });
});

describe('powerAverageSec', () => {
  it('switches between instant and 3 s', () => {
    const result = applySettingsPatch(DEFAULT_SETTINGS, { powerAverageSec: 0 });
    expect(result).toEqual({ ok: true, settings: { ...DEFAULT_SETTINGS, powerAverageSec: 0 } });
  });

  it.each([5, '3', null])('rejects %s', (powerAverageSec) => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { powerAverageSec })).toEqual({
      ok: false,
      errors: { powerAverageSec: 'powerAverageSec must be one of 0, 3' },
    });
  });

  it('defaults a bad stored value to 3 s', () => {
    expect(parseStoredSettings({ ftp: 250, powerAverageSec: 10 }).powerAverageSec).toBe(3);
  });
});

describe('heart rate range', () => {
  it('applies resting and max HR, separately or together', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { maxHr: 170 })).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, maxHr: 170 },
    });
    // Moving both past each other in one patch is fine: checked on the result.
    const high = { ...DEFAULT_SETTINGS, restingHr: 60, maxHr: 100 };
    expect(applySettingsPatch(high, { restingHr: 110, maxHr: 200 })).toEqual({
      ok: true,
      settings: { ...high, restingHr: 110, maxHr: 200 },
    });
  });

  it.each([
    [{ restingHr: 29 }, 'restingHr', 'Resting heart rate must be between 30 and 230 bpm'],
    [{ maxHr: 231 }, 'maxHr', 'Max heart rate must be between 30 and 230 bpm'],
    [{ maxHr: 170.5 }, 'maxHr', 'Max heart rate must be a whole number of bpm'],
    [{ restingHr: '50' }, 'restingHr', 'Resting heart rate must be a number'],
  ])('rejects %j', (patch, field, message) => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, patch)).toEqual({
      ok: false,
      errors: { [field]: message },
    });
  });

  it('rejects resting at or above max, blaming the field that was changed', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { restingHr: 180 })).toEqual({
      ok: false,
      errors: { restingHr: 'Resting heart rate must be below max heart rate' },
    });
    expect(applySettingsPatch(DEFAULT_SETTINGS, { maxHr: 40 })).toEqual({
      ok: false,
      errors: { maxHr: 'Resting heart rate must be below max heart rate' },
    });
  });

  it('falls back to the default pair when the stored pair is invalid', () => {
    expect(parseStoredSettings({ restingHr: 60, maxHr: 175 })).toMatchObject({
      restingHr: 60,
      maxHr: 175,
    });
    expect(parseStoredSettings({ restingHr: 190, maxHr: 175 })).toMatchObject({
      restingHr: 50,
      maxHr: 180,
      lthr: 160,
      hrErgMinFtp: 0.4,
      hrErgMaxFtp: 0.85,
      intervalsAutoUpload: true,
      minimizeOnRideStart: true,
    });
    expect(parseStoredSettings({ restingHr: 60 })).toMatchObject({ restingHr: 50, maxHr: 180 });
  });
});

describe('minimizeOnRideStart', () => {
  it('defaults to on and accepts a boolean', () => {
    expect(DEFAULT_SETTINGS.minimizeOnRideStart).toBe(true);
    expect(applySettingsPatch(DEFAULT_SETTINGS, { minimizeOnRideStart: false })).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, minimizeOnRideStart: false },
    });
  });

  it('rejects anything else and fills it in for older files', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { minimizeOnRideStart: 'yes' }).ok).toBe(false);
    expect(parseStoredSettings({ ftp: 250 }).minimizeOnRideStart).toBe(true);
    expect(parseStoredSettings({ ftp: 250, minimizeOnRideStart: 1 }).minimizeOnRideStart).toBe(
      true,
    );
  });
});

describe('LTHR', () => {
  it('applies an LTHR between resting and max', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { lthr: 165 })).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, lthr: 165 },
    });
    expect(applySettingsPatch(DEFAULT_SETTINGS, { lthr: 180 })).toMatchObject({ ok: true });
  });

  it.each([
    [{ lthr: 181 }, 'lthr', 'LTHR must not be above max heart rate'],
    [{ lthr: 50 }, 'lthr', 'LTHR must be above resting heart rate'],
    [{ lthr: 160.5 }, 'lthr', 'LTHR must be a whole number of bpm'],
    [{ maxHr: 155 }, 'maxHr', 'LTHR must not be above max heart rate'],
    [{ restingHr: 165 }, 'restingHr', 'LTHR must be above resting heart rate'],
  ])('rejects %j', (patch, field, message) => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, patch)).toEqual({
      ok: false,
      errors: { [field]: message },
    });
  });

  it('accepts LTHR and max moved together', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { maxHr: 150, lthr: 140 })).toMatchObject({
      ok: true,
      settings: { maxHr: 150, lthr: 140 },
    });
  });

  it('fits a stored LTHR that does not fit the stored HR range', () => {
    expect(parseStoredSettings({ restingHr: 60, maxHr: 175, lthr: 150 }).lthr).toBe(150);
    // Invalid: the default (160), moved inside the range if need be.
    expect(parseStoredSettings({ restingHr: 60, maxHr: 175, lthr: 190 }).lthr).toBe(160);
    expect(parseStoredSettings({ restingHr: 60, maxHr: 150 }).lthr).toBe(150);
  });
});

describe('heart-rate ERG power range', () => {
  it('applies the range as FTP fractions, rounded to whole percent', () => {
    expect(
      applySettingsPatch(DEFAULT_SETTINGS, { hrErgMinFtp: 0.45, hrErgMaxFtp: 0.800000001 }),
    ).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, hrErgMinFtp: 0.45, hrErgMaxFtp: 0.8 },
    });
  });

  it.each([
    [{ hrErgMinFtp: 0.1 }, 'hrErgMinFtp', 'HR ERG minimum power must be between 20 and 150 % FTP'],
    [{ hrErgMaxFtp: '0.8' }, 'hrErgMaxFtp', 'HR ERG maximum power must be a number'],
    [{ hrErgMinFtp: 0.9 }, 'hrErgMinFtp', 'HR ERG minimum power must be below the maximum'],
    [{ hrErgMaxFtp: 0.4 }, 'hrErgMaxFtp', 'HR ERG minimum power must be below the maximum'],
  ])('rejects %j', (patch, field, message) => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, patch)).toEqual({
      ok: false,
      errors: { [field]: message },
    });
  });

  it('falls back to the default range when the stored one is invalid', () => {
    expect(parseStoredSettings({ hrErgMinFtp: 0.5, hrErgMaxFtp: 0.9 })).toMatchObject({
      hrErgMinFtp: 0.5,
      hrErgMaxFtp: 0.9,
    });
    expect(parseStoredSettings({ hrErgMinFtp: 0.9, hrErgMaxFtp: 0.5 })).toMatchObject({
      hrErgMinFtp: 0.4,
      hrErgMaxFtp: 0.85,
    });
  });
});

describe('intervalsAutoUpload', () => {
  it('switches on and off, and rejects non-booleans', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { intervalsAutoUpload: false })).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, intervalsAutoUpload: false },
    });
    expect(applySettingsPatch(DEFAULT_SETTINGS, { intervalsAutoUpload: 'no' }).ok).toBe(false);
  });

  it('defaults to on for files saved before it existed', () => {
    expect(parseStoredSettings({ ftp: 250 }).intervalsAutoUpload).toBe(true);
  });
});

describe('overlayTheme', () => {
  it('defaults to classic, including for files saved before themes existed', () => {
    expect(DEFAULT_SETTINGS.overlayTheme).toBe('classic');
    expect(parseStoredSettings({ ftp: 250 }).overlayTheme).toBe('classic');
    expect(parseStoredSettings({ overlayTheme: 'neon' }).overlayTheme).toBe('classic');
  });

  it('switches theme and rejects unknown ones', () => {
    expect(applySettingsPatch(DEFAULT_SETTINGS, { overlayTheme: 'bold' })).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, overlayTheme: 'bold' },
    });
    expect(applySettingsPatch(DEFAULT_SETTINGS, { overlayTheme: 'neon' })).toEqual({
      ok: false,
      errors: { overlayTheme: 'overlayTheme must be one of classic, bold' },
    });
  });
});

describe('parseStoredSettings', () => {
  it('keeps valid stored values', () => {
    const stored = {
      version: 2,
      ftp: 285,
      riderWeightKg: 68.5,
      useSimulatedTrainer: true,
      overlays: {
        graph: {
          enabled: false,
          opacity: 0.7,
          bounds: { x: 100, y: 900, width: 600, height: 100 },
          layout: 'horizontal',
        },
        metrics: {
          enabled: true,
          opacity: 0.6,
          bounds: { x: -1500, y: 40, width: 140, height: 400 },
          layout: 'vertical',
        },
      },
      overlayTheme: 'bold',
      powerAverageSec: 0,
      restingHr: 48,
      maxHr: 172,
      lthr: 158,
      hrErgMinFtp: 0.5,
      hrErgMaxFtp: 0.9,
      intervalsAutoUpload: false,
      minimizeOnRideStart: false,
    };
    expect(parseStoredSettings(stored)).toEqual(stored);
  });

  it('fills in useSimulatedTrainer for files saved before it existed', () => {
    expect(parseStoredSettings({ version: 1, ftp: 285 })).toEqual({
      version: 2,
      ftp: 285,
      riderWeightKg: 75,
      useSimulatedTrainer: false,
      overlays: DEFAULT_SETTINGS.overlays,
      overlayTheme: 'classic',
      powerAverageSec: 3,
      restingHr: 50,
      maxHr: 180,
      lthr: 160,
      hrErgMinFtp: 0.4,
      hrErgMaxFtp: 0.85,
      intervalsAutoUpload: true,
      minimizeOnRideStart: true,
    });
  });

  it('defaults a non-boolean useSimulatedTrainer', () => {
    expect(parseStoredSettings({ ftp: 285, useSimulatedTrainer: 'yes' }).useSimulatedTrainer).toBe(
      false,
    );
  });

  it('drops unknown stored fields', () => {
    expect(parseStoredSettings({ version: 1, ftp: 285, theme: 'dark' })).toEqual({
      version: 2,
      ftp: 285,
      riderWeightKg: 75,
      useSimulatedTrainer: false,
      overlays: DEFAULT_SETTINGS.overlays,
      overlayTheme: 'classic',
      powerAverageSec: 3,
      restingHr: 50,
      maxHr: 180,
      lthr: 160,
      hrErgMinFtp: 0.4,
      hrErgMaxFtp: 0.85,
      intervalsAutoUpload: true,
      minimizeOnRideStart: true,
    });
  });

  it.each([
    ['nothing stored', undefined],
    ['null', null],
    ['a non-object', 'garbage'],
    ['an empty object', {}],
    ['an invalid FTP', { version: 1, ftp: -5 }],
    ['a string FTP', { version: 1, ftp: '250' }],
  ])('falls back to defaults for %s', (_, raw) => {
    expect(parseStoredSettings(raw)).toEqual(DEFAULT_SETTINGS);
  });

  it('stamps the current version on older files', () => {
    expect(parseStoredSettings({ ftp: 230 })).toEqual({
      version: SETTINGS_VERSION,
      ftp: 230,
      riderWeightKg: 75,
      useSimulatedTrainer: false,
      overlays: DEFAULT_SETTINGS.overlays,
      overlayTheme: 'classic',
      powerAverageSec: 3,
      restingHr: 50,
      maxHr: 180,
      lthr: 160,
      hrErgMinFtp: 0.4,
      hrErgMaxFtp: 0.85,
      intervalsAutoUpload: true,
      minimizeOnRideStart: true,
    });
  });
});
