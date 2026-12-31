# trainer-overlay

A Windows desktop app for indoor cycling: connect a smart trainer over Bluetooth, ride structured workouts in ERG mode, and watch a compact always-on-top overlay while streaming video on the same PC.

Status: pre-alpha. See the [v0.1 MVP milestone](../../milestone/1).

## Install

Download `trainer-overlay-setup-<version>.exe` from [Releases](../../releases) and run it. It installs for your Windows user only (no admin prompt), adds a Start menu shortcut and opens the app. To update, run a newer installer over the top.

The installer isn't code-signed yet, so Windows SmartScreen may say "Windows protected your PC". If you downloaded it from this repository's Releases page, choose **More info**, then **Run anyway**.

Settings, the intervals.icu key and saved rides are shared with a copy run from source, and uninstalling keeps them. Only one copy runs at a time: starting the other brings back the window that is already open.

## Requirements (to run from source)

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
npm run dist      # build the Windows installer into release/
npm run icon      # redraw build/icon.ico after changing the tray icon
```

## Release

1. In a pull request, set the new version: `npm version 0.2.0 --no-git-tag-version`.
2. Once it's merged, tag that commit on `main` and push the tag:

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

The [Release workflow](.github/workflows/release.yml) checks that the tag matches `package.json`, builds the installer and attaches it to a new GitHub Release.

## Settings

Settings (currently just FTP) are saved to `%APPDATA%\trainer-overlay\settings.json`. Delete the file to reset to defaults.

## Layout

| Folder          | What lives there                                                    |
| --------------- | ------------------------------------------------------------------- |
| `src/main/`     | Electron main process: windows, IPC handlers                        |
| `src/preload/`  | The typed API exposed to the renderer (`api.ts` is the contract)    |
| `src/renderer/` | React UI                                                            |
| `src/core/`     | Pure TypeScript domain logic (no Electron, DOM or Node I/O), tested |
