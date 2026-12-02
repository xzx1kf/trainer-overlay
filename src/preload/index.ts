import { contextBridge, ipcRenderer } from 'electron';
import { IpcChannel, type AppInfo, type TrainerOverlayApi } from './api';

const api: TrainerOverlayApi = {
  getAppInfo: () => ipcRenderer.invoke(IpcChannel.getAppInfo) as Promise<AppInfo>,
};

contextBridge.exposeInMainWorld('api', api);
