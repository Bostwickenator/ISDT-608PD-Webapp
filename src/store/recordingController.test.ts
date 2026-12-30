import { describe, expect, it } from 'vitest';
import type { TelemetrySample, WorkCategory } from '../ble/types';
import {
  INITIAL_RECORDING_STATE,
  evaluateRecordingTransition,
  type RecordingState,
} from './recordingController';

function sampleFor(
  workCategory: WorkCategory,
  overrides: Partial<TelemetrySample> = {}
): TelemetrySample {
  return {
    timestamp: 1_700_000_000_000,
    elapsedSec: 10,
    packVoltage: 8.2,
    chargingCurrent: workCategory === 'charging' ? 1.5 : workCategory === 'discharging' ? -1.0 : 0,
    outputPower: 12.3,
    inputVoltage: 20.0,
    inputCurrent: 0.7,
    inputPower: 14.0,
    efficiencyPct: 88,
    capacityPct: 80,
    capacityDoneMah: 300,
    energyDoneWh: 2.4,
    workPeriodMs: 10_000,
    workState: workCategory === 'charging' ? 1 : workCategory === 'done' ? 2 : workCategory === 'discharging' ? 3 : 0,
    workStateLabel:
      workCategory === 'charging'
        ? 'Charging'
        : workCategory === 'done'
          ? 'Charge Done'
          : workCategory === 'discharging'
            ? 'Discharging'
            : 'Standby',
    workCategory,
    batteryType: 'LiPo',
    cellCount: 2,
    fullChargedVolt: 4.2,
    targetCurrentA: 1.5,
    cells: [4.1, 4.1, 0, 0, 0, 0],
    cellDeltaMv: 0,
    minCellV: 4.1,
    maxCellV: 4.1,
    cellIrMohm: [10, 10, null, null, null, null],
    totalIrMohm: 20,
    errorCode: 0,
    ...overrides,
  };
}

describe('Recording state transitions (auto + manual)', () => {
  it('auto-starts on Charging, appends while charging, and stops & saves on Charge Done', () => {
    let state: RecordingState = INITIAL_RECORDING_STATE;

    // Standby -> ignored while auto-armed
    let res = evaluateRecordingTransition(state, sampleFor('idle'), true);
    expect(res.action).toEqual({ type: 'ignore' });
    state = res.nextState;

    // Transition Standby -> Charging => starts a new auto Charge session
    res = evaluateRecordingTransition(state, sampleFor('charging'), true);
    expect(res.action).toEqual({ type: 'start_new_auto', task: 'charging', taskLabel: 'Charge' });
    expect(res.nextState.mode).toBe('auto');
    expect(res.nextState.activeTask).toBe('charging');
    state = res.nextState;

    // Continued Charging => append
    res = evaluateRecordingTransition(state, sampleFor('charging'), true);
    expect(res.action).toEqual({ type: 'append' });
    state = res.nextState;

    // Charge Done => appends final sample and stops recording
    res = evaluateRecordingTransition(state, sampleFor('done'), true);
    expect(res.action).toEqual({ type: 'finish_and_append', reason: 'completed' });
    expect(res.nextState.mode).toBe('idle');
    expect(res.nextState.lastStopReason).toBe('completed');
    state = res.nextState;

    // Subsequent Charge Done polls => ignored (does not keep recording)
    res = evaluateRecordingTransition(state, sampleFor('done'), true);
    expect(res.action).toEqual({ type: 'ignore' });
  });

  it('automatically starts a new session when transitioning from Charging to Discharging', () => {
    let state: RecordingState = INITIAL_RECORDING_STATE;

    // Start Charging
    state = evaluateRecordingTransition(state, sampleFor('charging'), true).nextState;

    // Switch directly to Discharging
    const res = evaluateRecordingTransition(state, sampleFor('discharging'), true);
    expect(res.action).toEqual({
      type: 'start_new_auto',
      task: 'discharging',
      taskLabel: 'Discharge',
    });
    expect(res.nextState.mode).toBe('auto');
    expect(res.nextState.activeTask).toBe('discharging');

    // Discharge Done stops and saves
    const doneRes = evaluateRecordingTransition(res.nextState, sampleFor('done'), true);
    expect(doneRes.action).toEqual({ type: 'finish_and_append', reason: 'completed' });
    expect(doneRes.nextState.mode).toBe('idle');
  });

  it('starts a fresh session on a new task after a previous task completed', () => {
    let state: RecordingState = INITIAL_RECORDING_STATE;
    state = evaluateRecordingTransition(state, sampleFor('charging'), true).nextState;
    state = evaluateRecordingTransition(state, sampleFor('done'), true).nextState;

    const next = evaluateRecordingTransition(state, sampleFor('discharging'), true);
    expect(next.action).toEqual({
      type: 'start_new_auto',
      task: 'discharging',
      taskLabel: 'Discharge',
    });
    expect(next.nextState.mode).toBe('auto');
  });

  it('stops auto-recording on Standby after 2 consecutive idle frames or immediately on battery unplug', () => {
    let state: RecordingState = evaluateRecordingTransition(
      INITIAL_RECORDING_STATE,
      sampleFor('charging'),
      true
    ).nextState;

    // 1st standby frame with battery still attached -> wait 1 tick (hysteresis)
    let res = evaluateRecordingTransition(state, sampleFor('idle'), true);
    expect(res.action).toEqual({ type: 'ignore' });
    expect(res.nextState.mode).toBe('auto');
    state = res.nextState;

    // 2nd consecutive standby frame -> finalize & stop
    res = evaluateRecordingTransition(state, sampleFor('idle'), true);
    expect(res.action).toEqual({ type: 'finish_without_append', reason: 'stopped_by_charger' });
    expect(res.nextState.mode).toBe('idle');

    // Battery unplug while charging -> stops immediately on 1st frame
    state = evaluateRecordingTransition(INITIAL_RECORDING_STATE, sampleFor('charging'), true).nextState;
    res = evaluateRecordingTransition(
      state,
      sampleFor('idle', { packVoltage: 0, cellCount: 0, cells: [0, 0, 0, 0, 0, 0] }),
      true
    );
    expect(res.action).toEqual({ type: 'finish_without_append', reason: 'stopped_by_charger' });
    expect(res.nextState.mode).toBe('idle');
  });

  it('respects user manual Stop during an ongoing task and re-arms once the task changes or ends', () => {
    let state: RecordingState = {
      mode: 'idle',
      activeTask: null,
      suppressedTask: 'charging',
      consecutiveIdleCount: 0,
      lastStopReason: 'stopped_by_user',
    };

    // Same ongoing charging task -> stays stopped
    let res = evaluateRecordingTransition(state, sampleFor('charging'), true);
    expect(res.action).toEqual({ type: 'ignore' });
    state = res.nextState;

    // Switching to discharging immediately auto-starts
    const dischargeRes = evaluateRecordingTransition(state, sampleFor('discharging'), true);
    expect(dischargeRes.action).toEqual({
      type: 'start_new_auto',
      task: 'discharging',
      taskLabel: 'Discharge',
    });

    // Returning to idle clears suppression so the next charge auto-starts again
    res = evaluateRecordingTransition(state, sampleFor('idle'), true);
    expect(res.nextState.suppressedTask).toBeNull();
    res = evaluateRecordingTransition(res.nextState, sampleFor('charging'), true);
    expect(res.action).toEqual({ type: 'start_new_auto', task: 'charging', taskLabel: 'Charge' });
  });

  it('manual recording logs continuously across idle, charging, done, and discharging without auto-stopping', () => {
    let state: RecordingState = {
      mode: 'manual',
      activeTask: null,
      suppressedTask: null,
      consecutiveIdleCount: 0,
      lastStopReason: null,
    };

    for (const cat of ['idle', 'charging', 'done', 'discharging', 'idle'] as WorkCategory[]) {
      const res = evaluateRecordingTransition(state, sampleFor(cat), true);
      expect(res.action).toEqual({ type: 'append' });
      expect(res.nextState.mode).toBe('manual');
      state = res.nextState;
    }
  });

  it('never auto-starts when autoRecordTasks setting is disabled', () => {
    const res = evaluateRecordingTransition(INITIAL_RECORDING_STATE, sampleFor('charging'), false);
    expect(res.action).toEqual({ type: 'ignore' });
    expect(res.nextState.mode).toBe('idle');
  });
});
