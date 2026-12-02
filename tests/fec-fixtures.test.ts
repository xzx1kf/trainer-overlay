import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  averagePowerBetween,
  decodeFecMessage,
  encodeBasicResistance,
  encodeTargetPower,
  type FecPage,
  type SpecificTrainerDataPage,
} from '../src/core';
import { fromHex, toHex } from '../src/core/protocols/fec/test-helpers';

interface Sample {
  t: number;
  hex: string;
  label?: string;
}

const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/ble/${name}`, import.meta.url), 'utf8')) as {
    writes?: Sample[];
    fec2?: Sample[];
    notifications?: { fec2: Sample[] };
  };

const steady = load('neo2-fw2.7.0-steady.json').notifications!.fec2;
const erg = load('neo2-fw2.7.0-fec-erg-100w.json');

function decodeAll(samples: Sample[]): { t: number; page: FecPage }[] {
  return samples.map(({ t, hex }) => {
    const result = decodeFecMessage(fromHex(hex));
    if (!result.ok) throw new Error(`t=${t} ${hex}: ${result.error.message}`);
    expect(result.type).toBe('broadcast');
    return { t, page: result.page };
  });
}

const trainerData = (pages: { t: number; page: FecPage }[]) =>
  pages.filter(
    (p): p is { t: number; page: SpecificTrainerDataPage } => p.page.kind === 'specificTrainerData',
  );

describe('steady ride capture (~146 W, 90 rpm)', () => {
  const pages = decodeAll(steady);

  it('decodes every notification', () => {
    expect(pages).toHaveLength(steady.length);
  });

  it('first page 25 is 146 W at 90 rpm', () => {
    expect(trainerData(pages)[0]!.page).toMatchObject({
      instantaneousPowerW: 146,
      cadenceRpm: 90,
      feState: 'in-use',
    });
  });

  it('stays around 146 W and 90 rpm throughout', () => {
    for (const { page } of trainerData(pages)) {
      expect(page.instantaneousPowerW).toBeGreaterThan(120);
      expect(page.instantaneousPowerW).toBeLessThan(200);
      expect(page.cadenceRpm).toBeGreaterThanOrEqual(87);
      expect(page.cadenceRpm).toBeLessThanOrEqual(93);
    }
  });

  it('accumulated power agrees with instantaneous power', () => {
    const data = trainerData(pages).map((p) => p.page);
    for (let i = 1; i < data.length; i++) {
      const avg = averagePowerBetween(data[i - 1]!, data[i]!);
      // Repeated notifications carry no new event.
      if (avg === null) continue;
      if (data[i]!.eventCount - data[i - 1]!.eventCount === 1) {
        expect(avg).toBe(data[i]!.instantaneousPowerW);
      }
    }
  });

  it('keeps unknown pages (manufacturer info) instead of dropping them', () => {
    expect(pages.some(({ page }) => page.kind === 'unknown' && page.page === 80)).toBe(true);
  });
});

describe('ERG capture (100 W target, then released)', () => {
  const pages = decodeAll(erg.fec2!);

  it('decodes every notification', () => {
    expect(pages).toHaveLength(erg.fec2!.length);
  });

  it('our encoders produce exactly the bytes written in the spike', () => {
    for (const write of erg.writes!) {
      const expected = write.label!.startsWith('page 49')
        ? encodeTargetPower(100)
        : encodeBasicResistance(0);
      expect(toHex(expected)).toBe(write.hex);
    }
  });

  it('page 71 confirms the 100 W target with status pass', () => {
    const firstWrite = erg.writes![0]!.t;
    const confirmations = pages.filter(
      ({ t, page }) =>
        t > firstWrite && page.kind === 'commandStatus' && page.lastCommandPage === 49,
    );
    expect(confirmations.length).toBeGreaterThan(0);
    for (const { page } of confirmations) {
      expect(page).toMatchObject({ status: 'pass', targetPowerW: 100 });
    }
  });

  it('page 71 confirms the release (page 48, 0 %) at the end', () => {
    const last = pages.filter(({ page }) => page.kind === 'commandStatus').at(-1)!.page;
    expect(last).toMatchObject({ lastCommandPage: 48, status: 'pass', resistancePercent: 0 });
  });

  it('power holds near 100 W once settled (t = 18-34 s)', () => {
    const settled = trainerData(pages).filter(({ t }) => t >= 18 && t <= 34);
    expect(settled.length).toBeGreaterThan(10);
    for (const { page } of settled) {
      expect(page.instantaneousPowerW).toBeGreaterThanOrEqual(85);
      expect(page.instantaneousPowerW).toBeLessThanOrEqual(115);
    }
  });
});
