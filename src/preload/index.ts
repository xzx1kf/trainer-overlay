import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { Settings, SettingsUpdate } from '../core';
import { IpcChannel, type AppInfo, type BluetoothDeviceInfo, type TrainerOverlayApi } from './api';

const beforeCloseHandlers = new Set<() => Promise<void> | void>();

ipcRenderer.on(IpcChannel.prepareToClose, () => {
  void Promise.allSettled([...beforeCloseHandlers].map(async (handler) => handler())).then(() =>
    ipcRenderer.send(IpcChannel.readyToClose),
  );
});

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
  bluetooth: {
    onDevices: (listener) => {
      const handler = (_event: IpcRendererEvent, devices: BluetoothDeviceInfo[]) =>
        listener(devices);
      ipcRenderer.on(IpcChannel.bluetoothDevices, handler);
      return () => {
        ipcRenderer.removeListener(IpcChannel.bluetoothDevices, handler);
      };
    },
    chooseDevice: (deviceId) =>
      ipcRenderer.invoke(IpcChannel.chooseBluetoothDevice, deviceId) as Promise<boolean>,
  },
  lifecycle: {
    onBeforeClose: (handler) => {
      // Wrap so the same function can be registered twice and removed independently.
      const entry = () => handler();
      beforeCloseHandlers.add(entry);
      return () => {
        beforeCloseHandlers.delete(entry);
      };
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
