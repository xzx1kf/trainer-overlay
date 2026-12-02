// Make sure the Electron binary is downloaded before electron-vite starts.
//
// Since Electron 45 the binary isn't fetched at `npm ci`; it downloads the
// first time the `electron` package is loaded. electron-vite doesn't load it,
// it only looks for the downloaded binary, and fails with "Electron uninstall"
// on a fresh install. Loading the package here triggers the download.
import { createRequire } from 'node:module';

const electronPath = createRequire(import.meta.url)('electron');
console.log(`Electron binary: ${electronPath}`);
