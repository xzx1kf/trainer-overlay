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
  /** Main -> renderer: devices found for a pending requestDevice(). */
  bluetoothDevices: 'bluetooth:devices',
  /** Renderer -> main: the device picked ('' cancels). */
  chooseBluetoothDevice: 'bluetooth:choose',
  /** Main -> renderer: the window is closing; shut down cleanly. */
  prepareToClose: 'window:prepare-to-close',
  /** Renderer -> main: done shutting down. */
  readyToClose: 'window:ready-to-close',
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

export interface BluetoothDeviceInfo {
  id: string;
  name: string;
}

export interface BluetoothApi {
  /**
   * Devices found while a `navigator.bluetooth.requestDevice()` is pending.
   * Called again each time the list changes. Returns an unsubscribe function.
   */
  onDevices(listener: (devices: BluetoothDeviceInfo[]) => void): () => void;
  /** Answer the pending request with a device id, or '' to cancel. */
  chooseDevice(deviceId: string): Promise<boolean>;
}

export interface LifecycleApi {
  /**
   * Run `handler` before the window closes (e.g. release ERG and disconnect).
   * Main waits up to 3 s for all handlers. Returns an unsubscribe function.
   */
  onBeforeClose(handler: () => Promise<void> | void): () => void;
}

export interface TrainerOverlayApi {
  getAppInfo(): Promise<AppInfo>;
  settings: SettingsApi;
  bluetooth: BluetoothApi;
  lifecycle: LifecycleApi;
}
