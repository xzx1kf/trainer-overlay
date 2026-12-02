import { ipcMain, type BrowserWindow, type WebContents } from 'electron';
import { IpcChannel, type BluetoothDeviceInfo } from '../preload/api';

interface PendingChoice {
  callback: (deviceId: string) => void;
  offered: Set<string>;
}

const pending = new Map<WebContents, PendingChoice>();

/**
 * Electron has no built-in Bluetooth chooser: `requestDevice()` in the page
 * fires `select-bluetooth-device` here (repeatedly, as devices are found).
 * Forward the list to the page, which shows its own picker and answers on
 * `bluetooth:choose`.
 */
export function attachBluetoothPicker(win: BrowserWindow): void {
  const contents = win.webContents;
  contents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    const list: BluetoothDeviceInfo[] = devices.map((d) => ({
      id: d.deviceId,
      name: d.deviceName || 'Unnamed device',
    }));
    pending.set(contents, { callback, offered: new Set(list.map((d) => d.id)) });
    contents.send(IpcChannel.bluetoothDevices, list);
  });
  contents.once('destroyed', () => pending.delete(contents));
}

export function registerBluetoothIpc(): void {
  // `deviceId` comes from the page: only accept one we offered, or '' to cancel.
  ipcMain.handle(IpcChannel.chooseBluetoothDevice, (event, deviceId: unknown) => {
    const choice = pending.get(event.sender);
    if (!choice) return false;
    if (typeof deviceId !== 'string' || (deviceId !== '' && !choice.offered.has(deviceId))) {
      return false;
    }
    pending.delete(event.sender);
    choice.callback(deviceId);
    return true;
  });
}
