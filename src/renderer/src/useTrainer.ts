import { useEffect, useState } from 'react';
import type { ConnectionState, Trainer, TrainerData } from '../../core';

export interface TrainerStatus {
  state: ConnectionState;
  /** Most recent sample, cleared on disconnect. */
  latest: TrainerData | null;
}

interface Tracked extends TrainerStatus {
  trainer: Trainer | null;
}

/**
 * Follow a trainer's connection state and live data. Disconnects the trainer
 * when it is replaced or the component unmounts.
 */
export function useTrainer(trainer: Trainer | null): TrainerStatus {
  const [tracked, setTracked] = useState<Tracked>({
    trainer,
    state: trainer?.state ?? 'disconnected',
    latest: null,
  });

  useEffect(() => {
    if (!trainer) return;
    // Ignore events from a previous trainer that arrive after a switch.
    const update = (change: Partial<TrainerStatus>) =>
      setTracked((t) => (t.trainer === trainer ? { ...t, ...change } : t));

    const offState = trainer.onStateChange((state) =>
      update(state === 'connected' ? { state } : { state, latest: null }),
    );
    const offData = trainer.onData((latest) => update({ latest }));
    return () => {
      offState();
      offData();
      void trainer.disconnect();
    };
  }, [trainer]);

  // A new trainer starts from its own state, not the old one's.
  if (tracked.trainer !== trainer) {
    const fresh = { trainer, state: trainer?.state ?? 'disconnected', latest: null } as const;
    setTracked(fresh);
    return fresh;
  }
  return tracked;
}
