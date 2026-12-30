import type { TelemetrySample } from './types';

export interface ChargeEtaEstimate {
  remainingSec: number;
  estimatedTotalSec: number;
  suggestedAxisMaxSec: number;
  etaTimestamp: number;
  effectiveCapacityMah: number;
  source: 'configured' | 'inferred';
  phase: 'cc' | 'cv' | 'discharging';
}

// Clean human-friendly bucket widths (seconds) so bucket boundaries stay fixed
// as new samples stream in (eliminating temporal aliasing / shimmer).
const BUCKET_STEPS_SEC = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900];

// Clean X-axis upper bounds (seconds) so the projected ETA scale stays steady
// instead of twitching on every sample.
const AXIS_MILESTONES_SEC = [
  300,   // 5m
  600,   // 10m
  900,   // 15m
  1200,  // 20m
  1800,  // 30m
  2700,  // 45m
  3600,  // 1h
  4500,  // 1h15m
  5400,  // 1h30m
  7200,  // 2h
  9000,  // 2h30m
  10800, // 3h
  14400, // 4h
  18000, // 5h
  21600, // 6h
];

/**
 * Snap a duration (in seconds) up to a clean axis milestone with a small margin
 * so the X-axis stays visually stable while charging progresses.
 */
export function snapAxisMaxSec(targetSec: number): number {
  const padded = Math.max(60, targetSec * 1.05);
  for (const m of AXIS_MILESTONES_SEC) {
    if (padded <= m) return m;
  }
  return Math.ceil(padded / 3600) * 3600;
}

/**
 * Anti-aliasing time-bucket aggregator for long charge logs.
 *
 * Unlike index-stride decimation (`items[Math.round(i * step)]`), which picks
 * different samples on every update and aliases high-frequency ADC ripple, this
 * groups samples into fixed aligned time buckets (`floor(elapsedSec / bucketSec)`)
 * and averages all numeric telemetry inside each bucket. Bucket boundaries stay
 * stationary as samples arrive, eliminating curve shimmer and jagged aliasing.
 */
export function aggregateSamplesForChart(
  samples: TelemetrySample[],
  maxPoints: number,
  forcedSpanSec?: number
): TelemetrySample[] {
  if (samples.length <= maxPoints || samples.length < 3) {
    return samples;
  }

  const firstElapsed = samples[0].elapsedSec;
  const lastElapsed = samples[samples.length - 1].elapsedSec;
  const spanSec = Math.max(1, forcedSpanSec ?? lastElapsed - firstElapsed);

  // Pick the smallest clean bucket width that keeps rendered points <= maxPoints
  let bucketSec = BUCKET_STEPS_SEC[BUCKET_STEPS_SEC.length - 1];
  for (const step of BUCKET_STEPS_SEC) {
    if (spanSec / step <= maxPoints) {
      bucketSec = step;
      break;
    }
  }

  if (spanSec / bucketSec > maxPoints) {
    bucketSec = Math.ceil(spanSec / maxPoints);
  }

  const buckets = new Map<number, TelemetrySample[]>();
  for (const s of samples) {
    const key = Math.floor(s.elapsedSec / bucketSec);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(s);
  }

  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  const aggregated: TelemetrySample[] = [];

  for (const key of sortedKeys) {
    const group = buckets.get(key)!;
    if (group.length === 1) {
      aggregated.push(group[0]);
      continue;
    }

    const n = group.length;
    const last = group[n - 1];
    const maxCells = Math.max(...group.map((g) => g.cells.length));

    let elapsedSum = 0;
    let packVSum = 0;
    let currSum = 0;
    let outPSum = 0;
    let inVSum = 0;
    let inASum = 0;
    let inPSum = 0;
    let effSum = 0;
    let effCount = 0;
    let capPctSum = 0;
    let capMahSum = 0;
    let energySum = 0;
    let deltaSum = 0;
    let totalIrSum = 0;
    let totalIrCount = 0;

    const cellSums = new Float64Array(maxCells);
    const cellCounts = new Uint32Array(maxCells);
    const irSums = new Float64Array(maxCells);
    const irCounts = new Uint32Array(maxCells);

    for (const g of group) {
      elapsedSum += g.elapsedSec;
      packVSum += g.packVoltage;
      currSum += g.chargingCurrent;
      outPSum += g.outputPower;
      inVSum += g.inputVoltage;
      inASum += g.inputCurrent;
      inPSum += g.inputPower;
      if (g.efficiencyPct != null) {
        effSum += g.efficiencyPct;
        effCount++;
      }
      capPctSum += g.capacityPct;
      capMahSum += g.capacityDoneMah;
      energySum += g.energyDoneWh;
      deltaSum += g.cellDeltaMv;
      if (g.totalIrMohm != null) {
        totalIrSum += g.totalIrMohm;
        totalIrCount++;
      }
      for (let i = 0; i < g.cells.length; i++) {
        if (g.cells[i] > 0.2) {
          cellSums[i] += g.cells[i];
          cellCounts[i]++;
        }
      }
      for (let i = 0; i < g.cellIrMohm.length; i++) {
        const ir = g.cellIrMohm[i];
        if (ir != null) {
          irSums[i] += ir;
          irCounts[i]++;
        }
      }
    }

    const avgCells: number[] = [];
    const avgCellIr: (number | null)[] = [];
    let minCellV = Infinity;
    let maxCellV = -Infinity;

    for (let i = 0; i < maxCells; i++) {
      const cv = cellCounts[i] > 0 ? cellSums[i] / cellCounts[i] : 0;
      avgCells.push(cv);
      if (cv > 0.2) {
        if (cv < minCellV) minCellV = cv;
        if (cv > maxCellV) maxCellV = cv;
      }
      avgCellIr.push(irCounts[i] > 0 ? Math.round((irSums[i] / irCounts[i]) * 10) / 10 : null);
    }

    aggregated.push({
      ...last,
      elapsedSec: elapsedSum / n,
      packVoltage: packVSum / n,
      chargingCurrent: currSum / n,
      outputPower: outPSum / n,
      inputVoltage: inVSum / n,
      inputCurrent: inASum / n,
      inputPower: inPSum / n,
      efficiencyPct: effCount > 0 ? effSum / effCount : null,
      capacityPct: Math.round(capPctSum / n),
      capacityDoneMah: Math.round(capMahSum / n),
      energyDoneWh: energySum / n,
      cells: avgCells,
      cellDeltaMv: Math.round(deltaSum / n),
      minCellV: minCellV === Infinity ? 0 : minCellV,
      maxCellV: maxCellV === -Infinity ? 0 : maxCellV,
      cellIrMohm: avgCellIr,
      totalIrMohm: totalIrCount > 0 ? Math.round((totalIrSum / totalIrCount) * 10) / 10 : null,
    });
  }

  return aggregated;
}

/**
 * Estimate remaining charge/discharge time and projected total session duration
 * from SoC %, pack capacity (user-supplied or auto-inferred), and smoothed current.
 *
 * Tuned against real ISDT 608PD telemetry:
 * - Ignores brief 1–2s OCV/IR measurement pauses where current momentarily drops to 0A.
 * - Anchors auto-inferred pack capacity after the initial unloaded->loaded IR voltage jump settles.
 * - Uses C-rate-aware CC/CV splits during CC mode, and an R²-validated exponential decay fit
 *   in CV mode so discrete 0.1A current steps never cause multi-hour ETA spikes.
 */
export function estimateChargeCompletion(
  samples: TelemetrySample[],
  packCapacityMah?: number | null
): ChargeEtaEstimate | null {
  if (samples.length === 0) return null;

  const latest = samples[samples.length - 1];
  const isCharging = latest.workCategory === 'charging';
  const isDischarging = latest.workCategory === 'discharging';

  if (!isCharging && !isDischarging) return null;

  // Smooth active current over the last ~20 seconds, skipping brief 1-2s OCV/IR measurement pauses
  const windowCutoff = latest.elapsedSec - 20;
  let currSum = 0;
  let currCount = 0;
  let firstActiveTs: number | null = null;
  for (let i = samples.length - 1; i >= 0 && currCount < 25; i--) {
    const s = samples[i];
    if (s.elapsedSec < windowCutoff && currCount >= 3) break;
    const absI = Math.abs(s.chargingCurrent);
    if (absI > 0.05 && s.workCategory === latest.workCategory) {
      currSum += absI;
      currCount++;
      firstActiveTs = s.elapsedSec;
    }
  }
  // Wait briefly (~5s) for the charger's initial soft-start current ramp (0A -> 0.6A -> target)
  // to stabilize so the first ETA never locks the chart axis to a 2-hour ramp artifact.
  if (
    currCount === 0 ||
    (latest.elapsedSec < 8 &&
      (currCount < 3 || (firstActiveTs != null && latest.elapsedSec - firstActiveTs < 5)))
  ) {
    return null;
  }
  const avgCurrentA = currSum / currCount;
  if (avgCurrentA < 0.05) return null;
  const avgCurrentMa = avgCurrentA * 1000;

  // Robust CC plateau current (3-sample local average, ignoring 0A OCV pauses)
  let peakChargeA = avgCurrentA;
  if (isCharging) {
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (s.workCategory !== 'charging' || s.chargingCurrent <= 0.05) continue;
      const prevI =
        i > 0 && samples[i - 1].chargingCurrent > 0.05
          ? samples[i - 1].chargingCurrent
          : s.chargingCurrent;
      const nextI =
        i + 1 < samples.length && samples[i + 1].chargingCurrent > 0.05
          ? samples[i + 1].chargingCurrent
          : s.chargingCurrent;
      const localI = (prevI + s.chargingCurrent + nextI) / 3;
      if (localI > peakChargeA) peakChargeA = localI;
    }
  }

  // Determine effective pack capacity (mAh)
  let effectiveCapacityMah: number | null =
    packCapacityMah && packCapacityMah >= 50 ? packCapacityMah : null;
  let source: 'configured' | 'inferred' = 'configured';

  if (effectiveCapacityMah == null) {
    // Wait past the initial polarization/IR voltage transient before anchoring SoC -> mAh.
    // On real LiPo packs, voltage-derived SoC% rises steeply during the first ~60-90s of load.
    let firstActiveElapsed: number | null = null;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      if (s.workCategory === latest.workCategory && Math.abs(s.chargingCurrent) >= 0.05 && s.capacityPct > 0) {
        firstActiveElapsed = s.elapsedSec;
        break;
      }
    }

    if (firstActiveElapsed != null && latest.capacityPct > 0) {
      const activeAge = latest.elapsedSec - firstActiveElapsed;
      // Skip early polarization transient: once active for >= 150s, start regression at +90s;
      // before that, wait until at least +45s has settled so steep initial voltage rise doesn't
      // artificially depress inferred capacity into the mid-20s.
      const skipSec = activeAge >= 150 ? 90 : activeAge >= 90 ? 45 : 0;
      const minElapsed = firstActiveElapsed + skipSec;

      const fitPts: { soc: number; mah: number }[] = [];
      for (let i = 0; i < samples.length; i++) {
        const s = samples[i];
        if (s.workCategory !== latest.workCategory) continue;
        if (s.elapsedSec < minElapsed || s.capacityPct <= 0) continue;
        // Stop before 99% saturation where voltage SoC clips while mAh keeps accumulating
        if (isCharging && s.capacityPct >= 99) continue;
        if (Math.abs(s.chargingCurrent) < 0.05) continue;
        fitPts.push({ soc: s.capacityPct, mah: s.capacityDoneMah });
      }

      if (fitPts.length < 2 && skipSec > 0) {
        // Sparse trace fallback (e.g. heavily decimated or 2-sample snapshot)
        fitPts.length = 0;
        for (let i = 0; i < samples.length; i++) {
          const s = samples[i];
          if (s.workCategory !== latest.workCategory) continue;
          if (s.capacityPct <= 0 || (isCharging && s.capacityPct >= 99)) continue;
          if (Math.abs(s.chargingCurrent) < 0.05) continue;
          fitPts.push({ soc: s.capacityPct, mah: s.capacityDoneMah });
        }
      }

      if (fitPts.length >= 2) {
        const firstPt = fitPts[0];
        const lastPt = fitPts[fitPts.length - 1];
        const deltaSoc = isCharging ? lastPt.soc - firstPt.soc : firstPt.soc - lastPt.soc;
        const deltaMah = Math.max(0, lastPt.mah - firstPt.mah);

        // Require meaningful post-transient SoC & mAh movement
        const minSocSpan = activeAge < 240 ? 6 : 3;
        const minMahSpan = activeAge < 240 ? 50 : 20;

        if (deltaSoc >= minSocSpan && deltaMah >= minMahSpan) {
          // OLS slope d(mAh) / d(SoC%) * 100 is much more robust than 2-point endpoints
          let sumX = 0;
          let sumY = 0;
          for (const p of fitPts) {
            sumX += p.soc;
            sumY += p.mah;
          }
          const meanX = sumX / fitPts.length;
          const meanY = sumY / fitPts.length;
          let num = 0;
          let den = 0;
          for (const p of fitPts) {
            const dx = p.soc - meanX;
            num += dx * (p.mah - meanY);
            den += dx * dx;
          }
          const slopeMahPerPct =
            den > 0 ? Math.abs(num / den) : deltaMah / deltaSoc;
          const inferred = slopeMahPerPct * 100;
          if (inferred >= 100 && inferred <= 100000) {
            effectiveCapacityMah = Math.round(inferred);
            source = 'inferred';
          }
        }
      }
    }
  }

  if (effectiveCapacityMah == null) return null;

  const soc = Math.min(100, Math.max(0, latest.capacityPct));

  if (soc === 0 && latest.capacityDoneMah === 0 && source === 'inferred') {
    return null;
  }

  let remainingSec: number;
  let phase: ChargeEtaEstimate['phase'];

  if (isDischarging) {
    phase = 'discharging';
    const remPct =
      soc > 0 ? soc / 100 : Math.max(0, 1 - latest.capacityDoneMah / effectiveCapacityMah);
    const remMah = effectiveCapacityMah * remPct;
    remainingSec = (remMah / avgCurrentMa) * 3600;
  } else {
    const isLithium = ['LiPo', 'LiHV', 'LiIon', 'LiFe', 'ULiHV'].includes(latest.batteryType);
    // Only enter CV mode once current has genuinely begun tapering below CC plateau
    const isTapered = peakChargeA > 0.25 && avgCurrentA < peakChargeA * 0.9;
    const inCvPhase = isLithium && isTapered;

    const cRate = (peakChargeA * 1000) / effectiveCapacityMah;

    // ISDT lithium CV termination cutoff: ~15% of CC at <=1C (e.g. ~0.18–0.3A at 1.1A),
    // tapering down to ~6% of CC at 2C+ (e.g. ~0.18A at 3A).
    const termFrac = Math.min(0.18, Math.max(0.06, 0.24 - 0.09 * cRate));
    const iTermA = Math.min(0.28, Math.max(0.1, peakChargeA * termFrac));

    // Remaining mAh from SoC% when balance lead is present, else capacity - delivered
    const remMah =
      soc > 0
        ? effectiveCapacityMah * Math.max(0, (100 - soc) / 100)
        : Math.max(0, effectiveCapacityMah - latest.capacityDoneMah);

    if (!isLithium) {
      phase = 'cc';
      remainingSec = (remMah / avgCurrentMa) * 3600;
    } else if (!inCvPhase) {
      phase = 'cc';
      // CV fraction grows superlinearly with C-rate due to IR voltage drop (ΔV = I*R):
      // ~3% of pack at 0.85C (short ~3-4m CV tail) vs ~16% of pack at 2.0C (~15m CV tail).
      const cvFraction = Math.min(0.22, Math.max(0.02, 0.04 * cRate * cRate));
      const cvThresholdPct = Math.round((1 - cvFraction) * 100);
      // Average CV current relative to CC current (higher at <=1C where cutoff ratio is higher)
      const cvAvgRatio = Math.min(0.55, Math.max(0.32, 0.62 - 0.15 * cRate));

      if (soc > 0 && soc < cvThresholdPct) {
        const ccMah = effectiveCapacityMah * ((cvThresholdPct - soc) / 100);
        const cvMah = effectiveCapacityMah * cvFraction;
        const ccSec = (ccMah / avgCurrentMa) * 3600;
        const cvSec = (cvMah / (avgCurrentMa * cvAvgRatio)) * 3600;
        remainingSec = ccSec + cvSec;
      } else {
        // Near CV knee (e.g. 95-99% SoC while still at full CC) or no balance-lead SoC
        const cvAvgMa = avgCurrentMa * Math.max(cvAvgRatio, 0.45);
        remainingSec = (remMah / cvAvgMa) * 3600;
      }
    } else {
      phase = 'cv';
      if (avgCurrentA <= iTermA) {
        remainingSec = 0;
      } else {
        // Locate the true CV knee: walk backwards while current is below 94% of CC plateau,
        // skipping brief 1-2s 0A OCV pauses if charging was still at full CC before them.
        let cvStartIdx = samples.length - 1;
        for (let i = samples.length - 1; i >= 0; i--) {
          const s = samples[i];
          if (s.workCategory !== 'charging') break;
          if (s.chargingCurrent <= 0.05) continue; // ignore 0A OCV measurement pauses
          if (s.chargingCurrent >= peakChargeA * 0.94) {
            cvStartIdx = i;
            break;
          }
          cvStartIdx = i;
        }

        const cvPoints: { t: number; lnI: number; i: number }[] = [];
        for (let i = cvStartIdx; i < samples.length; i++) {
          const s = samples[i];
          if (s.workCategory === 'charging' && s.chargingCurrent > iTermA * 0.8) {
            cvPoints.push({
              t: s.elapsedSec,
              lnI: Math.log(s.chargingCurrent),
              i: s.chargingCurrent,
            });
          }
        }

        // Physical upper bound on CV tail duration so stepped/noisy plateaus never spike to hours
        const maxCvTailSec = Math.max(
          480,
          Math.min(
            3600,
            ((effectiveCapacityMah * 0.22) / (peakChargeA * 1000 * 0.3)) * 3600
          )
        );

        let expFitSec: number | null = null;
        if (cvPoints.length >= 6) {
          const tSpan = cvPoints[cvPoints.length - 1].t - cvPoints[0].t;
          const dropRatio = cvPoints[0].i / avgCurrentA;
          // Require genuine >=30% taper drop over >=45s AND clean exponential R² >= 0.75
          // (prevents discrete 0.1A CV steps from producing a near-zero slope k -> 3h spike)
          if (tSpan >= 45 && dropRatio >= 1.45) {
            const n = cvPoints.length;
            let sumT = 0;
            let sumY = 0;
            for (const p of cvPoints) {
              sumT += p.t;
              sumY += p.lnI;
            }
            const meanT = sumT / n;
            const meanY = sumY / n;
            let num = 0;
            let denT = 0;
            let denY = 0;
            for (const p of cvPoints) {
              const dt = p.t - meanT;
              const dy = p.lnI - meanY;
              num += dt * dy;
              denT += dt * dt;
              denY += dy * dy;
            }
            if (denT > 0 && denY > 0) {
              const slope = num / denT;
              const r2 = (num * num) / (denT * denY);
              const k = -slope;
              if (k > 1e-4 && r2 >= 0.75) {
                expFitSec = Math.min(maxCvTailSec, Math.log(avgCurrentA / iTermA) / k);
              }
            }
          }
        }

        if (expFitSec != null && Number.isFinite(expFitSec)) {
          remainingSec = expFitSec;
        } else {
          // Early CV fallback (during initial discrete steps) using logarithmic-mean current
          const logMeanA =
            avgCurrentA > iTermA * 1.15
              ? (avgCurrentA - iTermA) / Math.log(avgCurrentA / iTermA)
              : avgCurrentA * 0.5;
          remainingSec = Math.min(maxCvTailSec, (remMah / (logMeanA * 1000)) * 3600);
        }
      }
    }
  }

  // Clamp to sensible bounds (0s .. 24h)
  remainingSec = Math.max(0, Math.min(86400, Math.round(remainingSec)));
  const estimatedTotalSec = Math.round(latest.elapsedSec + remainingSec);
  const suggestedAxisMaxSec = snapAxisMaxSec(estimatedTotalSec);

  return {
    remainingSec,
    estimatedTotalSec,
    suggestedAxisMaxSec,
    etaTimestamp: latest.timestamp + remainingSec * 1000,
    effectiveCapacityMah,
    source,
    phase,
  };
}
