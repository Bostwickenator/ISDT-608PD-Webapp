import {
  CHAR_AF01_UUID,
  CHAR_AF02_UUID,
  CMD_BIND_REQ,
  CMD_HARDWARE_INFO,
  CMD_PRESETS_GET,
  CMD_REALTIME,
  CMD_SETTINGS_GET,
  CMD_TASK_STOP,
  FRAME_HEADER,
  ISDT_COMPANY_ID,
  RESP_BIND,
  RESP_HARDWARE_INFO,
  RESP_PRESETS,
  RESP_REALTIME,
  RESP_SETTINGS,
  RESP_SETTINGS_SET_ACK,
  RESP_TASK_START_ACK,
  RESP_TASK_STOP_ACK,
  SERVICE_UUID,
  buildBindReq,
  buildHardwareInfoReq,
  buildPresetsGetReq,
  buildRawDataReq,
  buildRealTimeReq,
  buildSettingsGetReq,
  buildStopTaskReq,
  fromHex,
  parse608PdRealTimeResp,
  parseBindResp,
  parseHardwareInfoResp,
  parsePresetsResp,
  parseSettingsResp,
  toHex,
  type RealTime608PD,
} from './isdtProtocol';
import type {
  BleSettings,
  ConnectionState,
  HardwareInfo,
  OpcodeLogEntry,
  TelemetrySample,
} from './types';

const CLIENT_UUID_KEY = 'isdt608pd.clientUuid.v1';

export const DEFAULT_BLE_SETTINGS: BleSettings = {
  pollIntervalMs: 1000,
  commandGapMs: 100,
  bindStatusByte: 1,
  autoReconnect: true,
  acceptAllDevices: false,
  autoPauseWhenIdle: true,
  autoRecordTasks: true,
  keepScreenAwake: true,
  pollIr: true,
  channel: 0,
};

/**
 * Returns true when telemetry represents meaningful battery or charger activity
 * (a battery is connected on main/balance leads OR a charge/discharge task is active).
 * Returns false when the charger is in standby with no battery attached.
 */
export function isSampleActive(sample: TelemetrySample): boolean {
  const hasActiveTask =
    sample.workCategory === 'charging' ||
    sample.workCategory === 'discharging' ||
    sample.workCategory === 'storage' ||
    sample.workCategory === 'balancing' ||
    Math.abs(sample.chargingCurrent) >= 0.05;

  const hasBatteryConnected =
    sample.packVoltage >= 1.0 ||
    sample.cellCount > 0 ||
    sample.cells.some((v) => v > 0.2);

  return hasActiveTask || hasBatteryConnected;
}

export function getOrCreateClientUuid(): Uint8Array {
  try {
    const saved = localStorage.getItem(CLIENT_UUID_KEY);
    if (saved) {
      const bytes = fromHex(saved);
      if (bytes.length === 16) return bytes;
    }
  } catch {
    // ignore storage errors
  }
  const uuid = new Uint8Array(16);
  crypto.getRandomValues(uuid);
  saveClientUuid(uuid);
  return uuid;
}

export function regenerateClientUuid(): Uint8Array {
  const uuid = new Uint8Array(16);
  crypto.getRandomValues(uuid);
  saveClientUuid(uuid);
  return uuid;
}

function saveClientUuid(uuid: Uint8Array): void {
  try {
    localStorage.setItem(CLIENT_UUID_KEY, toHex(uuid));
  } catch {
    // ignore storage errors
  }
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export interface IsdtClientCallbacks {
  onStateChange: (state: ConnectionState, message?: string) => void;
  onDeviceInfo: (deviceName: string, hwInfo: HardwareInfo | null) => void;
  onTelemetry: (sample: TelemetrySample) => void;
  onOpcode: (entry: OpcodeLogEntry) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function composeTelemetrySample(
  rt: RealTime608PD,
  energyDoneWh: number,
  sessionStartMs: number,
  nowMs = Date.now()
): TelemetrySample {
  const activeCellVoltages = rt.cells.map((c) => c.voltageV).filter((v) => v > 0.2);
  const cellsSumV = activeCellVoltages.reduce((s, v) => s + v, 0);

  // Main lead shows ~0.25V noise when no pack is attached; fall back to balance-lead sum
  // if only the balance connector is plugged in, or 0V when nothing is connected.
  let packVoltage = rt.batteryVoltageV;
  if (packVoltage < 0.6 && rt.currentA === 0) {
    packVoltage = activeCellVoltages.length > 0 ? cellsSumV : 0;
  }

  const isDischarging = rt.workCategory === 'discharging';
  const chargingCurrent = isDischarging && rt.currentA > 0 ? -rt.currentA : rt.currentA;
  const outputPower = packVoltage * Math.abs(chargingCurrent);
  const inputVoltage = rt.inputVoltageV;
  const inputPower = rt.inputPowerW;
  const inputCurrent = inputVoltage > 0.5 && inputPower > 0 ? inputPower / inputVoltage : 0;
  const efficiencyPct =
    !isDischarging && inputPower > 0.5 && outputPower > 0.1
      ? Math.min(100, (outputPower / inputPower) * 100)
      : null;

  const cellCount = rt.cells.length;
  const displaySlots = Math.max(6, cellCount);
  const cells = Array.from({ length: displaySlots }, (_, i) => rt.cells[i]?.voltageV ?? 0);

  const minCellV = activeCellVoltages.length > 0 ? Math.min(...activeCellVoltages) : 0;
  const maxCellV = activeCellVoltages.length > 0 ? Math.max(...activeCellVoltages) : 0;
  const cellDeltaMv =
    activeCellVoltages.length >= 2 ? Math.round((maxCellV - minCellV) * 1000) : 0;

  const cellIrMohm = Array.from(
    { length: displaySlots },
    (_, i) => rt.cells[i]?.resistanceMohm ?? null
  );
  const validIr = cellIrMohm.filter((v): v is number => v !== null);
  const totalIrMohm =
    validIr.length > 0
      ? Math.round(validIr.reduce((sum, v) => sum + v, 0) * 10) / 10
      : null;

  return {
    timestamp: nowMs,
    elapsedSec: Math.max(0, (nowMs - sessionStartMs) / 1000),
    packVoltage,
    chargingCurrent,
    outputPower,
    inputVoltage,
    inputCurrent,
    inputPower,
    efficiencyPct,
    capacityPct: rt.levelPercent,
    capacityDoneMah: rt.capacityMah,
    energyDoneWh,
    workPeriodMs: rt.elapsedSecs * 1000,
    workState: rt.status,
    workStateLabel: rt.statusLabel,
    workCategory: rt.workCategory,
    batteryType: rt.chemistryLabel,
    cellCount,
    fullChargedVolt: 0,
    targetCurrentA: 0,
    cells,
    cellDeltaMv,
    minCellV,
    maxCellV,
    cellIrMohm,
    totalIrMohm,
    errorCode: 0,
  };
}

export class IsdtBleClient {
  private device: BluetoothDevice | null = null;
  private server: BluetoothRemoteGATTServer | null = null;
  private charAF01: BluetoothRemoteGATTCharacteristic | null = null;
  private charAF02: BluetoothRemoteGATTCharacteristic | null = null;

  private settings: BleSettings;
  private callbacks: IsdtClientCallbacks;
  private clientUuid: Uint8Array;

  private state: ConnectionState = 'disconnected';
  private userDisconnected = false;
  private pollingActive = false;
  private pollLoopPromise: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;

  private lastRxTime = 0;
  private sessionStartMs = Date.now();
  private hwInfo: HardwareInfo | null = null;
  private nextOpcodeId = 1;

  // Live energy integrator (608PD reports mAh + V + A but not Wh)
  private energyWhAccum = 0;
  private lastSampleTs: number | null = null;
  private lastCapacityMah = 0;

  private af02Waiter: ((data: Uint8Array) => void) | null = null;
  private af01ResponseResolve: (() => void) | null = null;

  private boundOnAF01Notify = this.handleAF01Notify.bind(this);
  private boundOnAF02Notify = this.handleAF02Notify.bind(this);
  private boundOnDisconnected = this.handleDisconnected.bind(this);

  constructor(callbacks: IsdtClientCallbacks, settings: BleSettings = DEFAULT_BLE_SETTINGS) {
    this.callbacks = callbacks;
    this.settings = { ...settings };
    this.clientUuid = getOrCreateClientUuid();
  }

  public updateSettings(next: BleSettings): void {
    this.settings = { ...next };
  }

  public getClientUuidHex(): string {
    return toHex(this.clientUuid);
  }

  public resetClientUuid(): string {
    this.clientUuid = regenerateClientUuid();
    this.logOp('SYS', 'BLE', 0x00, 16, 'New Client UUID', toHex(this.clientUuid));
    return toHex(this.clientUuid);
  }

  public setSessionStart(ts: number): void {
    this.sessionStartMs = ts;
    this.energyWhAccum = 0;
    this.lastSampleTs = null;
    this.lastCapacityMah = 0;
  }

  public getState(): ConnectionState {
    return this.state;
  }

  private setState(state: ConnectionState, message?: string): void {
    this.state = state;
    this.callbacks.onStateChange(state, message);
  }

  private logOp(
    direction: OpcodeLogEntry['direction'],
    characteristic: OpcodeLogEntry['characteristic'],
    opcode: number,
    length: number,
    note: string,
    hex: string
  ): void {
    this.callbacks.onOpcode({
      id: this.nextOpcodeId++,
      timestamp: Date.now(),
      direction,
      characteristic,
      opcode,
      length,
      note,
      hex,
    });
  }

  public async connect(): Promise<void> {
    if (!isWebBluetoothSupported()) {
      throw new Error(
        'Web Bluetooth is not supported in this browser. Use Chrome, Edge, or Opera on desktop/Android (or Bluefy on iOS).'
      );
    }

    this.userDisconnected = false;
    this.clearReconnectTimer();
    this.setState('connecting', 'Selecting ISDT 608PD...');

    try {
      const options: RequestDeviceOptions = this.settings.acceptAllDevices
        ? {
            acceptAllDevices: true,
            optionalServices: [SERVICE_UUID],
          }
        : {
            filters: [
              { services: [SERVICE_UUID] },
              { manufacturerData: [{ companyIdentifier: ISDT_COMPANY_ID }] },
              { namePrefix: 'ISDT' },
              { namePrefix: '608PD' },
            ],
            optionalServices: [SERVICE_UUID],
          };

      const device = await navigator.bluetooth.requestDevice(options);

      if (this.device && this.device !== device) {
        this.device.removeEventListener('gattserverdisconnected', this.boundOnDisconnected);
      }

      this.device = device;
      this.device.addEventListener('gattserverdisconnected', this.boundOnDisconnected);
      this.hwInfo = null;
      this.reconnectAttempts = 0;

      await this.establishGattSession();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('cancel')) {
        this.setState('disconnected', 'Device selection cancelled');
      } else {
        this.logOp('SYS', 'BLE', 0x00, 0, `Connect err: ${msg.slice(0, 40)}`, '');
        this.setState('disconnected', msg);
      }
      throw err;
    }
  }

  public async disconnect(): Promise<void> {
    this.userDisconnected = true;
    this.clearReconnectTimer();
    await this.stopPolling();
    await this.cleanupGatt();
    this.setState('disconnected', 'Disconnected');
    this.logOp('SYS', 'BLE', 0x00, 0, 'Disconnected by user', '');
  }

  public async querySettings(): Promise<void> {
    if (!this.charAF01 || this.state !== 'connected') throw new Error('Charger is not connected');
    const pkt = buildSettingsGetReq();
    await this.writeChar(this.charAF01, pkt);
    this.logOp('TX', 'AF01', CMD_SETTINGS_GET, pkt.length, 'SettingsGet', toHex(pkt));
  }

  public async queryPresets(): Promise<void> {
    if (!this.charAF01 || this.state !== 'connected') throw new Error('Charger is not connected');
    const pkt = buildPresetsGetReq();
    await this.writeChar(this.charAF01, pkt);
    this.logOp('TX', 'AF01', CMD_PRESETS_GET, pkt.length, 'PresetsGet', toHex(pkt));
  }

  public async stopTask(): Promise<void> {
    if (!this.charAF01 || this.state !== 'connected') throw new Error('Charger is not connected');
    const pkt = buildStopTaskReq();
    await this.writeChar(this.charAF01, pkt);
    this.logOp('TX', 'AF01', CMD_TASK_STOP, pkt.length, 'StopTask', toHex(pkt));
  }

  public async sendRawCommand(cmd: number, payload: number[] = []): Promise<void> {
    if (!this.charAF01 || this.state !== 'connected') {
      throw new Error('Charger is not connected');
    }
    const pkt = buildRawDataReq(cmd, payload);
    await this.writeChar(this.charAF01, pkt);
    this.logOp('TX', 'AF01', cmd, pkt.length, `RAW 0x${cmd.toString(16).toUpperCase()}`, toHex(pkt));
  }

  private async establishGattSession(): Promise<void> {
    if (!this.device?.gatt) {
      throw new Error('Selected BLE device has no GATT server');
    }

    const deviceName = this.device.name || 'ISDT 608PD';
    this.setState('connecting', `Connecting to ${deviceName}...`);
    this.logOp('SYS', 'BLE', 0x00, 0, `GATT connect (${deviceName})`, '');

    this.server = await this.device.gatt.connect();
    await sleep(300);

    const service = await this.server.getPrimaryService(SERVICE_UUID);
    this.charAF01 = await service.getCharacteristic(CHAR_AF01_UUID);
    this.charAF02 = await service.getCharacteristic(CHAR_AF02_UUID);

    // Subscribe in the same order as the official ISDT Link app: AF01 first, then AF02
    await this.charAF01.startNotifications();
    this.charAF01.addEventListener('characteristicvaluechanged', this.boundOnAF01Notify);

    try {
      await this.charAF02.startNotifications();
      this.charAF02.addEventListener('characteristicvaluechanged', this.boundOnAF02Notify);
    } catch {
      // Proceed even if platform rejects AF02 notify
    }
    await sleep(150);

    await this.performBindHandshake();

    if (!this.hwInfo) {
      await this.queryHardwareInfo();
    }

    this.callbacks.onDeviceInfo(deviceName, this.hwInfo);
    this.lastRxTime = Date.now();
    this.reconnectAttempts = 0;
    this.setState('connected', `Connected to ${deviceName}`);

    this.startPolling();
  }

  private async performBindHandshake(): Promise<void> {
    if (!this.charAF02) return;

    const bindPkt = buildBindReq(this.clientUuid, this.settings.bindStatusByte);
    const deadline = Date.now() + 18000;
    let promptedUser = false;

    while (Date.now() < deadline && this.server?.connected) {
      this.logOp(
        'TX',
        'AF02',
        CMD_BIND_REQ,
        bindPkt.length,
        `BindReq (status=${this.settings.bindStatusByte})`,
        toHex(bindPkt)
      );

      const result = await new Promise<'ok' | 'pending' | 'rejected' | 'timeout'>((resolve) => {
        const timer = setTimeout(() => {
          this.af02Waiter = null;
          resolve('timeout');
        }, 1200);

        this.af02Waiter = (data: Uint8Array) => {
          const resp = parseBindResp(data);
          if (!resp) return;
          clearTimeout(timer);
          this.af02Waiter = null;
          if (resp.status === 'ok') {
            this.logOp('RX', 'AF02', RESP_BIND, data.length, 'Bind OK', toHex(data));
            resolve('ok');
          } else if (resp.status === 'pending') {
            this.logOp('RX', 'AF02', RESP_BIND, data.length, 'Bind Pending (press button on 608PD)', toHex(data));
            resolve('pending');
          } else {
            this.logOp('RX', 'AF02', RESP_BIND, data.length, `Bind Rejected (${resp.code})`, toHex(data));
            resolve('rejected');
          }
        };

        this.writeChar(this.charAF02!, bindPkt).catch(() => {
          clearTimeout(timer);
          this.af02Waiter = null;
          resolve('timeout');
        });
      });

      if (result === 'ok') return;
      if (result === 'rejected') {
        // Retry once with pairing=1 if we tried status=0
        if (this.settings.bindStatusByte === 0) {
          this.logOp('SYS', 'AF02', CMD_BIND_REQ, 0, 'Retrying bind with status=1', '');
          bindPkt[18] = 1;
        } else {
          return;
        }
      }
      if (result === 'pending' && !promptedUser) {
        promptedUser = true;
        this.setState('pairing', 'Press any button on your ISDT 608PD to confirm pairing...');
      }
      if (result === 'timeout' && !promptedUser) {
        // Firmware might not send BindResp; proceed cleanly to polling
        this.logOp('SYS', 'AF02', RESP_BIND, 0, 'No BindResp (continuing)', '');
        return;
      }
      await sleep(500);
    }
  }

  private async queryHardwareInfo(): Promise<void> {
    if (!this.charAF02) return;

    try {
      const req = buildHardwareInfoReq();
      this.logOp('TX', 'AF02', CMD_HARDWARE_INFO, req.length, 'HardwareInfoReq', toHex(req));

      const hwDone = new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.af02Waiter = null;
          resolve();
        }, 1800);

        this.af02Waiter = (data: Uint8Array) => {
          const parsed = parseHardwareInfoResp(data);
          if (parsed) {
            clearTimeout(timer);
            this.af02Waiter = null;
            this.hwInfo = parsed;
            this.logOp(
              'RX',
              'AF02',
              RESP_HARDWARE_INFO,
              data.length,
              `HW ${parsed.hwVersion} / FW ${parsed.fwVersion}`,
              toHex(data)
            );
            resolve();
          }
        };
      });

      await this.writeChar(this.charAF02, req);
      await hwDone;
    } catch {
      // Optional
    }
  }

  private async writeChar(
    char: BluetoothRemoteGATTCharacteristic,
    data: Uint8Array
  ): Promise<void> {
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
    // Official ISDT Link app uses writeWithoutResponse on AF01 & AF02
    if (
      char.properties.writeWithoutResponse &&
      typeof char.writeValueWithoutResponse === 'function'
    ) {
      await char.writeValueWithoutResponse(buffer);
    } else if (typeof char.writeValueWithResponse === 'function' && char.properties.write) {
      await char.writeValueWithResponse(buffer);
    } else {
      await char.writeValue(buffer);
    }
  }

  private handleAF02Notify(event: Event): void {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    if (!target.value) return;
    const bytes = new Uint8Array(
      target.value.buffer,
      target.value.byteOffset,
      target.value.byteLength
    );
    const copy = new Uint8Array(bytes);
    if (this.af02Waiter) {
      this.af02Waiter(copy);
    } else {
      this.logOp('RX', 'AF02', copy[0] ?? 0, copy.length, 'AF02 notify', toHex(copy));
    }
  }

  private handleAF01Notify(event: Event): void {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    if (!target.value) return;
    const bytes = new Uint8Array(
      target.value.buffer,
      target.value.byteOffset,
      target.value.byteLength
    );
    const copy = new Uint8Array(bytes);
    const now = Date.now();
    this.lastRxTime = now;

    if (this.af01ResponseResolve) {
      const resolve = this.af01ResponseResolve;
      this.af01ResponseResolve = null;
      resolve();
    }

    if (copy.length < 2 || copy[0] !== FRAME_HEADER) {
      this.logOp('RX', 'AF01', copy[0] ?? 0xff, copy.length, 'Unknown frame', toHex(copy));
      return;
    }

    const cmd = copy[1];

    if (cmd === RESP_REALTIME) {
      const rt = parse608PdRealTimeResp(copy);
      if (rt) {
        // Integrate Wh while actively charging/discharging
        if (rt.capacityMah < this.lastCapacityMah) {
          this.energyWhAccum = 0;
        }
        this.lastCapacityMah = rt.capacityMah;

        const activePowerW = rt.batteryVoltageV * rt.currentA;
        if (this.lastSampleTs != null && (rt.status === 1 || rt.status === 3)) {
          const dtHours = Math.max(0, Math.min(30, (now - this.lastSampleTs) / 1000)) / 3600;
          this.energyWhAccum += activePowerW * dtHours;
        }
        this.lastSampleTs = now;

        const cellNote = rt.cells.length > 0 ? ` ${rt.cells.length}S` : '';
        const signedA =
          rt.workCategory === 'discharging' && rt.currentA > 0 ? -rt.currentA : rt.currentA;
        this.logOp(
          'RX',
          'AF01',
          cmd,
          copy.length,
          `${rt.statusLabel} In:${rt.inputVoltageV.toFixed(1)}V Bat:${rt.batteryVoltageV.toFixed(2)}V ${signedA.toFixed(2)}A${cellNote}`,
          toHex(copy)
        );

        const sample = composeTelemetrySample(rt, this.energyWhAccum, this.sessionStartMs, now);
        this.callbacks.onTelemetry(sample);
      } else {
        this.logOp('RX', 'AF01', cmd, copy.length, 'Truncated RealTime frame', toHex(copy));
      }
    } else if (cmd === RESP_SETTINGS) {
      const s = parseSettingsResp(copy);
      this.logOp(
        'RX',
        'AF01',
        cmd,
        copy.length,
        s ? `Settings brightness=${s.brightness} swB=${s.switchB}` : 'Settings',
        toHex(copy)
      );
    } else if (cmd === RESP_PRESETS) {
      const presets = parsePresetsResp(copy);
      const activeCount = presets ? presets.filter((p) => p.taskId !== 0).length : 0;
      this.logOp('RX', 'AF01', cmd, copy.length, `Presets (${activeCount}/5 active)`, toHex(copy));
    } else if (cmd === RESP_TASK_STOP_ACK) {
      this.logOp('RX', 'AF01', cmd, copy.length, `StopAck ${copy[2] === 0 ? 'OK' : 'ERR'}`, toHex(copy));
    } else if (cmd === RESP_TASK_START_ACK) {
      this.logOp('RX', 'AF01', cmd, copy.length, `TaskAck ${copy[2] === 0 ? 'OK' : 'ERR'}`, toHex(copy));
    } else if (cmd === RESP_SETTINGS_SET_ACK) {
      this.logOp('RX', 'AF01', cmd, copy.length, `SettingsAck ${copy[2] === 0 ? 'OK' : 'ERR'}`, toHex(copy));
    } else {
      this.logOp('RX', 'AF01', cmd, copy.length, `RX 0x${cmd.toString(16).toUpperCase()}`, toHex(copy));
    }
  }

  private async sendAndAwaitResponse(pkt: Uint8Array, opcode: number, label: string): Promise<void> {
    if (!this.charAF01 || !this.pollingActive) return;

    const waiter = new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (this.af01ResponseResolve === done) {
          this.af01ResponseResolve = null;
        }
        resolve();
      }, 900);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      this.af01ResponseResolve = done;
    });

    await this.writeChar(this.charAF01, pkt);
    this.logOp('TX', 'AF01', opcode, pkt.length, label, toHex(pkt));
    await waiter;
  }

  private startPolling(): void {
    if (this.pollingActive) return;
    this.pollingActive = true;
    this.pollLoopPromise = this.runPollLoop();
  }

  private async stopPolling(): Promise<void> {
    this.pollingActive = false;
    if (this.af01ResponseResolve) {
      this.af01ResponseResolve();
      this.af01ResponseResolve = null;
    }
    if (this.pollLoopPromise) {
      try {
        await this.pollLoopPromise;
      } catch {
        // ignore
      }
      this.pollLoopPromise = null;
    }
  }

  private async runPollLoop(): Promise<void> {
    while (this.pollingActive && this.server?.connected && this.charAF01) {
      const cycleStart = Date.now();

      try {
        // ISDT 608PD returns ALL telemetry (input, pack, state, cells, IR) in one 0xE4 -> 0xE5 frame!
        await this.sendAndAwaitResponse(buildRealTimeReq(), CMD_REALTIME, 'RealTimeReq');

        if (Date.now() - this.lastRxTime > 12000) {
          this.logOp('SYS', 'BLE', 0x00, 0, 'Telemetry timeout (12s)', '');
          this.server?.disconnect();
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logOp('SYS', 'BLE', 0x00, 0, `Poll err: ${msg.slice(0, 36)}`, '');
        if (!this.server?.connected) break;
      }

      const elapsed = Date.now() - cycleStart;
      const waitMs = Math.max(150, this.settings.pollIntervalMs - elapsed);
      await sleep(waitMs);
    }

    this.pollingActive = false;
  }

  private handleDisconnected(): void {
    this.pollingActive = false;
    this.charAF01 = null;
    this.charAF02 = null;

    if (this.userDisconnected) {
      return;
    }

    this.logOp('SYS', 'BLE', 0x00, 0, 'BLE link dropped', '');

    if (this.settings.autoReconnect && this.device) {
      this.scheduleReconnect();
    } else {
      this.setState('disconnected', 'Charger disconnected');
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    this.reconnectAttempts++;
    const delayMs = Math.min(10000, 2000 + this.reconnectAttempts * 1500);
    this.setState(
      'reconnecting',
      `Link dropped — reconnecting in ${(delayMs / 1000).toFixed(1)}s (attempt ${this.reconnectAttempts})...`
    );

    this.reconnectTimer = setTimeout(async () => {
      if (this.userDisconnected || !this.device) return;
      try {
        await this.establishGattSession();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logOp('SYS', 'BLE', 0x00, 0, `Reconnect failed: ${msg.slice(0, 32)}`, '');
        if (!this.userDisconnected && this.settings.autoReconnect) {
          this.scheduleReconnect();
        } else {
          this.setState('disconnected', 'Reconnect failed');
        }
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async cleanupGatt(): Promise<void> {
    if (this.charAF01) {
      try {
        this.charAF01.removeEventListener('characteristicvaluechanged', this.boundOnAF01Notify);
        await this.charAF01.stopNotifications();
      } catch {
        // ignore
      }
    }
    if (this.charAF02) {
      try {
        this.charAF02.removeEventListener('characteristicvaluechanged', this.boundOnAF02Notify);
        await this.charAF02.stopNotifications();
      } catch {
        // ignore
      }
    }
    if (this.server?.connected) {
      try {
        this.server.disconnect();
      } catch {
        // ignore
      }
    }
    this.charAF01 = null;
    this.charAF02 = null;
    this.server = null;
  }
}
