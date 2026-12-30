export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'pairing'
  | 'connected'
  | 'reconnecting'
  | 'demo';

export type WorkCategory =
  | 'idle'
  | 'charging'
  | 'discharging'
  | 'storage'
  | 'balancing'
  | 'done'
  | 'error';

export interface HardwareInfo {
  hwVersion: string;
  fwVersion: string;
  serialNumber: string | null;
  rawIdAscii: string | null;
}

export interface ElectricReading {
  channel: number;
  format: 'short' | 'long' | 'minimal';
  inputVoltage: number;      // V
  inputCurrent: number;      // A
  outputVoltage: number;     // V (pack voltage)
  chargingCurrent: number;   // A
  cellVoltages: number[];    // V per cell (raw slots, 0 if empty)
}

export interface WorkStateReading {
  channel: number;
  workState: number;
  workStateLabel: string;
  workCategory: WorkCategory;
  capacityPct: number;        // 0-100
  capacityDoneMah: number;    // mAh
  energyDoneWh: number;       // Wh
  workPeriodMs: number;       // ms
  batteryType: number;
  batteryTypeLabel: string;
  cellCount: number;          // unit_serials_num (e.g. 6 for 6S)
  linkType: number;
  fullChargedVolt: number;    // V per cell (e.g. 4.20)
  targetCurrentA: number;     // A
  minInputVolt: number;       // V
  maxOutputPowerW: number;    // W
  errorCode: number;
  parallelState: boolean | null;
}

export interface IrReading {
  channel: number;
  cellIrMohm: (number | null)[]; // mΩ per cell (null if invalid/unpopulated)
  rawValues: number[];
}

export interface TelemetrySample {
  timestamp: number;          // epoch ms
  elapsedSec: number;         // seconds since session start
  packVoltage: number;        // V
  chargingCurrent: number;    // A
  outputPower: number;        // W
  inputVoltage: number;       // V
  inputCurrent: number;       // A
  inputPower: number;         // W
  efficiencyPct: number | null; // %
  capacityPct: number;        // 0-100
  capacityDoneMah: number;    // mAh
  energyDoneWh: number;       // Wh
  workPeriodMs: number;       // ms (charger internal timer)
  workState: number;
  workStateLabel: string;
  workCategory: WorkCategory;
  batteryType: string;
  cellCount: number;          // active cell count
  fullChargedVolt: number;    // target V/cell
  targetCurrentA: number;     // target A
  cells: number[];            // V per active/slot cell (at least 6 entries)
  cellDeltaMv: number;        // (max - min) * 1000 among active cells
  minCellV: number;
  maxCellV: number;
  cellIrMohm: (number | null)[]; // mΩ per cell
  totalIrMohm: number | null;
  errorCode: number;
}

export interface OpcodeLogEntry {
  id: number;
  timestamp: number;
  direction: 'TX' | 'RX' | 'SYS';
  characteristic: 'AF01' | 'AF02' | 'BLE';
  opcode: number;
  length: number;
  note: string;
  hex: string;
}

export interface BleSettings {
  pollIntervalMs: number;      // full poll cycle delay (default 1000ms)
  commandGapMs: number;        // inter-command gap (default 100ms)
  bindStatusByte: 0 | 1;       // 0x01 standard ISDT Air / 0x00 ESP32-HMI variant
  autoReconnect: boolean;
  acceptAllDevices: boolean;
  autoPauseWhenIdle: boolean;  // legacy setting (retained for compatibility)
  autoRecordTasks: boolean;    // auto-start session on charge/discharge & stop on done
  keepScreenAwake: boolean;    // request Screen Wake Lock while connected / logging
  pollIr: boolean;
  channel: number;             // default 0 for 608PD
}

export interface BatteryPack {
  id: number;                  // auto-incrementing numeric ID
  name: string;                // user-assigned pack name
  cellCount: number;           // 0 = unspecified, 1..8 = 1S..8S
  chemistry: string;           // e.g. 'LiPo', 'LiHV', 'LiIon', 'LiFe'
  capacityMah?: number | null; // optional rated pack capacity
  notes?: string;
  createdAt: number;
}

export interface ChargeSession {
  id: string;
  name: string;
  packId?: number | null;
  packName?: string | null;
  packCapacityMah?: number | null;
  startedAt: number;
  endedAt: number | null;
  deviceName: string;
  hardwareInfo: HardwareInfo | null;
  isDemo: boolean;
  samples: TelemetrySample[];
  summary: SessionSummary;
}

export interface SessionSummary {
  sampleCount: number;
  durationSec: number;
  batteryType: string;
  cellCount: number;
  startPackV: number;
  endPackV: number;
  peakVoltageV: number;
  peakCurrentA: number;
  peakPowerW: number;
  totalMah: number;
  totalWh: number;
  maxCellDeltaMv: number;
  finalCellDeltaMv: number;
  finalTotalIrMohm?: number | null;
  finalState: string;
}
