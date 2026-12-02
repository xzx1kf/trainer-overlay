/**
 * The contract between the preload script and the renderer.
 * Everything the renderer can reach in the main process goes through here.
 */

/** Explicit IPC channel names. Main registers handlers only for these. */
export const IpcChannel = {
  getAppInfo: 'app:get-info',
} as const;

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
}

export interface TrainerOverlayApi {
  getAppInfo(): Promise<AppInfo>;
}
