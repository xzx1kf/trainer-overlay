import { describe, expect, it } from 'vitest';
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  FTP_MAX,
  FTP_MIN,
  parseStoredSettings,
  SETTINGS_VERSION,
  validateFtp,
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

  it('applies opacity and bounds', () => {
    const bounds = { x: 10, y: 20, width: 300, height: 120 };
    expect(applySettingsPatch(current, { overlayOpacity: 0.5, overlayBounds: bounds })).toEqual({
      ok: true,
      settings: { ...current, overlayOpacity: 0.5, overlayBounds: bounds },
    });
  });

  it('clears bounds with null', () => {
    const placed = { ...current, overlayBounds: { x: 0, y: 0, width: 300, height: 120 } };
    expect(applySettingsPatch(placed, { overlayBounds: null })).toEqual({
      ok: true,
      settings: { ...placed, overlayBounds: null },
    });
  });

  it.each([0.2, 1.5, Number.NaN, '0.5'])('rejects opacity %s', (overlayOpacity) => {
    const result = applySettingsPatch(current, { overlayOpacity });
    expect(result.ok).toBe(false);
  });

  it.each([
    { x: 0, y: 0, width: 100, height: 120 },
    { x: 0.5, y: 0, width: 300, height: 120 },
    { x: 0, y: 0, width: 300 },
    'here',
  ])('rejects bounds %j', (overlayBounds) => {
    const result = applySettingsPatch(current, { overlayBounds });
    expect(result.ok).toBe(false);
  });

  it('falls back to defaults for bad stored overlay values', () => {
    const parsed = parseStoredSettings({ ftp: 250, overlayOpacity: 3, overlayBounds: { x: 1 } });
    expect(parsed.overlayOpacity).toBe(0.85);
    expect(parsed.overlayBounds).toBeNull();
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
    });
    expect(parseStoredSettings({ restingHr: 60 })).toMatchObject({ restingHr: 50, maxHr: 180 });
  });
});

describe('parseStoredSettings', () => {
  it('keeps valid stored values', () => {
    const stored = {
      version: 1,
      ftp: 285,
      useSimulatedTrainer: true,
      overlayOpacity: 0.6,
      overlayBounds: { x: -1500, y: 40, width: 400, height: 150 },
      powerAverageSec: 0,
      restingHr: 48,
      maxHr: 172,
    };
    expect(parseStoredSettings(stored)).toEqual(stored);
  });

  it('fills in useSimulatedTrainer for files saved before it existed', () => {
    expect(parseStoredSettings({ version: 1, ftp: 285 })).toEqual({
      version: 1,
      ftp: 285,
      useSimulatedTrainer: false,
      overlayOpacity: 0.85,
      overlayBounds: null,
      powerAverageSec: 3,
      restingHr: 50,
      maxHr: 180,
    });
  });

  it('defaults a non-boolean useSimulatedTrainer', () => {
    expect(parseStoredSettings({ ftp: 285, useSimulatedTrainer: 'yes' }).useSimulatedTrainer).toBe(
      false,
    );
  });

  it('drops unknown stored fields', () => {
    expect(parseStoredSettings({ version: 1, ftp: 285, theme: 'dark' })).toEqual({
      version: 1,
      ftp: 285,
      useSimulatedTrainer: false,
      overlayOpacity: 0.85,
      overlayBounds: null,
      powerAverageSec: 3,
      restingHr: 50,
      maxHr: 180,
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
      useSimulatedTrainer: false,
      overlayOpacity: 0.85,
      overlayBounds: null,
      powerAverageSec: 3,
      restingHr: 50,
      maxHr: 180,
    });
  });
});
