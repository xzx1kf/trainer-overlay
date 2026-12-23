import type { CSSProperties } from 'react';
import { graphScale, profileLabels, type TimelineTrace, type Workout } from '../../core';
import { WorkoutGraph } from './graph/WorkoutGraph';

const RIDE_LINES = { powerLine: 2, hrLine: 2, cursor: 3 };

const percent = (fraction: number) => `${fraction * 100}%`;

/**
 * The main window's profile: the workout across the full width, with each
 * step's target and length written on it. Labels that don't fit their block
 * shorten or disappear (container queries in styles.css). During a ride, only
 * the steps still to come are labelled.
 */
export function ProfileGraph({
  workout,
  ftp,
  ride,
}: {
  workout: Workout;
  ftp: number;
  ride?: { positionSec: number; intensity: number; trace: TimelineTrace };
}) {
  const adjust = ride && { intensity: ride.intensity, fromSec: Math.floor(ride.positionSec) };
  const scale = graphScale(workout, { width: 1, height: 1 }, adjust);
  const labels = profileLabels(workout, ftp, adjust).filter(
    (l) => !ride || l.startSec > ride.positionSec,
  );
  return (
    <div className="profile" role="img" aria-label={`Profile of ${workout.name}`}>
      <WorkoutGraph
        className="profile-canvas"
        workout={workout}
        ftp={ftp}
        solid
        {...(ride && { positionSec: ride.positionSec, trace: ride.trace, lines: RIDE_LINES })}
        {...(adjust && { adjust })}
      />
      {labels.map((l) => {
        const style: CSSProperties = {
          left: percent(scale.x(l.startSec)),
          width: percent(scale.x(l.endSec) - scale.x(l.startSec)),
          height: percent(1 - scale.y(l.height ?? 0.5)),
        };
        return (
          <div
            key={l.startSec}
            className={`profile-label ${l.kind}`}
            style={style}
            title={`${l.name}, ${l.duration}, ${l.target}`}
          >
            <span className="target">{l.target}</span>
            <span className="target short">{l.shortTarget}</span>
            <span className="duration">{l.duration}</span>
          </div>
        );
      })}

      <span className="ftp-tag" style={{ bottom: percent(1 - scale.y(1)) }}>
        FTP {ftp} W
      </span>
    </div>
  );
}
