import { useEffect, useState } from 'react';
import type { PlayerState } from '../../../core';
import { formatIntensity } from '../rideFormat';

/** How long "End ride?" waits for the second click. */
const CONFIRM_MS = 4000;

const ICON = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.5,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

/**
 * Ride controls along the bottom of the metrics overlay (#65), shown while
 * the pointer is over the overlay. While the pointer is on them the window
 * takes clicks, even in click-through mode; off them, click-through comes
 * back. They send the same ride commands as the tray and the shortcuts, run
 * by the main window, which owns the ride. − and + change the workout's
 * intensity by 1 % (#70), with the current intensity between them.
 */
export function RideControlBar({
  rideState,
  intensity,
}: {
  rideState: PlayerState;
  intensity: number;
}) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  // Hidden while the pointer is still on it (ride ended, pointer left the
  // overlay): put click-through back.
  useEffect(() => () => window.api.overlay.setInteractive(false), []);

  const paused = rideState === 'paused';

  return (
    <div
      className="ride-bar"
      onMouseEnter={() => window.api.overlay.setInteractive(true)}
      onMouseLeave={() => {
        window.api.overlay.setInteractive(false);
        setConfirming(false);
      }}
    >
      <button
        aria-label="Intensity down 1 %"
        title="Intensity −1 %"
        onClick={() => window.api.ride.sendCommand('intensityDown')}
      >
        <svg {...ICON}>
          <path d="M6 12h12" />
        </svg>
      </button>
      <span
        className={intensity === 1 ? 'intensity' : 'intensity off-plan'}
        title="Workout intensity"
      >
        {formatIntensity(intensity, true)}
      </span>
      <button
        aria-label="Intensity up 1 %"
        title="Intensity +1 %"
        onClick={() => window.api.ride.sendCommand('intensityUp')}
      >
        <svg {...ICON}>
          <path d="M6 12h12M12 6v12" />
        </svg>
      </button>
      <button
        aria-label={paused ? 'Resume' : 'Pause'}
        title={paused ? 'Resume' : 'Pause'}
        onClick={() => window.api.ride.sendCommand('togglePause')}
      >
        {paused ? (
          <svg {...ICON}>
            <path d="M7 5v14l12-7z" />
          </svg>
        ) : (
          <svg {...ICON}>
            <path d="M8 5v14M16 5v14" />
          </svg>
        )}
      </button>
      <button
        aria-label="Back one step"
        title="Back one step"
        onClick={() => window.api.ride.sendCommand('skipBack')}
      >
        <svg {...ICON}>
          <path d="M19 5 9 12l10 7zM5 5v14" />
        </svg>
      </button>
      <button
        aria-label="Skip step"
        title="Skip step"
        onClick={() => window.api.ride.sendCommand('skipForward')}
      >
        <svg {...ICON}>
          <path d="m5 5 10 7-10 7zM19 5v14" />
        </svg>
      </button>
      <button
        className={confirming ? 'end confirming' : 'end'}
        aria-label={confirming ? 'Click again to end the ride' : 'End ride'}
        title={confirming ? 'Click again to end the ride' : 'End ride'}
        onClick={() => {
          if (confirming) {
            setConfirming(false);
            window.api.ride.requestEnd();
          } else {
            setConfirming(true);
          }
        }}
      >
        {confirming ? (
          'End?'
        ) : (
          <svg {...ICON}>
            <rect x="6" y="6" width="12" height="12" rx="1.5" />
          </svg>
        )}
      </button>
    </div>
  );
}
