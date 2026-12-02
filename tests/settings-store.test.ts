import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/core';
import { SettingsStore } from '../src/main/settings-store';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trainer-overlay-settings-'));
  file = join(dir, 'nested', 'settings.json');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const readStored = async () => JSON.parse(await readFile(file, 'utf8')) as unknown;

describe('SettingsStore', () => {
  it('uses defaults when there is no file, without warning', async () => {
    const log = vi.fn();
    const store = new SettingsStore(file, log);
    expect(await store.load()).toEqual(DEFAULT_SETTINGS);
    expect(log).not.toHaveBeenCalled();
  });

  it('saves an update and loads it back in a new store', async () => {
    const store = new SettingsStore(file);
    await store.load();
    expect(await store.update({ ftp: 275 })).toEqual({
      ok: true,
      settings: { version: 1, ftp: 275, useSimulatedTrainer: false },
    });
    expect(await readStored()).toEqual({ version: 1, ftp: 275, useSimulatedTrainer: false });
    expect(await new SettingsStore(file).load()).toEqual({
      version: 1,
      ftp: 275,
      useSimulatedTrainer: false,
    });
  });

  it('does not save or change anything for an invalid update', async () => {
    const store = new SettingsStore(file);
    await store.load();
    const result = await store.update({ ftp: 5 });
    expect(result.ok).toBe(false);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    await expect(readFile(file)).rejects.toThrow();
  });

  it('falls back to defaults and warns on a damaged file', async () => {
    const path = join(dir, 'settings.json');
    await writeFile(path, '{ "ftp": 2', 'utf8');
    const log = vi.fn();
    expect(await new SettingsStore(path, log).load()).toEqual(DEFAULT_SETTINGS);
    expect(log).toHaveBeenCalledOnce();
  });

  it('keeps the last of several quick updates', async () => {
    const store = new SettingsStore(file);
    await store.load();
    await Promise.all([240, 250, 260].map((ftp) => store.update({ ftp })));
    expect(await readStored()).toEqual({ version: 1, ftp: 260, useSimulatedTrainer: false });
  });
});
