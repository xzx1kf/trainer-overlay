import { useState, type ReactNode } from 'react';
import { FecTrainer, type ConnectionState } from '../../core';
import { DevicePicker } from './ble/DevicePicker';
import type { HeartRateStatus } from './useHeartRate';
import type { TrainerSession } from './useTrainerSession';

/** Riding without hardware (a Settings option, for development). */
export function isSimulated(session: TrainerSession): boolean {
  return !(session.trainer instanceof FecTrainer);
}

type Tone = 'on' | 'busy' | 'off';

function tone(state: ConnectionState): Tone {
  return state === 'connected' ? 'on' : state === 'connecting' ? 'busy' : 'off';
}

/**
 * One device: a dot for its state, its name and what clicking does.
 * Connected: click to disconnect. Disconnected: click to connect.
 */
function DeviceButton({
  name,
  state,
  detail,
  disabled,
  onConnect,
  onDisconnect,
}: {
  name: string;
  state: ConnectionState;
  /** Shown after the name while connected, e.g. "132 bpm". */
  detail?: string;
  disabled?: boolean;
  onConnect(): void;
  onDisconnect(): void;
}) {
  const t = tone(state);
  const action =
    state === 'connected' ? detail : state === 'connecting' ? 'Connecting…' : 'Connect';
  return (
    <button
      className={`device-button ${t}`}
      disabled={disabled || state === 'connecting'}
      onClick={state === 'connected' ? onDisconnect : onConnect}
      title={state === 'connected' ? `Disconnect ${name}` : `Connect ${name}`}
    >
      <span className="dot" aria-hidden="true" />
      {name}
      {action && <span className="device-detail">{action}</span>}
    </button>
  );
}

/**
 * The main window's status bar: the trainer and the heart-rate strap, then
 * `children` (Settings). Below it, the device picker and any error.
 */
export function StatusBar({
  session,
  heartRate,
  hrPicking,
  onHrPicking,
  children,
}: {
  session: TrainerSession;
  heartRate: HeartRateStatus;
  /** The HR strap's device picker is open (one picker at a time). */
  hrPicking: boolean;
  onHrPicking: (picking: boolean) => void;
  children?: ReactNode;
}) {
  const { monitor, state: hrState, latest: hrLatest } = heartRate;
  const [hrError, setHrError] = useState<string | null>(null);

  function hrRun(action: () => Promise<void>) {
    setHrError(null);
    return action().catch((e: unknown) => {
      // A cancelled picker is NotFoundError: not an error to show.
      if (e instanceof DOMException && e.name === 'NotFoundError') return;
      setHrError(e instanceof Error ? e.message : String(e));
    });
  }

  const picking = session.picking || hrPicking;
  const trainerName = isSimulated(session) ? 'Simulated trainer' : 'Trainer';
  const power = session.latest?.powerW;
  const bpm = hrLatest?.bpm === null ? 'no contact' : hrLatest ? `${hrLatest.bpm} bpm` : undefined;

  return (
    <>
      <header className="status-bar">
        <DeviceButton
          name={trainerName}
          state={session.state}
          detail={power !== undefined ? `${power} W` : 'connected'}
          // One picker at a time; and no disconnecting mid-ride by a stray click.
          disabled={(picking && !session.picking) || session.riding}
          onConnect={session.connect}
          onDisconnect={session.disconnect}
        />
        <DeviceButton
          name="HR strap"
          state={hrState}
          detail={bpm ?? 'connected'}
          disabled={picking && !hrPicking}
          onConnect={() => {
            onHrPicking(true);
            void hrRun(() => monitor.connect()).finally(() => onHrPicking(false));
          }}
          onDisconnect={() => void hrRun(() => monitor.disconnect())}
        />
        {children}
      </header>
      {picking && <DevicePicker />}
      {session.error && <p className="error">Trainer: {session.error}</p>}
      {hrError && <p className="error">HR strap: {hrError}</p>}
    </>
  );
}
