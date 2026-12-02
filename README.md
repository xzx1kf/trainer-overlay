# trainer-overlay

A Windows desktop app for indoor cycling: connect a smart trainer over Bluetooth, ride structured workouts in ERG mode, and watch a compact always-on-top overlay while streaming video on the same PC.

Status: pre-alpha. See the [v0.1 MVP milestone](../../milestone/1).

## Requirements

- Windows 10/11 x64
- Node.js (version in [`.nvmrc`](.nvmrc)) and npm

## Run it

```sh
npm ci            # install dependencies
npm run dev       # start the app with hot reload
```

The first `npm run dev` after an install downloads the Electron binary (~100 MB) into `node_modules/electron`, so it takes a moment.

Other commands:

```sh
npm run build     # production build into out/
npm run preview   # run the production build
npm run check     # lint, format check, typecheck and tests (what CI runs)
```

## Settings

Settings (currently just FTP) are saved to `%APPDATA%\trainer-overlay\settings.json`. Delete the file to reset to defaults.

## Layout

| Folder          | What lives there                                                    |
| --------------- | ------------------------------------------------------------------- |
| `src/main/`     | Electron main process: windows, IPC handlers                        |
| `src/preload/`  | The typed API exposed to the renderer (`api.ts` is the contract)    |
| `src/renderer/` | React UI                                                            |
| `src/core/`     | Pure TypeScript domain logic (no Electron, DOM or Node I/O), tested |
