import { useMemo } from 'react';
import { graphScale, profileBlocks, type Workout } from '../../core';
import { FREE_COLOUR, HR_COLOUR, ZONE_COLOURS } from './graph/WorkoutGraph';

const NON_POWER_HEIGHT = 0.5;

/** A workout's outline, to tell workouts apart by shape. Coloured by zone when selected. */
function MiniProfile({ workout, coloured }: { workout: Workout; coloured: boolean }) {
  const blocks = useMemo(() => {
    const scale = graphScale(workout, { width: 1000, height: 100 });
    return profileBlocks(workout).map((b) => {
      const [from, to] = b.kind === 'power' ? [b.from, b.to] : [NON_POWER_HEIGHT, NON_POWER_HEIGHT];
      const [x0, x1] = [scale.x(b.startSec), scale.x(b.endSec)];
      return {
        points: `${x0},100 ${x0},${scale.y(from)} ${x1},${scale.y(to)} ${x1},100`,
        colour:
          b.kind === 'power'
            ? ZONE_COLOURS[b.zone]
            : b.kind === 'heartRate'
              ? HR_COLOUR
              : FREE_COLOUR,
      };
    });
  }, [workout]);
  return (
    <svg className="mini-profile" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
      {blocks.map((b, i) => (
        <polygon key={i} points={b.points} fill={coloured ? b.colour : 'currentColor'} />
      ))}
    </svg>
  );
}

/** One workout to choose from: its outline, when it is planned (or its file) and its name. */
export function WorkoutCard({
  day,
  name,
  workout,
  selected,
  onPick,
}: {
  day: string;
  name: string;
  /** `null` when it can't be ridden: picking it says why. */
  workout: Workout | null;
  selected: boolean;
  onPick?: () => void;
}) {
  return (
    <button
      className={selected ? 'workout-card selected' : 'workout-card'}
      aria-pressed={selected}
      title={name}
      onClick={onPick}
    >
      {workout ? (
        <MiniProfile workout={workout} coloured={selected} />
      ) : (
        <span className="mini-profile" />
      )}
      <span className="card-day">{day}</span>
      <span className="card-name">{name}</span>
    </button>
  );
}
