import type { TelemetrySample, WorkCategory } from '../ble/types';

export type RecordingMode = 'idle' | 'auto' | 'manual';
export type ActiveTaskCategory = 'charging' | 'discharging' | 'storage' | 'balancing';
export type RecordingStopReason = 'completed' | 'stopped_by_charger' | 'stopped_by_user' | null;

export interface RecordingState {
  mode: RecordingMode;
  activeTask: ActiveTaskCategory | null;
  /** Prevents auto-restarting the exact same task after the user clicks Stop. */
  suppressedTask: ActiveTaskCategory | null;
  /** Consecutive idle/standby frames observed during an auto-recorded task. */
  consecutiveIdleCount: number;
  lastStopReason: RecordingStopReason;
}

export type RecordingAction =
  | { type: 'ignore' }
  | { type: 'append' }
  | { type: 'start_new_auto'; task: ActiveTaskCategory; taskLabel: string }
  | { type: 'finish_and_append'; reason: 'completed' }
  | { type: 'finish_without_append'; reason: 'stopped_by_charger' };

export const INITIAL_RECORDING_STATE: RecordingState = {
  mode: 'idle',
  activeTask: null,
  suppressedTask: null,
  consecutiveIdleCount: 0,
  lastStopReason: null,
};

export function isActiveTaskCategory(category: WorkCategory): category is ActiveTaskCategory {
  return (
    category === 'charging' ||
    category === 'discharging' ||
    category === 'storage' ||
    category === 'balancing'
  );
}

export function hasBatteryAttached(sample: TelemetrySample): boolean {
  return (
    sample.packVoltage >= 1.0 ||
    sample.cellCount > 0 ||
    sample.cells.some((v) => v > 0.2)
  );
}

export function getTaskSessionLabel(task: ActiveTaskCategory): string {
  switch (task) {
    case 'charging':
      return 'Charge';
    case 'discharging':
      return 'Discharge';
    case 'storage':
      return 'Storage';
    case 'balancing':
      return 'Balance';
  }
}

/**
 * Pure state-transition evaluator for automatic & manual charge/discharge recording:
 * - Manual mode records every incoming telemetry frame until stopped by the user.
 * - Auto mode starts a new session on entering charging/discharging (or switching between them),
 *   appends the final frame and stops/saves on Charge Done / Discharge Done,
 *   and stops/saves when returning to Standby (after 2 consecutive standby frames or battery unplug).
 */
export function evaluateRecordingTransition(
  state: RecordingState,
  sample: TelemetrySample,
  autoRecordTasks: boolean
): { nextState: RecordingState; action: RecordingAction } {
  const cat = sample.workCategory;

  // 1. Manual recording: always log every frame until user stops manually
  if (state.mode === 'manual') {
    return {
      nextState: {
        ...state,
        consecutiveIdleCount: 0,
      },
      action: { type: 'append' },
    };
  }

  // 2. Active auto-recording session
  if (state.mode === 'auto') {
    if (isActiveTaskCategory(cat)) {
      if (cat === state.activeTask) {
        return {
          nextState: {
            ...state,
            consecutiveIdleCount: 0,
          },
          action: { type: 'append' },
        };
      }
      // Transitioned directly from one active task to another (e.g. Charging -> Discharging)
      return {
        nextState: {
          mode: 'auto',
          activeTask: cat,
          suppressedTask: null,
          consecutiveIdleCount: 0,
          lastStopReason: null,
        },
        action: {
          type: 'start_new_auto',
          task: cat,
          taskLabel: getTaskSessionLabel(cat),
        },
      };
    }

    if (cat === 'done') {
      // Charge Done or Discharge Done — capture the completion frame and finalize session
      return {
        nextState: {
          mode: 'idle',
          activeTask: null,
          suppressedTask: null,
          consecutiveIdleCount: 0,
          lastStopReason: 'completed',
        },
        action: { type: 'finish_and_append', reason: 'completed' },
      };
    }

    // Idle (Standby) or Error while auto-recording
    const nextIdleCount = state.consecutiveIdleCount + 1;
    const batteryGone = !hasBatteryAttached(sample);
    if (batteryGone || nextIdleCount >= 2 || cat === 'error') {
      return {
        nextState: {
          mode: 'idle',
          activeTask: null,
          suppressedTask: null,
          consecutiveIdleCount: 0,
          lastStopReason: 'stopped_by_charger',
        },
        action: { type: 'finish_without_append', reason: 'stopped_by_charger' },
      };
    }

    return {
      nextState: {
        ...state,
        consecutiveIdleCount: nextIdleCount,
      },
      action: { type: 'ignore' },
    };
  }

  // 3. Idle (not currently recording)
  if (isActiveTaskCategory(cat)) {
    if (autoRecordTasks && state.suppressedTask !== cat) {
      return {
        nextState: {
          mode: 'auto',
          activeTask: cat,
          suppressedTask: null,
          consecutiveIdleCount: 0,
          lastStopReason: null,
        },
        action: {
          type: 'start_new_auto',
          task: cat,
          taskLabel: getTaskSessionLabel(cat),
        },
      };
    }
    return { nextState: state, action: { type: 'ignore' } };
  }

  // In Standby / Done / Error while idle: re-arm auto-record by clearing any suppressed task
  if (state.suppressedTask !== null || state.consecutiveIdleCount !== 0) {
    return {
      nextState: {
        ...state,
        suppressedTask: null,
        consecutiveIdleCount: 0,
      },
      action: { type: 'ignore' },
    };
  }

  return { nextState: state, action: { type: 'ignore' } };
}
