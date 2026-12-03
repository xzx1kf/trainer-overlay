/**
 * Time-windowed average, e.g. 3 s power. Samples are keyed by their own
 * timestamp, so a sample delivered twice counts once, and the average
 * covers the last `windowMs` of data, not the last N samples (the Neo 2
 * sends ~4 Hz, the simulator 2 Hz).
 */
export class RollingAverage {
  private samples: { t: number; value: number }[] = [];

  constructor(private readonly windowMs: number) {
    if (!(Number.isFinite(windowMs) && windowMs > 0)) {
      throw new RangeError(`windowMs must be > 0, got ${windowMs}`);
    }
  }

  /** Add a sample taken at `timestampMs`. Repeats and out-of-order samples are ignored. */
  add(timestampMs: number, value: number): void {
    if (!Number.isFinite(timestampMs) || !Number.isFinite(value)) return;
    const last = this.samples.at(-1);
    if (last && timestampMs <= last.t) return;
    this.samples.push({ t: timestampMs, value });
    // Keep only what the window can still need.
    const cutoff = timestampMs - this.windowMs;
    const firstKept = this.samples.findIndex((s) => s.t > cutoff);
    if (firstKept > 0) this.samples = this.samples.slice(firstKept);
  }

  /**
   * Mean of the samples in the window ending at the newest sample, or
   * `undefined` when there are none.
   */
  value(): number | undefined {
    if (this.samples.length === 0) return undefined;
    return this.samples.reduce((sum, s) => sum + s.value, 0) / this.samples.length;
  }

  clear(): void {
    this.samples = [];
  }
}
