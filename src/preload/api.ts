/**
 * The contract between the preload script and the renderer.
 * Everything the renderer can reach in the main process goes through here.
 */
import type {
  ConnectionState,
  ErgMode,
  InstantTarget,
  LiveData,
  OverlayPanel,
  PlannedWorkout,
  PlayerState,
  Settings,
  SettingsPatch,
  SettingsUpdate,
  ShutdownPhase,
  Workout,
} from '../core';

/** Explicit IPC channel names. Main registers handlers only for these. */
export const IpcChannel = {
  getAppInfo: 'app:get-info',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  /** Main -> renderer: sent to every window after settings change. */
  settingsChanged: 'settings:changed',
  /** Main -> renderer: devices found for a pending requestDevice(). */
  bluetoothDevices: 'bluetooth:devices',
  /** Renderer -> main: the device picked ('' cancels). */
  chooseBluetoothDevice: 'bluetooth:choose',
  /** Main -> renderer: the window is closing; shut down cleanly. */
  prepareToClose: 'window:prepare-to-close',
  /** Renderer -> main: done shutting down. */
  readyToClose: 'window:ready-to-close',
  /** Renderer -> main: show or hide one overlay window (remembered for the next ride). */
  setOverlayVisible: 'overlay:set-visible',
  /** Overlay -> main: the pointer is on (true) or off (false) the ride controls. */
  setOverlayInteractive: 'overlay:set-interactive',
  /** Renderer -> main: a ride started; show the overlay windows that are switched on. */
  showOverlaysForRide: 'overlay:show-for-ride',
  /** Renderer -> main: current overlay status. */
  getOverlayStatus: 'overlay:get-status',
  /** Main -> renderer: sent to every window when the overlay status changes. */
  overlayStatus: 'overlay:status',
  /** Main window -> main: the latest live data for the overlay. */
  publishOverlayFrame: 'overlay:publish',
  /** Main -> overlay window: live data to show. */
  overlayFrame: 'overlay:frame',
  /** Renderer -> main: show an open-file dialog and return the chosen workout file. */
  openWorkoutFile: 'workout:open',
  /** Overlay -> main: a ride control was clicked. */
  sendRideCommand: 'ride:send-command',
  /** Main window -> main: the ride's state changed (minimise/restore, tray menu). */
  rideStatus: 'ride:status',
  /** Main -> main window: end the ride (from the tray menu). */
  endRide: 'ride:end',
  /** Overlay -> main: End ride was clicked (and confirmed) on the overlay. */
  requestEndRide: 'ride:request-end',
  /** Main -> main window: run a ride control (from the overlay or a global shortcut). */
  rideCommand: 'ride:command',
  /** Renderer -> main: save a finished ride's .fit file to the rides folder. */
  saveRide: 'rides:save',
  /** Renderer -> main: copy a saved ride elsewhere via a save dialog. */
  exportRide: 'rides:export',
  /** Renderer -> main: show a saved ride in Explorer. */
  showRideInFolder: 'rides:show-in-folder',
  /** Renderer → main: open the rides folder in Explorer. */
  openRidesFolder: 'rides:open-folder',
  /** Renderer → main: open (or focus) the Settings window. */
  openSettingsWindow: 'window:open-settings',
  /** Renderer -> main: is an intervals.icu key set, and whose is it? (Never the key.) */
  getIntervalsAccount: 'intervals:get-account',
  /** Renderer -> main: test a new API key and store it encrypted if it works. */
  setIntervalsKey: 'intervals:set-key',
  /** Renderer -> main: forget the API key. */
  removeIntervalsKey: 'intervals:remove-key',
  /** Main -> renderer: the account changed (key set or removed). */
  intervalsAccount: 'intervals:account',
  /** Renderer -> main: upload status of a saved ride. */
  getRideUpload: 'intervals:get-upload',
  /** Main -> renderer: a ride's upload status changed. */
  rideUpload: 'intervals:upload',
  /** Renderer -> main: try a failed upload again. */
  retryRideUpload: 'intervals:retry-upload',
  /** Renderer -> main: planned workouts on the intervals.icu calendar, today and the next days. */
  listPlannedWorkouts: 'intervals:list-planned',
} as const;

/** Largest ride file we accept: a 10-hour ride at 1 Hz is well under 2 MB. */
export const MAX_RIDE_FILE_BYTES = 20 * 1024 * 1024;

/**
 * Ride controls that can come from the overlay or a global shortcut.
 * `intensityUp` / `intensityDown` change the workout's power by 1 % (#70).
 */
export const RIDE_COMMANDS = [
  'togglePause',
  'skipForward',
  'skipBack',
  'intensityUp',
  'intensityDown',
] as const;
export type RideCommand = (typeof RIDE_COMMANDS)[number];

export function isRideCommand(value: unknown): value is RideCommand {
  return (RIDE_COMMANDS as readonly unknown[]).includes(value);
}

/** Where the main window's ride is: none open, running, paused, or finished (not yet closed). */
export const RIDE_STATUSES = ['none', 'running', 'paused', 'finished'] as const;
export type RideStatus = (typeof RIDE_STATUSES)[number];

export function isRideStatus(value: unknown): value is RideStatus {
  return (RIDE_STATUSES as readonly unknown[]).includes(value);
}

/** Largest workout file we read: real .zwo files are a few kB. */
export const MAX_WORKOUT_FILE_BYTES = 1024 * 1024;

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
}

export interface SettingsApi {
  get(): Promise<Settings>;
  /** Validated in main; on success every window gets `onChanged`. */
  update(patch: SettingsPatch): Promise<SettingsUpdate>;
  /** Subscribe to changes from any window. Returns an unsubscribe function. */
  onChanged(listener: (settings: Settings) => void): () => void;
}

export interface BluetoothDeviceInfo {
  id: string;
  name: string;
}

export interface BluetoothApi {
  /**
   * Devices found while a `navigator.bluetooth.requestDevice()` is pending.
   * Called again each time the list changes. Returns an unsubscribe function.
   */
  onDevices(listener: (devices: BluetoothDeviceInfo[]) => void): () => void;
  /** Answer the pending request with a device id, or '' to cancel. */
  chooseDevice(deviceId: string): Promise<boolean>;
}

export interface LifecycleApi {
  /**
   * Run `handler` before the window closes. Handlers run in phases (#43):
   * every `release` handler (take the trainer out of ERG, save the ride)
   * finishes before any `disconnect` handler (other sensors) starts, so their
   * Bluetooth operations don't collide. Main waits up to 3 s in all.
   * Returns an unsubscribe function.
   */
  onBeforeClose(handler: () => Promise<void> | void, phase?: ShutdownPhase): () => void;
}

export interface OverlayStatus {
  /** Which overlay windows are on screen. */
  visible: Record<OverlayPanel, boolean>;
  /** Mouse clicks pass through the overlay to the window below. */
  clickThrough: boolean;
  /** Global shortcut that toggles click-through, or `null` if it couldn't be registered. */
  clickThroughShortcut: string | null;
  /** Global shortcuts for ride controls; `null` where one couldn't be registered. */
  rideShortcuts: Record<RideCommand, string | null>;
}

/** Live data the main window publishes for the overlay to show. */
export interface OverlayFrame {
  trainer: { name: string; state: ConnectionState };
  /**
   * Latest trainer sample merged with the heart-rate strap, or `null` when
   * neither has anything. Power and cadence are absent without a trainer.
   */
  data: LiveData | null;
  /** The workout being ridden, or `null` when no ride is active. */
  ride: {
    /** Changes when a new ride starts. */
    id: number;
    workout: Workout;
    /** FTP the ride uses, to turn watts into FTP fractions. */
    ftp: number;
    workoutName: string;
    state: PlayerState;
    stepLabel: string | null;
    elapsedSec: number;
    /** Position in the workout timeline (differs from elapsed after skips). */
    positionSec: number;
    lapElapsedSec: number;
    lapRemainingSec: number;
    target: InstantTarget | null;
    mode: ErgMode;
    /** In-ride intensity (#70): power targets are this multiple of the plan; 1 = as planned. */
    intensity: number;
  } | null;
}

export interface OverlayApi {
  /** Show or hide one overlay window; remembered as whether it shows with a ride. */
  setVisible(panel: OverlayPanel, visible: boolean): Promise<void>;
  /**
   * Overlay: make this window take clicks while the pointer is on its ride
   * controls, even in click-through mode; `false` puts click-through back.
   */
  setInteractive(interactive: boolean): void;
  /** Show the overlay windows that are switched on (when a ride starts). */
  showForRide(): Promise<void>;
  getStatus(): Promise<OverlayStatus>;
  /** Subscribe to status changes. Returns an unsubscribe function. */
  onStatus(listener: (status: OverlayStatus) => void): () => void;
  /** Main window: send the latest live data to the overlay. */
  publish(frame: OverlayFrame): void;
  /** Overlay window: receive live data. Returns an unsubscribe function. */
  onFrame(listener: (frame: OverlayFrame) => void): () => void;
}

export interface WorkoutFile {
  fileName: string;
  text: string;
}

export interface WorkoutApi {
  /** Show an open-file dialog for .zwo files. `null` if cancelled. Rejects for unreadable or oversized files. */
  openFile(): Promise<WorkoutFile | null>;
}

export interface RideApi {
  /** Overlay: ask the main window to run a ride control. */
  sendCommand(command: RideCommand): void;
  /** Main window: ride controls from the overlay or global shortcuts. Returns an unsubscribe function. */
  onCommand(listener: (command: RideCommand) => void): () => void;
  /** Overlay: end the ride (the main window saves it, as with its End ride button). */
  requestEnd(): void;
  /** Main window: tell main where the ride is (each time it changes). */
  publishStatus(status: RideStatus): void;
  /** Main window: end the ride, asked from the tray menu. Returns an unsubscribe function. */
  onEnd(listener: () => void): () => void;
}

export interface RideFileInfo {
  workoutName: string;
  /** Ride start, Unix ms: the file is named after it. */
  startMs: number;
  /** The intervals.icu planned workout ridden: the upload is paired with it (#48). */
  pairedEventId?: number;
}

export interface SavedRide {
  /** Full path, for display and to pass back to export / show in folder. */
  path: string;
  fileName: string;
  /** As given in {@link RideFileInfo}. */
  pairedEventId?: number;
}

export interface RidesApi {
  /** Save FIT bytes to the rides folder; main picks a safe, unique file name. */
  save(bytes: Uint8Array, info: RideFileInfo): Promise<SavedRide>;
  /** Copy a ride saved this session to a place the rider picks. `null` if cancelled. */
  exportFile(path: string): Promise<string | null>;
  /** Open Explorer with a ride saved this session selected. */
  showInFolder(path: string): Promise<void>;
  /** Open the folder rides are saved in. */
  openFolder(): Promise<void>;
}

export interface WindowsApi {
  /** Open the Settings window, or bring it to the front if it's open. */
  openSettings(): Promise<void>;
}

export interface IntervalsAccount {
  /** An API key is stored. */
  connected: boolean;
  athleteId?: string;
  athleteName?: string;
  /** False if this computer can't store the key securely (then it can't be saved). */
  secureStorage: boolean;
}

export type SetIntervalsKeyResult =
  { ok: true; account: IntervalsAccount } | { ok: false; error: string };

/** What happened to a saved ride on its way to intervals.icu. */
export interface RideUploadStatus {
  /** The saved ride file this is about. */
  path: string;
  state: 'pending' | 'uploading' | 'uploaded' | 'failed';
  /** Link to the activity on intervals.icu, once uploaded. */
  activityUrl?: string;
  /** intervals.icu already had this exact file. */
  duplicate?: boolean;
  error?: string;
  /** The app will try again by itself. */
  willRetry?: boolean;
}

/** Planned workouts from the intervals.icu calendar, or why there are none to show. */
export type PlannedWorkoutsResult =
  | {
      ok: true;
      workouts: PlannedWorkout[];
      /** The local dates asked for, yyyy-MM-dd, inclusive. */
      oldest: string;
      newest: string;
    }
  | {
      ok: false;
      /** no-key: none set; auth: refused; offline: no connection; error: anything else. */
      reason: 'no-key' | 'auth' | 'offline' | 'error';
      /** A sentence to show the rider. */
      error: string;
    };

/** Longest API key accepted (intervals.icu keys are short; this just bounds input). */
export const MAX_INTERVALS_KEY_LENGTH = 200;

export interface IntervalsApi {
  getAccount(): Promise<IntervalsAccount>;
  /** Test the key against intervals.icu; stored (encrypted, in main) only if it works. */
  setKey(apiKey: string): Promise<SetIntervalsKeyResult>;
  removeKey(): Promise<void>;
  onAccount(listener: (account: IntervalsAccount) => void): () => void;
  /** Upload status of a ride saved this session, or `null` if it isn't being uploaded. */
  getUpload(path: string): Promise<RideUploadStatus | null>;
  onUpload(listener: (status: RideUploadStatus) => void): () => void;
  retryUpload(path: string): Promise<void>;
  /** Planned workouts for today and the next days. */
  listPlanned(): Promise<PlannedWorkoutsResult>;
}

export interface TrainerOverlayApi {
  getAppInfo(): Promise<AppInfo>;
  settings: SettingsApi;
  bluetooth: BluetoothApi;
  lifecycle: LifecycleApi;
  overlay: OverlayApi;
  workout: WorkoutApi;
  ride: RideApi;
  rides: RidesApi;
  intervals: IntervalsApi;
  windows: WindowsApi;
}
