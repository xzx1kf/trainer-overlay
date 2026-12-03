import { useEffect, useState } from 'react';
import { RollingAverage, type PowerAverageSec } from '../../../core';
import type { OverlayFrame } from '../../../preload/api';
import { MetricsPanel } from './MetricsPanel';

interface Power {
  instant: number | undefined;
  /** 3 s rolling average. */
  average: number | undefined;
}

/** The metrics overlay: power (instant or 3 s average) and the other numbers. */
export function MetricsOverlay({ frame }: { frame: OverlayFrame }) {
  const [averager] = useState(() => new RollingAverage(3000));
  const [power, setPower] = useState<Power>({ instant: undefined, average: undefined });
  const [averageSec, setAverageSec] = useState<PowerAverageSec>(3);

  useEffect(() => {
    void window.api.settings.get().then((s) => setAverageSec(s.powerAverageSec));
    return window.api.settings.onChanged((s) => setAverageSec(s.powerAverageSec));
  }, []);

  // Average from every frame, keyed by the trainer sample's own timestamp.
  useEffect(
    () =>
      window.api.overlay.onFrame((next) => {
        const { powerW, powerTimestamp } = next.data ?? {};
        if (powerW !== undefined && powerTimestamp !== undefined) {
          averager.add(powerTimestamp, powerW);
          setPower({ instant: powerW, average: averager.value() });
        } else {
          averager.clear();
          setPower({ instant: undefined, average: undefined });
        }
      }),
    [averager],
  );

  return (
    <div className="body">
      <MetricsPanel
        frame={frame}
        powerW={averageSec > 0 ? power.average : power.instant}
        powerLabel={averageSec > 0 ? `W · ${averageSec} s` : 'W'}
      />
    </div>
  );
}
