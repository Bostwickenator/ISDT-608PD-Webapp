import { describe, expect, it } from 'vitest';
import type { BatteryPack, ChargeSession, TelemetrySample } from '../ble/types';
import {
  computeSessionSummary,
  filterSessionsByPack,
  parseImportedSessionJson,
  partitionPacksByCellCount,
} from './sessionStore';

function makeSample(overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  return {
    timestamp: 1_700_000_000_000,
    elapsedSec: 60,
    packVoltage: 8.4,
    chargingCurrent: 1.0,
    outputPower: 8.4,
    inputVoltage: 20.0,
    inputCurrent: 0.5,
    inputPower: 10.0,
    efficiencyPct: 84,
    capacityPct: 100,
    capacityDoneMah: 450,
    energyDoneWh: 3.5,
    workPeriodMs: 60_000,
    workState: 2,
    workStateLabel: 'Charge Done',
    workCategory: 'done',
    batteryType: 'LiPo',
    cellCount: 2,
    fullChargedVolt: 4.2,
    targetCurrentA: 1.0,
    cells: [4.2, 4.196, 0, 0, 0, 0],
    cellDeltaMv: 4,
    minCellV: 4.196,
    maxCellV: 4.2,
    cellIrMohm: [11.2, 12.1, null, null, null, null],
    totalIrMohm: 23.3,
    errorCode: 0,
    ...overrides,
  };
}

const SAMPLE_PACKS: BatteryPack[] = [
  { id: 1, name: 'Tinyhawk 2S #1', cellCount: 2, chemistry: 'LiHV', capacityMah: 450, createdAt: 1 },
  { id: 2, name: 'Tinyhawk 2S #2', cellCount: 2, chemistry: 'LiHV', capacityMah: 450, createdAt: 2 },
  { id: 3, name: 'CNHL 6S 1500 #1', cellCount: 6, chemistry: 'LiPo', capacityMah: 1500, createdAt: 3 },
  { id: 4, name: 'Bench Test Pack', cellCount: 0, chemistry: 'LiPo', capacityMah: null, createdAt: 4 },
];

function makeSession(
  id: string,
  name: string,
  packId: number | null,
  packName: string | null,
  samples: TelemetrySample[] = [makeSample()]
): ChargeSession {
  return {
    id,
    name,
    packId,
    packName,
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    deviceName: 'ISDT 608PD',
    hardwareInfo: null,
    isDemo: false,
    samples,
    summary: computeSessionSummary(samples),
  };
}

describe('Battery pack auto-detection & session filtering', () => {
  it('partitions packs by detected cell count (e.g. 2S)', () => {
    const { matching, other } = partitionPacksByCellCount(SAMPLE_PACKS, 2);
    expect(matching.map((p) => p.id)).toEqual([1, 2]);
    expect(other.map((p) => p.id)).toEqual([3, 4]);
  });

  it('returns all packs under other when no cell count is detected', () => {
    const { matching, other } = partitionPacksByCellCount(SAMPLE_PACKS, 0);
    expect(matching).toEqual([]);
    expect(other).toHaveLength(4);
  });

  it('filters saved sessions by numeric pack ID, unassigned, archived name, and search query', () => {
    const sessions: ChargeSession[] = [
      makeSession('s1', 'Morning Charge', 1, 'Tinyhawk 2S #1'),
      makeSession('s2', 'Evening Charge', 2, 'Tinyhawk 2S #2'),
      makeSession('s3', 'Field Charge', 3, 'CNHL 6S 1500 #1'),
      makeSession('s4', 'Untagged Charge', null, null),
      makeSession('s5', 'Legacy Log', 99, 'Old Retired 4S'),
    ];

    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'all')).toHaveLength(5);
    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'id:1').map((s) => s.id)).toEqual(['s1']);
    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'id:3').map((s) => s.id)).toEqual(['s3']);
    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'unassigned').map((s) => s.id)).toEqual(['s4']);
    expect(
      filterSessionsByPack(sessions, SAMPLE_PACKS, 'name:Old Retired 4S').map((s) => s.id)
    ).toEqual(['s5']);

    // Search matches pack name, numeric #ID, and session name
    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'all', 'tinyhawk').map((s) => s.id)).toEqual([
      's1',
      's2',
    ]);
    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'all', '#3').map((s) => s.id)).toEqual(['s3']);
    expect(filterSessionsByPack(sessions, SAMPLE_PACKS, 'all', 'evening').map((s) => s.id)).toEqual([
      's2',
    ]);
  });

  it('retains last valid total IR in session summary even if later active samples have null IR', () => {
    const summary = computeSessionSummary([
      makeSample({ totalIrMohm: 24.5, elapsedSec: 0 }),
      makeSample({ totalIrMohm: null, elapsedSec: 30 }),
      makeSample({ totalIrMohm: 22.8, elapsedSec: 60 }),
      makeSample({ totalIrMohm: null, elapsedSec: 90 }),
    ]);
    expect(summary.finalTotalIrMohm).toBe(22.8);
  });

  it('preserves numeric packId and packName when importing session JSON', () => {
    const json = JSON.stringify({
      name: 'Saved 2S Cycle',
      packId: 7,
      packName: 'Whoop 2S #7',
      startedAt: 1_700_000_000_000,
      samples: [makeSample()],
    });
    const imported = parseImportedSessionJson(json);
    expect(imported.packId).toBe(7);
    expect(imported.packName).toBe('Whoop 2S #7');
  });
});
