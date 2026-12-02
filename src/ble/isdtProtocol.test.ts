import { describe, expect, it } from 'vitest';
import { composeTelemetrySample, isSampleActive } from './isdtClient';
import { computeSessionSummary } from '../store/sessionStore';
import {
  buildBindReq,
  buildPresetsGetReq,
  buildRealTimeReq,
  buildSettingsGetReq,
  buildStopTaskReq,
  fromHex,
  parse608PdRealTimeResp,
  parseBindResp,
  parseHardwareInfoResp,
  parsePresetsResp,
  parseSettingsResp,
} from './isdtProtocol';

describe('ISDT 608PD BLE protocol', () => {
  it('builds valid 608PD request frames', () => {
    const uuid = fromHex('99 45 6a 7c 65 e2 45 8e 83 b9 ac 31 33 56 61 fa');
    const bind = buildBindReq(uuid, 1);
    expect(bind.length).toBe(19);
    expect(bind[0]).toBe(0x18);
    expect(bind[17]).toBe(0x00);
    expect(bind[18]).toBe(0x01);

    expect(Array.from(buildRealTimeReq())).toEqual([0x12, 0xe4]);
    expect(Array.from(buildStopTaskReq())).toEqual([0x12, 0xe6]);
    expect(Array.from(buildSettingsGetReq())).toEqual([0x12, 0x9e]);
    expect(Array.from(buildPresetsGetReq())).toEqual([0x12, 0xec]);
  });

  it('parses BindResp ok, pending, and rejected states', () => {
    expect(parseBindResp(fromHex('19 00'))).toEqual({ status: 'ok', code: 0 });
    expect(parseBindResp(fromHex('19 01'))).toEqual({ status: 'pending', code: 1 });
    expect(parseBindResp(fromHex('19 07'))).toEqual({ status: 'rejected', code: 7 });
  });

  it('parses HardwareInfoResp frame', () => {
    const hw = parseHardwareInfoResp(fromHex('e1 01 02 03 04 88 77 66 55 44 33 22 11'));
    expect(hw).toEqual({
      hwVersion: '1.2',
      fwVersion: '3.4',
      serialNumber: '1122334455667788',
      rawIdAscii: null,
    });
  });

  it('decodes standby frame at 20.1V input with 0A / no balance lead', () => {
    // 20100 mV = 0x4E84 -> LE 84 4E; inputW = 0; status = 0 (Standby); chem = 1 (LiPo); 0 mA; 250 mV noise
    const buf = new Uint8Array(22);
    const v = new DataView(buf.buffer);
    buf[0] = 0x31;
    buf[1] = 0xe5;
    v.setUint16(2, 20100, true);
    v.setUint16(4, 0, true);
    buf[6] = 0; // Standby
    buf[7] = 1; // LiPo
    v.setUint16(8, 0, true);
    v.setUint16(10, 250, true);
    buf[12] = 0;
    buf[13] = 0; // no balance lead
    v.setUint32(14, 0, true);
    v.setUint32(18, 0, true);

    const rt = parse608PdRealTimeResp(buf);
    expect(rt).not.toBeNull();
    expect(rt!.inputVoltageV).toBeCloseTo(20.1, 3);
    expect(rt!.inputPowerW).toBe(0);
    expect(rt!.statusLabel).toBe('Standby');
    expect(rt!.workCategory).toBe('idle');
    expect(rt!.chemistryLabel).toBe('LiPo');
    expect(rt!.currentA).toBe(0);
    expect(rt!.cells).toEqual([]);
  });

  it('decodes real 608PD 4S hardware capture (standby with balance lead + IR)', () => {
    // Verified fixture from real ISDT 608PD hardware: 20.286V input, 0W, 4S cells + IR
    const cells: [number, number][] = [
      [3782, 176],
      [3798, 173],
      [3787, 181],
      [3819, 171],
    ];
    const buf = new Uint8Array(23 + cells.length * 4);
    const v = new DataView(buf.buffer);
    buf[0] = 0x31;
    buf[1] = 0xe5;
    v.setUint16(2, 20286, true);
    v.setUint16(4, 0, true);
    buf[6] = 0; // Standby
    buf[7] = 1; // LiPo
    v.setUint16(8, 0, true);
    v.setUint16(10, 257, true);
    buf[12] = 28;
    buf[13] = 1; // balance lead connected
    v.setUint32(14, 1131, true);
    v.setUint32(18, 165, true);
    buf[22] = 4;
    cells.forEach(([mv, ir], idx) => {
      v.setUint16(23 + idx * 4, mv, true);
      v.setUint16(23 + idx * 4 + 2, ir, true);
    });

    const rt = parse608PdRealTimeResp(buf);
    expect(rt).not.toBeNull();
    expect(rt!.inputVoltageV).toBeCloseTo(20.286, 3);
    expect(rt!.inputPowerW).toBe(0);
    expect(rt!.levelPercent).toBe(28);
    expect(rt!.elapsedSecs).toBe(1131);
    expect(rt!.capacityMah).toBe(165);
    expect(rt!.cells.length).toBe(4);
    expect(rt!.cells[0]).toEqual({
      voltageMv: 3782,
      voltageV: 3.782,
      resistanceDeciMohm: 176,
      resistanceMohm: 17.6,
    });
    expect(rt!.cells[3].voltageV).toBeCloseTo(3.819, 3);
    expect(rt!.cells[3].resistanceMohm).toBeCloseTo(17.1, 1);
  });

  it('decodes active charging 608PD frame with IR=0 during charge', () => {
    const buf = new Uint8Array(23 + 2 * 4);
    const v = new DataView(buf.buffer);
    buf[0] = 0x31;
    buf[1] = 0xe5;
    v.setUint16(2, 20000, true);
    v.setUint16(4, 65, true);
    buf[6] = 1; // Charging
    buf[7] = 1; // LiPo
    v.setUint16(8, 2000, true);
    v.setUint16(10, 8400, true);
    buf[12] = 42;
    buf[13] = 1;
    v.setUint32(14, 3725, true);
    v.setUint32(18, 1234, true);
    buf[22] = 2;
    v.setUint16(23, 4200, true);
    v.setUint16(25, 0, true);
    v.setUint16(27, 4199, true);
    v.setUint16(29, 0, true);

    const rt = parse608PdRealTimeResp(buf);
    expect(rt).not.toBeNull();
    expect(rt!.statusLabel).toBe('Charging');
    expect(rt!.workCategory).toBe('charging');
    expect(rt!.currentA).toBeCloseTo(2.0, 3);
    expect(rt!.batteryVoltageV).toBeCloseTo(8.4, 3);
    expect(rt!.cells[0].resistanceMohm).toBeNull();
    expect(rt!.cells[1].voltageV).toBeCloseTo(4.199, 3);
  });

  it('parses settings and presets responses', () => {
    const settings = parseSettingsResp(fromHex('31 9f 01 02 05 00 05 00'));
    expect(settings).toEqual({ switchB: true, brightness: 2, paramA: 5, paramB: 5 });

    const p = new Uint8Array(3 + 5 * 7);
    const pv = new DataView(p.buffer);
    p[0] = 0x31;
    p[1] = 0xed;
    p[2] = 0;
    for (let i = 0; i < 5; i++) {
      const o = 3 + i * 7;
      p[o] = 1;
      p[o + 1] = 1; // LiPo
      p[o + 2] = 6 - i;
      pv.setUint16(o + 3, 4200, true);
      pv.setUint16(o + 5, 500 * (i + 1), true);
    }
    const presets = parsePresetsResp(p);
    expect(presets).not.toBeNull();
    expect(presets![2]).toEqual({
      slot: 2,
      taskId: 1,
      chemistry: 'LiPo',
      cells: 4,
      voltageV: 4.2,
      currentA: 1.5,
    });
  });

  it('auto-pause activity check distinguishes idle no-battery vs connected/charging', () => {
    const idleNoBatt = composeTelemetrySample(
      {
        inputVoltageV: 20.1,
        inputVoltageMv: 20100,
        inputPowerW: 0,
        status: 0,
        statusLabel: 'Standby',
        workCategory: 'idle',
        chemistryCode: 1,
        chemistryLabel: 'LiPo',
        currentA: 0,
        currentMa: 0,
        batteryVoltageV: 0.25,
        batteryVoltageMv: 250,
        levelPercent: 0,
        balancePort: 0,
        elapsedSecs: 0,
        capacityMah: 0,
        cells: [],
      },
      0,
      0,
      1000
    );
    expect(isSampleActive(idleNoBatt)).toBe(false);

    const standbyWithPack = composeTelemetrySample(
      {
        inputVoltageV: 20.1,
        inputVoltageMv: 20100,
        inputPowerW: 0,
        status: 0,
        statusLabel: 'Standby',
        workCategory: 'idle',
        chemistryCode: 1,
        chemistryLabel: 'LiPo',
        currentA: 0,
        currentMa: 0,
        batteryVoltageV: 15.2,
        batteryVoltageMv: 15200,
        levelPercent: 30,
        balancePort: 1,
        elapsedSecs: 0,
        capacityMah: 0,
        cells: [
          { voltageV: 3.8, voltageMv: 3800, resistanceMohm: 12.0, resistanceDeciMohm: 120 },
        ],
      },
      0,
      0,
      2000
    );
    expect(isSampleActive(standbyWithPack)).toBe(true);
  });

  it('signs current negative in discharging mode and preserves peak sign in summary', () => {
    const discharging = composeTelemetrySample(
      {
        inputVoltageV: 20.1,
        inputVoltageMv: 20100,
        inputPowerW: 0,
        status: 3,
        statusLabel: 'Discharging',
        workCategory: 'discharging',
        chemistryCode: 1,
        chemistryLabel: 'LiPo',
        currentA: 1.5,
        currentMa: 1500,
        batteryVoltageV: 15.2,
        batteryVoltageMv: 15200,
        levelPercent: 60,
        balancePort: 1,
        elapsedSecs: 120,
        capacityMah: 50,
        cells: [
          { voltageV: 3.8, voltageMv: 3800, resistanceMohm: null, resistanceDeciMohm: 0 },
        ],
      },
      0.76,
      0,
      5000
    );

    expect(discharging.chargingCurrent).toBe(-1.5);
    expect(discharging.outputPower).toBeCloseTo(22.8, 2);
    expect(discharging.efficiencyPct).toBeNull();
    expect(isSampleActive(discharging)).toBe(true);

    const summary = computeSessionSummary([discharging]);
    expect(summary.peakCurrentA).toBe(-1.5);
    expect(summary.peakPowerW).toBeCloseTo(22.8, 2);
  });
});
