import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  applySettingsPatch,
  DEFAULT_SETTINGS,
  parseStoredSettings,
  type Settings,
  type SettingsUpdate,
} from '../core';

/**
 * Settings persisted as JSON at `filePath` (in Electron's userData folder).
 * No Electron imports, so it can be tested against a temp directory.
 */
export class SettingsStore {
  private settings: Settings = DEFAULT_SETTINGS;
  /** Saves run one after another so an older write never lands last. */
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string,
    private readonly log: (message: string) => void = console.warn,
  ) {}

  /** Read settings from disk. A missing or damaged file gives defaults. */
  async load(): Promise<Settings> {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(this.filePath, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.log(`Could not read settings from ${this.filePath}, using defaults: ${String(error)}`);
      }
    }
    this.settings = parseStoredSettings(raw);
    return this.settings;
  }

  get(): Settings {
    return this.settings;
  }

  /** Validate and apply a patch, then save. Invalid patches change nothing. */
  async update(patch: unknown): Promise<SettingsUpdate> {
    const result = applySettingsPatch(this.settings, patch);
    if (result.ok) {
      this.settings = result.settings;
      await this.save(result.settings);
    }
    return result;
  }

  private save(settings: Settings): Promise<void> {
    const write = async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      // Write then rename, so a crash mid-write never leaves a half-written file.
      const tmp = `${this.filePath}.tmp`;
      await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
      await rename(tmp, this.filePath);
    };
    this.saving = this.saving.then(write, write);
    return this.saving;
  }
}
