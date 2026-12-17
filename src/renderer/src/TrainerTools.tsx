import { useState, type FormEvent } from 'react';
import { SimulatedTrainer } from '../../core';
import { DEFAULT_SIM_CADENCE, type TrainerSession } from './useTrainerSession';

/**
 * Testing aids, folded away at the bottom of the main window: live numbers,
 * a manual ERG target, and the simulated trainer's cadence and HR.
 * Open by default with the simulated trainer, which is only for testing.
 */
export function TrainerTools({ session }: { session: TrainerSession }) {
  const { trainer, state, latest, riding } = session;
  const [target, setTarget] = useState('200');
  if (state !== 'connected') return null;

  function submitTarget(event: FormEvent) {
    event.preventDefault();
    session.run(() => trainer.setTargetPower(Number(target)));
  }

  return (
    <details className="trainer-tools" open={trainer instanceof SimulatedTrainer}>
      <summary>Trainer tools</summary>
      <dl className="metrics">
        <div>
          <dt>Power</dt>
          <dd>{latest?.powerW !== undefined ? `${latest.powerW} W` : '–'}</dd>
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

      {/* Manual ERG is for testing; during a ride the workout drives the trainer. */}
      {!riding && (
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
          <button type="button" onClick={() => session.run(() => trainer.setTargetPower(null))}>
            Release ERG
          </button>
        </form>
      )}

      {trainer instanceof SimulatedTrainer && <SimulatorControls trainer={trainer} />}
    </details>
  );
}

function SimulatorControls({ trainer }: { trainer: SimulatedTrainer }) {
  const [cadence, setCadence] = useState(String(DEFAULT_SIM_CADENCE));
  const [heartRate, setHeartRate] = useState('');
  // A simulated heart that follows the power, for trying heart-rate ERG without a strap.
  const [followPower, setFollowPower] = useState(false);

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
        disabled={followPower}
        onChange={(e) => {
          setHeartRate(e.target.value);
          trainer.setHeartRate(parse(e.target.value));
        }}
      />
      <label className="toggle">
        <input
          type="checkbox"
          checked={followPower}
          onChange={(e) => {
            setFollowPower(e.target.checked);
            trainer.setHeartRate(e.target.checked ? 'simulated' : parse(heartRate));
          }}
        />
        HR follows power
      </label>
    </div>
  );
}
