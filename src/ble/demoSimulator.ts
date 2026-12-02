import { composeTelemetrySample } from './isdtClient';
import {
  CMD_REALTIME,
  FRAME_HEADER,
  RESP_REALTIME,
  buildRealTimeReq,
  parse608PdRealTimeResp,
  toHex,
} from './isdtProtocol';
import type { HardwareInfo, OpcodeLogEntry, TelemetrySample } from './types';

export interface DemoCallbacks {
  onTelemetry: (sample: TelemetrySample) => void;
  onOpcode: (entry: OpcodeLogEntry) => void;
  onDeviceInfo: (deviceName: string, hwInfo: HardwareInfo) => void;
}

/**
 * Generates authentic ISDT 608PD 0x31 0xE5 RealTime binary frames for a 6S 1500mAh LiPo
 * charge cycle (CC -> CV -> Done) and decodes them through parse608PdRealTimeResp.
 */
export class IsdtDemoSimulator {
  private timer: ReturnType<typeof setInterval> | null = null;
  private speedMultiplier = 10;
  private simTimeSec = 0;
  private sessionStartMs = Date.now();
  private nextOpId = 10000;
  private callbacks: DemoCallbacks;

  private cellOffsets = [-0.024, 0.015, -0.008, 0.021, -0.014, 0.010];
  private baseIrMohm = [8.2, 9.6, 7.9, 10.4, 8.5, 9.1];
  private mahAccum = 0;
  private whAccum = 0;

  constructor(callbacks: DemoCallbacks) {
    this.callbacks = callbacks;
  }

  public setSpeed(multiplier: number): void {
    this.speedMultiplier = multiplier;
  }

  public start(sessionStartMs = Date.now()): void {
    this.stop();
    this.sessionStartMs = sessionStartMs;
    this.simTimeSec = 0;
    this.mahAccum = 0;
    this.whAccum = 0;

    this.callbacks.onDeviceInfo('ISDT 608PD (Simulated)', {
      hwVersion: '2.1',
      fwVersion: '1.8',
      serialNumber: '608PD0024001A9F0',
      rawIdAscii: null,
    });

    this.tick();
    this.timer = setInterval(() => this.tick(), 1000);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private emitOp(
    direction: OpcodeLogEntry['direction'],
    opcode: number,
    bytes: Uint8Array,
    note: string
  ): void {
    this.callbacks.onOpcode({
      id: this.nextOpId++,
      timestamp: Date.now(),
      direction,
      characteristic: 'AF01',
      opcode,
      length: bytes.length,
      note,
      hex: toHex(bytes),
    });
  }

  private tick(): void {
    const dtSim = this.speedMultiplier;
    this.simTimeSec += dtSim;

    const totalCcSec = 1350;
    const totalDoneSec = 2250;
    const t = this.simTimeSec;

    let status = 1; // Charging
    let chargeCurrentA: number;
    let avgCellV: number;

    if (t < totalCcSec) {
      const frac = t / totalCcSec;
      const curve = Math.pow(frac, 0.85);
      avgCellV = 3.78 + curve * (4.185 - 3.78);
      chargeCurrentA = 3.0 + (Math.random() - 0.5) * 0.03;
      status = 1;
    } else if (t < totalDoneSec) {
      const cvFrac = (t - totalCcSec) / (totalDoneSec - totalCcSec);
      avgCellV = 4.185 + (1 - Math.exp(-3.5 * cvFrac)) * 0.015;
      chargeCurrentA = Math.max(0.12, 3.0 * Math.exp(-3.1 * cvFrac));
      status = 1;
    } else {
      avgCellV = 4.200;
      chargeCurrentA = 0;
      status = 2; // Charge Done
    }

    const spreadFactor = Math.max(0.08, 1 - (t / totalDoneSec) * 0.92);
    const cellVoltages = this.cellOffsets.map((off) => {
      const jitter = (Math.random() - 0.5) * 0.002;
      return Math.min(4.202, Math.max(3.6, avgCellV + off * spreadFactor + jitter));
    });

    const packVoltage = cellVoltages.reduce((s, v) => s + v, 0);
    const outputPower = packVoltage * chargeCurrentA;

    const efficiency = 0.915 + (Math.random() - 0.5) * 0.006;
    const inputVoltage = 20.12 - (outputPower / 240) * 0.42 + (Math.random() - 0.5) * 0.02;
    const inputPowerW = outputPower > 0.1 ? Math.round(outputPower / efficiency) : 0;

    if (status === 1) {
      const dtHours = dtSim / 3600;
      this.mahAccum += chargeCurrentA * 1000 * dtHours;
      this.whAccum += outputPower * dtHours;
    }

    const levelPct =
      status === 2
        ? 100
        : Math.min(99, Math.max(12, Math.round(18 + (this.mahAccum / 1450) * 82)));

    // Build authentic 608PD RealTime frame: 23 header/fields + 6 * 4 cell bytes = 47 bytes
    const pkt = new Uint8Array(23 + 6 * 4);
    const view = new DataView(pkt.buffer);
    pkt[0] = FRAME_HEADER;
    pkt[1] = RESP_REALTIME;
    view.setUint16(2, Math.round(inputVoltage * 1000), true);
    view.setUint16(4, inputPowerW, true);
    pkt[6] = status;
    pkt[7] = 1; // LiPo
    view.setUint16(8, Math.round(chargeCurrentA * 1000), true);
    view.setUint16(10, Math.round(packVoltage * 1000), true);
    pkt[12] = levelPct;
    pkt[13] = 1; // balance lead connected
    view.setUint32(14, Math.round(this.simTimeSec), true);
    view.setUint32(18, Math.round(this.mahAccum), true);
    pkt[22] = 6; // 6 cells

    const warmFactor = Math.max(0.88, 1 - (t / totalDoneSec) * 0.12);
    for (let i = 0; i < 6; i++) {
      const o = 23 + i * 4;
      view.setUint16(o, Math.round(cellVoltages[i] * 1000), true);
      const irDeci = Math.round((this.baseIrMohm[i] * warmFactor + (Math.random() - 0.5) * 0.2) * 10);
      view.setUint16(o + 2, irDeci, true);
    }

    const req = buildRealTimeReq();
    this.emitOp('TX', CMD_REALTIME, req, 'RealTimeReq');

    const rt = parse608PdRealTimeResp(pkt);
    if (!rt) return;

    this.emitOp(
      'RX',
      RESP_REALTIME,
      pkt,
      `${rt.statusLabel} In:${rt.inputVoltageV.toFixed(1)}V Bat:${rt.batteryVoltageV.toFixed(2)}V ${rt.currentA.toFixed(2)}A 6S`
    );

    const sample = composeTelemetrySample(rt, this.whAccum, this.sessionStartMs);
    sample.elapsedSec = this.simTimeSec;
    this.callbacks.onTelemetry(sample);
  }
}
