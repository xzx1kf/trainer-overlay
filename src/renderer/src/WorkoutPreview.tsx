import { WorkoutGraph } from './graph/WorkoutGraph';
import { toWatts, totalDuration, type Target, type Workout } from '../../core';

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s === 0 ? `${m} min` : `${m}:${String(s).padStart(2, '0')}`;
}

/** The target as the rider sees it: watts at the current FTP where it has any. */
function describeTarget(target: Target, ftp: number): string {
  switch (target.kind) {
    case 'power':
      return `${toWatts(target, ftp)} W (${Math.round(target.ftpFraction * 100)} %)`;
    case 'powerRamp': {
      const from = toWatts({ kind: 'power', ftpFraction: target.from }, ftp);
      const to = toWatts({ kind: 'power', ftpFraction: target.to }, ftp);
      return `${from} → ${to} W`;
    }
    case 'heartRate':
      return 'bpm' in target
        ? `${target.bpm} bpm`
        : `${Math.round(target.lthrFraction * 100)} % LTHR`;
    case 'free':
      return 'Free ride';
  }
}

export function WorkoutPreview({ workout, ftp }: { workout: Workout; ftp: number }) {
  return (
    <section>
      <h2>
        {workout.name} <span className="muted">· {formatDuration(totalDuration(workout))}</span>
      </h2>
      <WorkoutGraph className="preview-graph" workout={workout} ftp={ftp} />
      <details className="steps-details">
        <summary>Steps ({workout.steps.length})</summary>
        <table className="steps">
          <tbody>
            {workout.steps.map((step, i) => (
              <tr key={i}>
                <td>{step.label ?? `Step ${i + 1}`}</td>
                <td className="num">{formatDuration(step.durationSec)}</td>
                <td className="num">{describeTarget(step.target, ftp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
