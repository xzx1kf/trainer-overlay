import { useEffect, useState } from 'react';
import {
  DEFAULT_OVERLAY_LAYOUT,
  RollingAverage,
  type OverlayLayout,
  type PowerAverageSec,
  type Settings,
} from '../../../core';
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
  const [layout, setLayout] = useState<OverlayLayout>(DEFAULT_OVERLAY_LAYOUT);

  useEffect(() => {
    const apply = (s: Settings) => {
      setAverageSec(s.powerAverageSec);
      setLayout(s.overlays.metrics.layout);
    };
    void window.api.settings.get().then(apply);
    return window.api.settings.onChanged(apply);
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
        layout={layout}
        powerW={averageSec > 0 ? power.average : power.instant}
        powerLabel={averageSec > 0 ? `W · ${averageSec} s` : 'W'}
      />
    </div>
  );
}
