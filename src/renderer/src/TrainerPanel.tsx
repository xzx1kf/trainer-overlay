import { useMemo, useState, type FormEvent } from 'react';
import { SimulatedTrainer } from '../../core';
import { useTrainer } from './useTrainer';

const DEFAULT_SIM_CADENCE = 90;

export function TrainerPanel({ useSimulatedTrainer }: { useSimulatedTrainer: boolean }) {
  // A fresh simulator each time the toggle is switched on.
  const trainer = useMemo(
    () => (useSimulatedTrainer ? new SimulatedTrainer({ cadenceRpm: DEFAULT_SIM_CADENCE }) : null),
    [useSimulatedTrainer],
  );
  const { state, latest } = useTrainer(trainer);
  const [target, setTarget] = useState('200');
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function submitTarget(event: FormEvent) {
    event.preventDefault();
    void run(() => trainer!.setTargetPower(Number(target)));
  }

  return (
    <section className="trainer">
      <h2>Trainer</h2>
      <label className="toggle">
        <input
          type="checkbox"
          checked={useSimulatedTrainer}
          onChange={(e) =>
            void window.api.settings.update({ useSimulatedTrainer: e.target.checked })
          }
        />
        Use simulated trainer <span className="muted">(dev)</span>
      </label>

      {!trainer ? (
        <p className="muted">Connecting to the Neo 2 comes with #9. Use the simulator for now.</p>
      ) : (
        <>
          <p>
            {trainer.name}: <strong>{state}</strong>{' '}
            {state === 'disconnected' ? (
              <button onClick={() => void run(() => trainer.connect())}>Connect</button>
            ) : (
              <button onClick={() => void run(() => trainer.disconnect())}>Disconnect</button>
            )}
          </p>

          {state === 'connected' && (
            <>
              <dl className="metrics">
                <div>
                  <dt>Power</dt>
                  <dd>{latest ? `${latest.powerW} W` : '–'}</dd>
                </div>
                <div>
                  <dt>Cadence</dt>
                  <dd>{latest?.cadenceRpm !== undefined ? `${latest.cadenceRpm} rpm` : '–'}</dd>
                </div>
                <div>
                  <dt>Heart rate</dt>
                  <dd>{latest?.heartRateBpm !== undefined ? `${latest.heartRateBpm} bpm` : '–'}</dd>
                </div>
              </dl>

              <form className="row" onSubmit={submitTarget}>
                <label htmlFor="target">ERG target</label>
                <input
                  id="target"
                  type="number"
                  required
                  min={0}
                  step={1}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                />
                <span className="unit">W</span>
                <button type="submit">Set</button>
                <button type="button" onClick={() => void run(() => trainer.setTargetPower(null))}>
                  Release ERG
                </button>
              </form>

              {trainer instanceof SimulatedTrainer && <SimulatorControls trainer={trainer} />}
            </>
          )}
          {error && <p className="error">{error}</p>}
        </>
      )}
    </section>
  );
}

function SimulatorControls({ trainer }: { trainer: SimulatedTrainer }) {
  const [cadence, setCadence] = useState(String(DEFAULT_SIM_CADENCE));
  const [heartRate, setHeartRate] = useState('');

  // Empty input = sensor absent.
  const parse = (value: string) => (value.trim() === '' ? null : Math.max(0, Number(value)));

  return (
    <div className="row">
      <span className="muted">Simulate:</span>
      <label htmlFor="sim-cadence">cadence</label>
      <input
        id="sim-cadence"
        type="number"
        min={0}
        value={cadence}
        onChange={(e) => {
          setCadence(e.target.value);
          trainer.setCadence(parse(e.target.value));
        }}
      />
      <label htmlFor="sim-hr">HR</label>
      <input
        id="sim-hr"
        type="number"
        min={0}
        placeholder="none"
        value={heartRate}
        onChange={(e) => {
          setHeartRate(e.target.value);
          trainer.setHeartRate(parse(e.target.value));
        }}
      />
    </div>
  );
}
