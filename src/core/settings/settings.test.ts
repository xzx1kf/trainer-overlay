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
  const current: Settings = { version: 1, ftp: 250 };

  it('applies a valid FTP', () => {
    expect(applySettingsPatch(current, { ftp: 280 })).toEqual({
      ok: true,
      settings: { version: 1, ftp: 280 },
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

  it.each([null, 'ftp=250', 250, [250]])('rejects a non-object patch (%s)', (patch) => {
    expect(applySettingsPatch(current, patch)).toEqual({
      ok: false,
      errors: { patch: 'Settings update must be an object' },
    });
  });
});

describe('parseStoredSettings', () => {
  it('keeps valid stored values', () => {
    expect(parseStoredSettings({ version: 1, ftp: 285 })).toEqual({ version: 1, ftp: 285 });
  });

  it('drops unknown stored fields', () => {
    expect(parseStoredSettings({ version: 1, ftp: 285, theme: 'dark' })).toEqual({
      version: 1,
      ftp: 285,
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
    expect(parseStoredSettings({ ftp: 230 })).toEqual({ version: SETTINGS_VERSION, ftp: 230 });
  });
});
