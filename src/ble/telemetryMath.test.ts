import { describe, expect, it } from 'vitest';
import {
  aggregateSamplesForChart,
  estimateChargeCompletion,
  snapAxisMaxSec,
} from './telemetryMath';
import type { TelemetrySample } from './types';

function makeSample(overrides: Partial<TelemetrySample>): TelemetrySample {
  return {
    timestamp: 1_700_000_000_000 + (overrides.elapsedSec ?? 0) * 1000,
    elapsedSec: 0,
    packVoltage: 23.0,
    chargingCurrent: 3.0,
    outputPower: 69.0,
    inputVoltage: 20.0,
    inputCurrent: 3.8,
    inputPower: 76.0,
    efficiencyPct: 90.8,
    capacityPct: 40,
    capacityDoneMah: 200,
    energyDoneWh: 4.5,
    workPeriodMs: (overrides.elapsedSec ?? 0) * 1000,
    workState: 1,
    workStateLabel: 'Charging',
    workCategory: 'charging',
    batteryType: 'LiPo',
    cellCount: 6,
    fullChargedVolt: 4.2,
    targetCurrentA: 3.0,
    cells: [3.83, 3.83, 3.83, 3.83, 3.83, 3.83],
    cellDeltaMv: 4,
    minCellV: 3.83,
    maxCellV: 3.834,
    cellIrMohm: [8, 8, 8, 8, 8, 8],
    totalIrMohm: 48,
    errorCode: 0,
    ...overrides,
  };
}

describe('telemetryMath', () => {
  it('aggregates long logs into stationary anti-aliased time buckets', () => {
    // 1800 samples (30 min @ 1 Hz) with alternating +/- 0.02V ADC jitter
    const samples: TelemetrySample[] = [];
    for (let t = 0; t < 1800; t++) {
      const jitter = t % 2 === 0 ? 0.02 : -0.02;
      samples.push(makeSample({ elapsedSec: t, packVoltage: 23.0 + jitter }));
    }

    const agg1 = aggregateSamplesForChart(samples, 200);
    expect(agg1.length).toBeLessThanOrEqual(200);

    // Averaging removes the +/- 0.02V ripple cleanly
    expect(agg1[5].packVoltage).toBeCloseTo(23.0, 3);

    // Appending 1 new sample must NOT shift earlier bucket timestamps (zero shimmer)
    const samplesPlusOne = [
      ...samples,
      makeSample({ elapsedSec: 1800, packVoltage: 23.02 }),
    ];
    const agg2 = aggregateSamplesForChart(samplesPlusOne, 200);
    expect(agg2[0].elapsedSec).toBe(agg1[0].elapsedSec);
    expect(agg2[10].elapsedSec).toBe(agg1[10].elapsedSec);
    expect(agg2[50].packVoltage).toBe(agg1[50].packVoltage);
  });

  it('estimates CC->CV completion time when pack capacity and SoC are known', () => {
    // 1500mAh LiPo at 50% SoC charging at 1.5A (1C):
    // C-rate = 1.0C -> cvFraction = 0.04 (cvThreshold = 96%), cvAvgRatio = 0.47
    // CC portion: 50% -> 96% = 690 mAh @ 1500 mA = 1656s
    // CV portion: 96% -> 100% = 60 mAh @ 705 mA = 306s
    // Total remaining ≈ 1962s (~32.7 min — realistic for a half-full LiPo at 1C)
    const samples = [
      makeSample({ elapsedSec: 0, capacityPct: 50, chargingCurrent: 1.5 }),
      makeSample({ elapsedSec: 10, capacityPct: 50, chargingCurrent: 1.5 }),
    ];

    const eta = estimateChargeCompletion(samples, 1500);
    expect(eta).not.toBeNull();
    expect(eta!.source).toBe('configured');
    expect(eta!.phase).toBe('cc');
    expect(eta!.remainingSec).toBeGreaterThan(1750);
    expect(eta!.remainingSec).toBeLessThan(2200);
    expect(eta!.suggestedAxisMaxSec).toBe(2700); // snaps cleanly to 45m
  });

  it('keeps CV completion estimate steady without blowing up through a full 37.5-min demo charge', () => {
    // Reproduce the exact 6S 1500mAh 3A CC->CV demo charge curve (CC 0..1350s, CV 1350..2250s)
    const samples: TelemetrySample[] = [];
    let mah = 0;
    const step = 10;

    for (let t = step; t <= 2200; t += step) {
      let currentA: number;
      if (t < 1350) {
        currentA = 3.0;
      } else {
        const cvFrac = (t - 1350) / 900;
        currentA = Math.max(0.12, 3.0 * Math.exp(-3.1 * cvFrac));
      }
      mah += currentA * 1000 * (step / 3600);
      const capPct = Math.min(99, Math.max(12, Math.round(18 + (mah / 1450) * 82)));
      samples.push(
        makeSample({
          elapsedSec: t,
          chargingCurrent: currentA,
          capacityPct: capPct,
          capacityDoneMah: Math.round(mah),
        })
      );

      // Check CV phase estimates never blow up past 45 min (2700s) and count down cleanly
      if (t >= 1450) {
        const eta = estimateChargeCompletion(samples, 1500);
        expect(eta).not.toBeNull();
        expect(eta!.phase).toBe('cv');
        expect(eta!.estimatedTotalSec).toBeGreaterThan(2000);
        expect(eta!.estimatedTotalSec).toBeLessThan(2550);
        expect(eta!.suggestedAxisMaxSec).toBe(2700); // locked cleanly at 45m!
      }
    }

    // Near the end (t = 2200s, ~50s before 2250s done), remaining should be small (< 2 min)
    const finalEta = estimateChargeCompletion(samples, 1500);
    expect(finalEta).not.toBeNull();
    expect(finalEta!.remainingSec).toBeLessThan(120);
  });

  it('auto-infers pack capacity from observed SoC and mAh progress', () => {
    // 10% SoC gain with 200 mAh delivered -> inferred ~2000 mAh pack
    const samples = [
      makeSample({ elapsedSec: 0, capacityPct: 40, capacityDoneMah: 0, chargingCurrent: 2.0 }),
      makeSample({ elapsedSec: 360, capacityPct: 50, capacityDoneMah: 200, chargingCurrent: 2.0 }),
    ];

    const eta = estimateChargeCompletion(samples, null);
    expect(eta).not.toBeNull();
    expect(eta!.source).toBe('inferred');
    expect(eta!.effectiveCapacityMah).toBe(2000);
    expect(eta!.remainingSec).toBeGreaterThan(1500);
  });

  it('computes discharge ETA cleanly with negative signed current', () => {
    const samples = [
      makeSample({
        elapsedSec: 60,
        workCategory: 'discharging',
        workState: 3,
        chargingCurrent: -1.5,
        capacityPct: 50,
      }),
    ];

    const eta = estimateChargeCompletion(samples, 1500);
    expect(eta).not.toBeNull();
    expect(eta!.phase).toBe('discharging');
    // 750 mAh / 1500 mA = 0.5h = 1800s
    expect(eta!.remainingSec).toBe(1800);
  });

  it('ignores 608PD soft-start ramps, 0A OCV pauses, and stepped 0.1A CV plateaus without multi-hour spikes', () => {
    const samples: TelemetrySample[] = [
      // Soft-start ramp (0A -> 0.6A -> 0.02A -> 1.13A)
      makeSample({ elapsedSec: 0, chargingCurrent: 0, capacityPct: 27, capacityDoneMah: 0 }),
      makeSample({ elapsedSec: 1, chargingCurrent: 0.603, capacityPct: 28, capacityDoneMah: 0 }),
      makeSample({ elapsedSec: 2, chargingCurrent: 0.02, capacityPct: 30, capacityDoneMah: 0 }),
      makeSample({ elapsedSec: 3, chargingCurrent: 1.13, capacityPct: 35, capacityDoneMah: 0 }),
    ];
    // During soft-start (< 5s), should suppress premature ramp ETA
    expect(estimateChargeCompletion(samples, 1100)).toBeNull();

    // Add steady CC at 1.13A with a 1-second 0A OCV measurement pause at t=600s
    for (let t = 10; t <= 2010; t += 10) {
      const isPause = t === 600 || t === 1500;
      const pct = Math.min(99, Math.round(44 + ((t - 10) / 2000) * 55));
      samples.push(
        makeSample({
          elapsedSec: t,
          chargingCurrent: isPause ? 0 : 1.13,
          capacityPct: pct,
          capacityDoneMah: Math.round((t / 3600) * 1130),
        })
      );
    }

    // Even right on a 0A OCV pause, ETA should still stay valid via smoothed current
    const onPause = estimateChargeCompletion(
      samples.filter((s) => s.elapsedSec <= 600),
      1100
    );
    expect(onPause).not.toBeNull();
    expect(onPause!.phase).toBe('cc');

    // Add discrete 0.1A stepped CV plateaus (like real ISDT 608PD: 1.00A for 50s -> 0.90A -> 0.70A -> 0.48A -> 0.35A)
    const cvSteps: [number, number][] = [
      [2020, 1.0],
      [2030, 1.0],
      [2040, 1.01],
      [2050, 1.0],
      [2060, 0.99],
      [2070, 0.9],
      [2080, 0.9],
      [2090, 0.79],
      [2110, 0.7],
      [2130, 0.56],
      [2150, 0.48],
      [2180, 0.38],
      [2200, 0.35],
    ];
    for (const [t, curr] of cvSteps) {
      samples.push(
        makeSample({
          elapsedSec: t,
          chargingCurrent: curr,
          capacityPct: 99,
          capacityDoneMah: 630 + Math.round((t - 2020) * 0.2),
        })
      );
      const eta = estimateChargeCompletion(samples, 1100);
      expect(eta).not.toBeNull();
      // Must NEVER spike to 1h+ (let alone 3h) on flat 0.1A CV steps!
      expect(eta!.estimatedTotalSec).toBeLessThan(2800);
    }
  });

  it('snaps axis max to clean human milestones', () => {
    expect(snapAxisMaxSec(120)).toBe(300);   // 5m
    expect(snapAxisMaxSec(1100)).toBe(1200); // 20m
    expect(snapAxisMaxSec(2400)).toBe(2700); // 45m
    expect(snapAxisMaxSec(3500)).toBe(4500); // 3500 * 1.05 = 3675 -> 1h15m
  });
});
