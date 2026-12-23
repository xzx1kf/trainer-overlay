# trainer-overlay

Windows desktop app (Electron) for indoor cycling: connect a Tacx Neo 2 over Bluetooth LE, ride structured workouts in ERG mode, and show a compact, always-on-top, semi-transparent overlay while streaming video on the same PC.

## Git & GitHub workflow (mandatory)

- **Never commit or push to `main`.** Every change goes on a branch and lands via a pull request.
- Branch names: `<type>/<issue#>-<short-slug>`, e.g. `feat/3-zwo-parser`, `spike/1-neo2-ble-services`.
- **Conventional Commits** for every commit and PR title: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`, `ci:`, `build:`, `perf:`. Optional scope: `feat(ble): ...`. Breaking changes use `!`.
- One issue per PR where possible; PR body includes `Closes #N` and how it was tested.
- PRs are squash-merged; the PR title becomes the commit on `main`, so it must be a valid Conventional Commit.
- CI (`lint-and-test`) must be green before merge. Run `npm run check` locally before pushing.
- Claude: open PRs, but **do not merge them**. The maintainer reviews and merges.
- Enable the local push guard once per clone: `git config core.hooksPath .githooks`.

## Stack

| Concern  | Choice                                                                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shell    | Electron, Windows 10/11 x64 target                                                                                                                                                                           |
| Language | TypeScript (strict), ESM                                                                                                                                                                                     |
| Build    | electron-vite (main / preload / renderer); config in `electron.vite.config.ts`                                                                                                                               |
| UI       | React in the renderer                                                                                                                                                                                        |
| BLE      | Web Bluetooth in the renderer via Electron's `select-bluetooth-device` (verified in spike #2). Trainer control via **Tacx FE-C over BLE**: the Neo 2 (fw 2.7.0) has no FTMS. See `docs/ble/neo2-services.md` |
| Tests    | Vitest                                                                                                                                                                                                       |
| Lint     | ESLint (flat config, typescript-eslint) + Prettier                                                                                                                                                           |
| CI       | GitHub Actions, `.github/workflows/ci.yml`                                                                                                                                                                   |

## Commands

```sh
npm ci                # install
npm run check         # lint + format check + typecheck + tests (what CI runs)
npm run lint
npm run format        # write Prettier formatting
npm run typecheck
npm test              # vitest run
npm run test:watch
npm run dev           # run the app with hot reload
npm run build         # production build into out/
npm run dist          # Windows installer into release/ (electron-builder.yml)
```

## Architecture (target layout)

```
src/
  core/      Pure TypeScript domain logic. No Electron, DOM or Node I/O imports.
             workout model, .zwo parser, workout clock/player, ERG target resolution,
             FE-C (and later FTMS) byte encoders & decoders. Everything here is unit tested.
  main/      Electron main process: windows (overlay, settings), IPC, persistence.
  preload/   contextBridge API only; no business logic.
  renderer/  React UI: overlay (graph, metrics) and settings. BLE connection lives here.
tests/       Cross-module tests and fixtures (e.g. sample .zwo files).
docs/        Notes and spike findings (e.g. docs/ble/neo2-services.md).
```

Rules:

- Protocol code (FE-C over BLE now, FTMS possibly later for other trainers) is pure functions in `src/core` operating on `DataView`/`Uint8Array`, so it is testable without hardware. Transport (Web Bluetooth) is a thin adapter.
- The trainer is behind a `Trainer` interface (connect, setTargetPower, data stream) so FTMS, FE-C and a simulated trainer are interchangeable. A **simulated trainer** must exist for development without the bike.
- Electron security defaults: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, explicit IPC channels.
- The preload/renderer contract lives in `src/preload/api.ts` (channel names + `TrainerOverlayApi`); the renderer reaches main only via `window.api`. The sandboxed preload is built as CommonJS (`out/preload/index.cjs`).
- Typecheck is split: `tsconfig.node.json` (main, preload, core, tests; Node types, no DOM) and `tsconfig.web.json` (renderer, core; DOM, no Node). `src/core` must compile under both, and ESLint blocks Electron/Node/React imports there.
- The app name `trainer-overlay` (`name` in `package.json`, `productName` in `electron-builder.yml`) decides the `%APPDATA%` folder. Changing it loses the user's settings and intervals.icu key.
- Releases: pushing a `v*` tag runs `.github/workflows/release.yml`, which publishes the installer. The maintainer pushes tags.

## Domain conventions

- **Units:** power in watts (integer when sent to trainer), cadence in rpm, HR in bpm, durations in **seconds** in the model; `performance.now()`-based ms only inside the clock.
- **Intensity:** stored as a **fraction of FTP** (0.75 = 75 %), matching `.zwo`. Convert to watts only at the edge using the current FTP setting.
- **Workout model must support HR targets from day one.** A step's target is a discriminated union, e.g.
  `{ kind: 'power'; ftpFraction: number }`, `{ kind: 'powerRamp'; from: number; to: number }`,
  `{ kind: 'heartRate'; bpm: number }` (or LTHR fraction), `{ kind: 'free' }`.
  Parsers and the player handle every kind; ERG for HR targets is implemented later.
- Workout formats: `.zwo` first (intervals.icu exports it). intervals.icu API sync is a later milestone; keep the parser output format-agnostic.

## Testing

- New logic in `src/core` ships with Vitest tests in the same PR (`*.test.ts` beside the file).
- BLE parsing tests use captured byte sequences from the real Neo 2 where possible (`tests/fixtures/ble/`).
- Never write to the Neo 2's Nordic DFU service (`0xFE59`) or the unknown vendor services; only FE-C, Cycling Power, CSC and Device Information.
- Hardware-dependent behaviour is verified manually; describe the manual check in the PR.

## Environment notes

- Windows; the user runs PowerShell and Git Bash. If `gh`/`node` aren't on PATH in a fresh shell, they live in `C:\Program Files\GitHub CLI` and `C:\Program Files\nodejs`.
- GitHub repo: `xzx1kf/trainer-overlay` (private).
- Run Vitest via `npm test` / `npm run test:watch`, not bare `npx vitest`: `scripts/vitest.mjs` upper-cases the drive letter, because from a `c:\...` cwd (VS Code terminals) Vitest loads twice and every suite fails with "failed to find the current suite".
