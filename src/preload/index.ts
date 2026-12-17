import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { runShutdown, type ShutdownHandler } from '../core/lifecycle/shutdown';
import type { Settings, SettingsUpdate } from '../core';
import {
  IpcChannel,
  type AppInfo,
  type BluetoothDeviceInfo,
  type OverlayFrame,
  type OverlayStatus,
  type IntervalsAccount,
  type PlannedWorkoutsResult,
  type RideCommand,
  type RideUploadStatus,
  type SetIntervalsKeyResult,
  type SavedRide,
  type TrainerOverlayApi,
  type WorkoutFile,
} from './api';

/** Subscribe to a main -> renderer channel, passing on only the payload. */
function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  // The IPC event object must not reach the page.
  const handler = (_event: IpcRendererEvent, value: T) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const beforeCloseHandlers = new Set<ShutdownHandler>();

ipcRenderer.on(IpcChannel.prepareToClose, () => {
  void runShutdown(beforeCloseHandlers).then(() => ipcRenderer.send(IpcChannel.readyToClose));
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
    onBeforeClose: (handler, phase = 'release') => {
      // Wrap so the same function can be registered twice and removed independently.
      const entry: ShutdownHandler = { phase, run: () => handler() };
      beforeCloseHandlers.add(entry);
      return () => {
        beforeCloseHandlers.delete(entry);
      };
    },
  },
  overlay: {
    setVisible: (panel, visible) =>
      ipcRenderer.invoke(IpcChannel.setOverlayVisible, panel, visible) as Promise<void>,
    showForRide: () => ipcRenderer.invoke(IpcChannel.showOverlaysForRide) as Promise<void>,
    setInteractive: (interactive) =>
      ipcRenderer.send(IpcChannel.setOverlayInteractive, interactive),
    getStatus: () => ipcRenderer.invoke(IpcChannel.getOverlayStatus) as Promise<OverlayStatus>,
    onStatus: (listener) => subscribe<OverlayStatus>(IpcChannel.overlayStatus, listener),
    publish: (frame) => ipcRenderer.send(IpcChannel.publishOverlayFrame, frame),
    onFrame: (listener) => subscribe<OverlayFrame>(IpcChannel.overlayFrame, listener),
  },
  workout: {
    openFile: () => ipcRenderer.invoke(IpcChannel.openWorkoutFile) as Promise<WorkoutFile | null>,
  },
  ride: {
    sendCommand: (command) => ipcRenderer.send(IpcChannel.sendRideCommand, command),
    onCommand: (listener) => subscribe<RideCommand>(IpcChannel.rideCommand, listener),
    requestEnd: () => ipcRenderer.send(IpcChannel.requestEndRide),
    publishStatus: (status) => ipcRenderer.send(IpcChannel.rideStatus, status),
    onEnd: (listener) => subscribe<undefined>(IpcChannel.endRide, () => listener()),
  },
  rides: {
    save: (bytes, info) =>
      ipcRenderer.invoke(IpcChannel.saveRide, bytes, info) as Promise<SavedRide>,
    exportFile: (path) => ipcRenderer.invoke(IpcChannel.exportRide, path) as Promise<string | null>,
    showInFolder: (path) => ipcRenderer.invoke(IpcChannel.showRideInFolder, path) as Promise<void>,
    openFolder: () => ipcRenderer.invoke(IpcChannel.openRidesFolder) as Promise<void>,
  },
  intervals: {
    getAccount: () =>
      ipcRenderer.invoke(IpcChannel.getIntervalsAccount) as Promise<IntervalsAccount>,
    setKey: (apiKey) =>
      ipcRenderer.invoke(IpcChannel.setIntervalsKey, apiKey) as Promise<SetIntervalsKeyResult>,
    removeKey: () => ipcRenderer.invoke(IpcChannel.removeIntervalsKey) as Promise<void>,
    onAccount: (listener) => subscribe<IntervalsAccount>(IpcChannel.intervalsAccount, listener),
    getUpload: (path) =>
      ipcRenderer.invoke(IpcChannel.getRideUpload, path) as Promise<RideUploadStatus | null>,
    onUpload: (listener) => subscribe<RideUploadStatus>(IpcChannel.rideUpload, listener),
    retryUpload: (path) => ipcRenderer.invoke(IpcChannel.retryRideUpload, path) as Promise<void>,
    listPlanned: () =>
      ipcRenderer.invoke(IpcChannel.listPlannedWorkouts) as Promise<PlannedWorkoutsResult>,
  },
  windows: {
    openSettings: () => ipcRenderer.invoke(IpcChannel.openSettingsWindow) as Promise<void>,
  },
};

contextBridge.exposeInMainWorld('api', api);
