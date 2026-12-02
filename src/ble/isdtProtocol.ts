import type {
  HardwareInfo,
  WorkCategory,
} from './types';

// ISDT 608PD BLE GATT UUIDs (verified against com.isdt.isdlink & real 608PD hardware)
export const SERVICE_UUID = '0000af00-0000-1000-8000-00805f9b34fb';
export const CHAR_AF01_UUID = '0000af01-0000-1000-8000-00805f9b34fb';
export const CHAR_AF02_UUID = '0000af02-0000-1000-8000-00805f9b34fb';
export const ISDT_COMPANY_ID = 0xabba;

// Framing bytes
export const REQUEST_HEADER = 0x12;
export const FRAME_HEADER = 0x31;

// AF02 Control opcodes
export const CMD_BIND_REQ = 0x18;
export const RESP_BIND = 0x19;
export const BIND_RESULT_OK = 0x00;
export const BIND_RESULT_PENDING = 0x01;

export const CMD_HARDWARE_INFO = 0xe0;
export const RESP_HARDWARE_INFO = 0xe1;

// AF01 Data opcodes (ISDT 608PD)
export const CMD_REALTIME = 0xe4;
export const RESP_REALTIME = 0xe5;

export const CMD_TASK_STOP = 0xe6;
export const RESP_TASK_STOP_ACK = 0xe7;

export const CMD_TASK_START = 0xea;
export const RESP_TASK_START_ACK = 0xeb;

export const CMD_PRESETS_GET = 0xec;
export const RESP_PRESETS = 0xed;

export const CMD_SETTINGS_SET = 0x9c;
export const RESP_SETTINGS_SET_ACK = 0x9d;

export const CMD_SETTINGS_GET = 0x9e;
export const RESP_SETTINGS = 0x9f;

// ISDT 608PD battery chemistry table
export const BATTERY_TYPE_MAP: Record<number, string> = {
  0: 'LiHV',
  1: 'LiPo',
  2: 'LiIon',
  3: 'LiFe',
  4: 'Pb',
  5: 'NiMH',
  6: 'ULiHV',
};

// ISDT 608PD work status table (byte 6 of 0x31 0xE5)
export const WORK_STATE_INFO: Record<
  number,
  { label: string; category: WorkCategory }
> = {
  0: { label: 'Standby', category: 'idle' },
  1: { label: 'Charging', category: 'charging' },
  2: { label: 'Charge Done', category: 'done' },
  3: { label: 'Discharging', category: 'discharging' },
  4: { label: 'Discharge Done', category: 'done' },
};

export interface CellReading608PD {
  voltageV: number;
  voltageMv: number;
  resistanceMohm: number | null; // null when 0 (e.g. during active charging)
  resistanceDeciMohm: number;
}

export interface RealTime608PD {
  inputVoltageV: number;
  inputVoltageMv: number;
  inputPowerW: number;
  status: number;
  statusLabel: string;
  workCategory: WorkCategory;
  chemistryCode: number;
  chemistryLabel: string;
  currentA: number;
  currentMa: number;
  batteryVoltageV: number;
  batteryVoltageMv: number;
  levelPercent: number;
  balancePort: number;
  elapsedSecs: number;
  capacityMah: number;
  cells: CellReading608PD[];
}

export interface ChargerSettings608PD {
  switchB: boolean;
  brightness: number; // 0=Low, 1=Med, 2=High
  paramA: number;
  paramB: number;
}

export interface PresetSlot608PD {
  slot: number;
  taskId: number;
  chemistry: string;
  cells: number;
  voltageV: number;
  currentA: number;
}

// ---------------------------------------------------------------------------
// Byte helpers
// ---------------------------------------------------------------------------

export function readU16LE(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

export function readU32LE(data: Uint8Array, offset: number): number {
  return (
    (data[offset] |
      (data[offset + 1] << 8) |
      (data[offset + 2] << 16) |
      (data[offset + 3] << 24)) >>>
    0
  );
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Command Builders (ISDT 608PD)
// ---------------------------------------------------------------------------

export function buildBindReq(clientUuid: Uint8Array, statusByte: 0 | 1 = 1): Uint8Array {
  if (clientUuid.length !== 16) {
    throw new Error(`clientUuid must be 16 bytes, got ${clientUuid.length}`);
  }
  const pkt = new Uint8Array(19);
  pkt[0] = CMD_BIND_REQ;
  pkt.set(clientUuid, 1);
  pkt[17] = 0x00;
  pkt[18] = statusByte;
  return pkt;
}

export function buildHardwareInfoReq(): Uint8Array {
  return new Uint8Array([CMD_HARDWARE_INFO]);
}

/** Single-frame real-time telemetry request: [0x12, 0xE4] */
export function buildRealTimeReq(): Uint8Array {
  return new Uint8Array([REQUEST_HEADER, CMD_REALTIME]);
}

/** Query charger settings: [0x12, 0x9E] -> [0x31, 0x9F, ...] */
export function buildSettingsGetReq(): Uint8Array {
  return new Uint8Array([REQUEST_HEADER, CMD_SETTINGS_GET]);
}

/** Query 5 charge presets: [0x12, 0xEC] -> [0x31, 0xED, ...] */
export function buildPresetsGetReq(): Uint8Array {
  return new Uint8Array([REQUEST_HEADER, CMD_PRESETS_GET]);
}

/** Stop active charge/discharge task: [0x12, 0xE6] -> [0x31, 0xE7, ack] */
export function buildStopTaskReq(): Uint8Array {
  return new Uint8Array([REQUEST_HEADER, CMD_TASK_STOP]);
}

/** Raw AF01 command: [0x12, cmd, ...payload] */
export function buildRawDataReq(cmd: number, payload: number[] = []): Uint8Array {
  return new Uint8Array([REQUEST_HEADER, cmd & 0xff, ...payload.map((b) => b & 0xff)]);
}

// ---------------------------------------------------------------------------
// Response Parsers (ISDT 608PD)
// ---------------------------------------------------------------------------

export function parseBindResp(
  data: Uint8Array
): { status: 'ok' | 'pending' | 'rejected'; code: number } | null {
  if (data.length < 2) return null;
  let offset = -1;
  if (data[0] === RESP_BIND) offset = 0;
  else if (data[0] === FRAME_HEADER && data.length >= 3 && data[1] === RESP_BIND) offset = 1;
  if (offset < 0) return null;

  const code = data[offset + 1];
  if (code === BIND_RESULT_OK) return { status: 'ok', code };
  if (code === BIND_RESULT_PENDING) return { status: 'pending', code };
  return { status: 'rejected', code };
}

export function parseHardwareInfoResp(data: Uint8Array): HardwareInfo | null {
  if (data.length < 5) return null;
  let offset = -1;
  if (data[0] === RESP_HARDWARE_INFO) offset = 0;
  else if (data.length > 1 && data[1] === RESP_HARDWARE_INFO) offset = 1;
  if (offset < 0 || data.length < offset + 13) return null;

  const hwVersion = `${data[offset + 1]}.${data[offset + 2]}`;
  const fwVersion = `${data[offset + 3]}.${data[offset + 4]}`;
  const rawId = data.slice(offset + 5, offset + 13);

  const allZero = rawId.every((b) => b === 0x00);
  const allFF = rawId.every((b) => b === 0xff);
  const allPrintable = rawId.every((b) => b >= 0x20 && b <= 0x7e);

  let serialNumber: string | null = null;
  let rawIdAscii: string | null = null;

  if (allPrintable && !allZero) {
    rawIdAscii = String.fromCharCode(...rawId).trim();
  } else if (!allZero && !allFF) {
    let hex = '';
    for (let i = 7; i >= 0; i--) {
      hex += rawId[i].toString(16).padStart(2, '0').toUpperCase();
    }
    serialNumber = hex;
  }

  return { hwVersion, fwVersion, serialNumber, rawIdAscii };
}

/**
 * Decode ISDT 608PD real-time telemetry frame (0x31 0xE5).
 *
 * Verified byte layout:
 *   0:     0x31 frame header
 *   1:     0xE5 RealTime response
 *   2..3:  input_voltage_mv (u16 LE)
 *   4..5:  input_power_w (u16 LE)
 *   6:     status (0=Standby, 1=Charging, 2=ChargeDone, 3=Discharging, 4=DischargeDone)
 *   7:     chemistry (0=LiHV, 1=LiPo, 2=LiIon, 3=LiFe, 4=Pb, 5=NiMH, 6=ULiHV)
 *   8..9:  current_ma (u16 LE)
 *   10..11: battery_voltage_mv (u16 LE)
 *   12:    level_percent (u8, 0..100)
 *   13:    balance_port (u8, 0=none, !=0 balance lead connected)
 *   14..17: elapsed_secs (u32 LE)
 *   18..21: capacity_mah (u32 LE)
 *   If balance_port != 0:
 *     22:  cell_count (u8)
 *     23+: cell_count × 4 bytes: [voltage_mv (u16 LE), resistance_0.1mOhm (u16 LE)]
 */
export function parse608PdRealTimeResp(data: Uint8Array): RealTime608PD | null {
  if (data.length < 22 || data[0] !== FRAME_HEADER || data[1] !== RESP_REALTIME) {
    return null;
  }

  const inputVoltageMv = readU16LE(data, 2);
  const inputPowerW = readU16LE(data, 4);
  const status = data[6];
  const chemistryCode = data[7];
  const currentMa = readU16LE(data, 8);
  const batteryVoltageMv = readU16LE(data, 10);
  const levelPercent = data[12];
  const balancePort = data[13];
  const elapsedSecs = readU32LE(data, 14);
  const capacityMah = readU32LE(data, 18);

  const cells: CellReading608PD[] = [];
  if (balancePort !== 0 && data.length >= 23) {
    const cellCount = data[22];
    let offset = 23;
    for (let i = 0; i < cellCount && offset + 4 <= data.length; i++) {
      const voltageMv = readU16LE(data, offset);
      const resistanceDeciMohm = readU16LE(data, offset + 2);
      const resistanceMohm =
        resistanceDeciMohm > 0 && resistanceDeciMohm < 10000
          ? resistanceDeciMohm / 10
          : null;
      cells.push({
        voltageMv,
        voltageV: voltageMv / 1000,
        resistanceDeciMohm,
        resistanceMohm,
      });
      offset += 4;
    }
  }

  const info = WORK_STATE_INFO[status] ?? {
    label: `State ${status}`,
    category: 'idle' as WorkCategory,
  };

  return {
    inputVoltageMv,
    inputVoltageV: inputVoltageMv / 1000,
    inputPowerW,
    status,
    statusLabel: info.label,
    workCategory: info.category,
    chemistryCode,
    chemistryLabel: BATTERY_TYPE_MAP[chemistryCode] ?? `Type ${chemistryCode}`,
    currentMa,
    currentA: currentMa / 1000,
    batteryVoltageMv,
    batteryVoltageV: batteryVoltageMv / 1000,
    levelPercent,
    balancePort,
    elapsedSecs,
    capacityMah,
    cells,
  };
}

export function parseSettingsResp(data: Uint8Array): ChargerSettings608PD | null {
  if (data.length < 8 || data[0] !== FRAME_HEADER || data[1] !== RESP_SETTINGS) {
    return null;
  }
  return {
    switchB: data[2] !== 0,
    brightness: data[3],
    paramA: readU16LE(data, 4),
    paramB: readU16LE(data, 6),
  };
}

export function parsePresetsResp(data: Uint8Array): PresetSlot608PD[] | null {
  if (data.length < 3 + 5 * 7 || data[0] !== FRAME_HEADER || data[1] !== RESP_PRESETS) {
    return null;
  }
  const presets: PresetSlot608PD[] = [];
  for (let i = 0; i < 5; i++) {
    const o = 3 + i * 7;
    presets.push({
      slot: i,
      taskId: data[o],
      chemistry: BATTERY_TYPE_MAP[data[o + 1]] ?? `Type ${data[o + 1]}`,
      cells: data[o + 2],
      voltageV: readU16LE(data, o + 3) / 1000,
      currentA: readU16LE(data, o + 5) / 1000,
    });
  }
  return presets;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}
