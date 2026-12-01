// Spike #2: can Web Bluetooth inside Electron on Windows talk to the Neo 2?
// Usage: npx electron . [--name=tacx|neo] [--listen=20] [--erg=100]
//   --erg=W  ALSO writes to the FTMS control point: request control, set target W for 20 s, then reset.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const arg = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.split('=').slice(1).join('=') : d;
};
const namePattern = new RegExp(arg('name', 'tacx|neo'), 'i');
const listenS = Number(arg('listen', '20'));
const ergWatts = arg('erg') ? Number(arg('erg')) : null;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 700,
    height: 500,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });

  let pickTimer = null;
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    const match = devices.find((d) => namePattern.test(d.deviceName || ''));
    if (match) {
      clearTimeout(pickTimer);
      console.log(`[main] picked ${match.deviceName} (${match.deviceId})`);
      callback(match.deviceId);
    } else if (!pickTimer) {
      pickTimer = setTimeout(() => {
        console.log(`[main] no matching device; saw: ${devices.map((d) => d.deviceName).join(', ')}`);
        callback('');
      }, 20000);
    }
  });
  win.webContents.on('console-message', (e) => console.log(`[renderer] ${e.message}`));

  await win.loadFile('probe.html');
  let result;
  try {
    // userGesture=true satisfies requestDevice()'s user-activation requirement.
    result = await win.webContents.executeJavaScript(
      `runProbe(${JSON.stringify({ listenS, ergWatts })})`,
      true,
    );
  } catch (err) {
    result = { error: String(err) };
  }
  const outDir = path.join(__dirname, '..', 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `webbluetooth-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(`[main] wrote ${out}`);
  app.quit();
});
