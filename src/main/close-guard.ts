import { ipcMain, type BrowserWindow } from 'electron';
import { IpcChannel } from '../preload/api';

/** Longest we wait for the page to release ERG and disconnect. */
const PREPARE_TIMEOUT_MS = 3000;

/**
 * Before a window closes (close button, or app quit, which closes every
 * window), let its page shut down cleanly: e.g. take the trainer out of ERG
 * and disconnect. Closes anyway if the page doesn't answer in time.
 */
export function guardWindowClose(win: BrowserWindow): void {
  let prepared = false;
  win.on('close', (event) => {
    if (prepared || win.webContents.isDestroyed()) return;
    event.preventDefault();
    void prepare(win).finally(() => {
      prepared = true;
      if (!win.isDestroyed()) win.close();
    });
  });
}

function prepare(win: BrowserWindow): Promise<void> {
  const contents = win.webContents;
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      ipcMain.removeListener(IpcChannel.readyToClose, onReady);
      resolve();
    };
    const onReady = (event: Electron.IpcMainEvent) => {
      if (event.sender === contents) done();
    };
    const timer = setTimeout(done, PREPARE_TIMEOUT_MS);
    ipcMain.on(IpcChannel.readyToClose, onReady);
    contents.send(IpcChannel.prepareToClose);
  });
}
