# Keeping the PC awake during a ride (spike #51)

Checked 2026-12-21 on the riding laptop: Windows 11 Pro (build 26300), HP power plan "HP Optimized (Modern Standby)", Electron 45.6.0, app at `main` cf8b565.

| Setting (current plan) | On mains | On battery |
| ---------------------- | -------- | ---------- |
| Turn off display after | 10 min   | 10 min     |
| Sleep after            | 10 min   | 10 min     |
| Screensaver            | none set | none set   |

## Decision

- **Before this spike the app did nothing to stay awake.** There was no `powerSaveBlocker`, `powerMonitor` or `SetThreadExecutionState` anywhere in `src/`. Pedalling gives Windows no keyboard or mouse input, so a ride with no video playing reaches the 10-minute display timeout, and the PC can sleep 10 minutes in.
- **Fix: hold `powerSaveBlocker.start('prevent-display-sleep')` in the main process while a ride is running or paused**, and stop it when the ride finishes, is closed, the main window closes, its renderer crashes, or the app quits. Implemented in `src/main/keep-awake.ts` (PR for #51).
- **`prevent-display-sleep`, not `prevent-app-suspension`.** Electron documents `prevent-display-sleep` as keeping both the system and the screen active. `prevent-app-suspension` lets the screen turn off, which hides the overlay. On this laptop it would also allow Modern Standby (see below).
- **No setting to turn it off for now.** The block only exists while a ride is active, and Windows releases it when the process exits. Add a setting only if someone asks for one.

## Why it matters

| What Windows does     | Effect on a ride                                                                                                                                                                                           |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Display off / lock    | BLE and the workout clock keep running (main window has `backgroundThrottling: false`, #38), but the overlay can't be seen. With Modern Standby, the display turning off can also lead to standby (below). |
| Screensaver           | Covers the overlay. None is set on this laptop.                                                                                                                                                            |
| Sleep (S3 or standby) | Desktop apps are suspended and Bluetooth drops: the Neo 2 leaves ERG, the HR strap disconnects, the recording has a gap.                                                                                   |

### Modern Standby

This laptop uses Modern Standby (S0 low-power idle), not S3 sleep. When the display turns off from idle, Windows can enter standby soon after and suspends desktop apps through the Desktop Activity Moderator. So on this hardware "only the screen turned off" is not safe: keeping the display on is what keeps the ride alive.

### Video playing at the same time

A browser or video player playing a video holds its own display request, so the screen usually stays on. That hides the problem until the video is paused, ends, or sits in a background tab, when the video's request goes away. With the fix the app holds its own request, so the video no longer matters.

## Where the block starts and stops

The main window already tells main the ride's state over `ride:status` (`none`, `running`, `paused`, `finished`; added for the tray in #64). `KeepAwake` follows it:

| Event                                         | Block            |
| --------------------------------------------- | ---------------- |
| Ride starts (`running`)                       | started          |
| Pause / resume                                | kept (one block) |
| Ride finishes (`finished`) or closed (`none`) | stopped          |
| Main window closed                            | stopped          |
| Main window renderer crashes                  | stopped          |
| App quits (`will-quit`)                       | stopped          |

Connecting the trainer without starting a ride does not hold a block; the PC can still sleep while the rider is sitting in the app between rides.

## How to see the block

`powercfg /requests` lists the active power requests. It needs an **elevated** (Run as administrator) PowerShell. During a ride the app should appear under `DISPLAY:` (as `[PROCESS] ...\electron.exe` in dev, or the packaged exe) and possibly `SYSTEM:`; after the ride ends it should be gone.

## Manual check

Use the simulated trainer (Settings → Use simulated trainer), so nothing is sent to the Neo 2.

1. In Settings → System → Power, set the screen to turn off after **1 minute** and sleep after **2 minutes** (on mains; repeat on battery if wanted). Close all video.
2. `npm run dev`, load any workout and start the ride. Don't touch the mouse or keyboard.
3. In an elevated PowerShell, run `powercfg /requests`: the app is listed under `DISPLAY:`.
4. Leave it 5 minutes: the screen stays on and the ride keeps ticking.
5. End the ride. `powercfg /requests` no longer lists the app; the screen turns off about 1 minute later.
6. Put the timeouts back to 10 minutes.

Question 4 of the issue (do BLE and ERG keep working if the screen turns off or the rider locks with Win+L mid-ride) needs the real Neo 2 and is left for a ride; with the block held, Windows itself no longer turns the screen off.

## Not covered

- **Lid closed**: the lid action (sleep) still applies; a power request does not stop it.
- **Battery saver / critical battery**: Windows can still sleep or hibernate at critical battery.
- **Group Policy "machine inactivity limit"** locks the PC regardless of power requests. Not set on a home PC.
