/**
 * The contract between the preload script and the renderer.
 * Everything the renderer can reach in the main process goes through here.
 */
import type { Settings, SettingsPatch, SettingsUpdate } from '../core';

/** Explicit IPC channel names. Main registers handlers only for these. */
export const IpcChannel = {
  getAppInfo: 'app:get-info',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  /** Main -> renderer: sent to every window after settings change. */
  settingsChanged: 'settings:changed',
} as const;

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
}

export interface SettingsApi {
  get(): Promise<Settings>;
  /** Validated in main; on success every window gets `onChanged`. */
  update(patch: SettingsPatch): Promise<SettingsUpdate>;
  /** Subscribe to changes from any window. Returns an unsubscribe function. */
  onChanged(listener: (settings: Settings) => void): () => void;
}

export interface TrainerOverlayApi {
  getAppInfo(): Promise<AppInfo>;
  settings: SettingsApi;
}
