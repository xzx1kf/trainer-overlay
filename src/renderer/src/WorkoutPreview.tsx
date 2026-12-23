import { useState } from 'react';
import { formatLength, profileLabels, summarizeWorkout, type Workout } from '../../core';
import { ProfileGraph } from './ProfileGraph';

/** The open workout: name, totals and its profile, or the steps as a list. */
export function WorkoutPreview({
  workout,
  ftp,
  warnings,
}: {
  workout: Workout;
  ftp: number;
  /** What the file had that can't be ridden as written. */
  warnings: string[];
}) {
  const [listing, setListing] = useState(false);
  const s = summarizeWorkout(workout);
  const unestimated = s.heartRateSec + s.freeSec;
  return (
    <>
      <div className="workout-head">
        <h1>{workout.name}</h1>
        <p className="totals">
          <span>{formatLength(s.totalSec)}</span>
          {s.intensityFactor !== undefined && s.tss !== undefined && (
            <>
              <span>IF {s.intensityFactor.toFixed(2)}</span>
              <span>TSS {Math.round(s.tss)}</span>
            </>
          )}
        </p>
      </div>
      <div className="workout-notes">
        <div>
          {workout.description && (
            <p className={listing ? 'description' : 'description clamped'}>{workout.description}</p>
          )}
          {s.tss !== undefined && unestimated > 0 && (
            <p>
              IF and TSS leave out {formatLength(unestimated)} of heart-rate and free-ride steps.
            </p>
          )}
          {warnings.length > 0 && (
            <ul className="warnings">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          )}
        </div>
        <button className="link" aria-expanded={listing} onClick={() => setListing(!listing)}>
          {listing ? 'Show the profile' : `List all ${s.stepCount} steps`}
        </button>
      </div>
      {listing ? (
        <ol className="step-list">
          {profileLabels(workout, ftp).map((l) => (
            <li key={l.startSec}>
              <span>{l.name}</span>
              <span className="muted">{l.duration}</span>
              <span className="target">{l.target}</span>
            </li>
          ))}
        </ol>
      ) : (
        <ProfileGraph workout={workout} ftp={ftp} />
      )}
    </>
  );
}
