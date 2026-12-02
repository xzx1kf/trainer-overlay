import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Settings, SettingsUpdate } from '../core';
import { IpcChannel, type AppInfo, type TrainerOverlayApi } from './api';

const api: TrainerOverlayApi = {
  getAppInfo: () => ipcRenderer.invoke(IpcChannel.getAppInfo) as Promise<AppInfo>,
  settings: {
    get: () => ipcRenderer.invoke(IpcChannel.getSettings) as Promise<Settings>,
    update: (patch) =>
      ipcRenderer.invoke(IpcChannel.updateSettings, patch) as Promise<SettingsUpdate>,
    onChanged: (listener) => {
      // Pass only the settings on: the IPC event object must not reach the page.
      const handler = (_event: IpcRendererEvent, settings: Settings) => listener(settings);
      ipcRenderer.on(IpcChannel.settingsChanged, handler);
      return () => {
        ipcRenderer.removeListener(IpcChannel.settingsChanged, handler);
      };
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
