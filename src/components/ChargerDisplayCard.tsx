import { AlertTriangle, Clock, Flame, Gauge, PlugZap, Zap } from 'lucide-react';
import { formatDuration } from '../ble/isdtProtocol';
import type { ChargeEtaEstimate } from '../ble/telemetryMath';
import type { TelemetrySample } from '../ble/types';

interface Props {
  sample: TelemetrySample | null;
  eta?: ChargeEtaEstimate | null;
}

function formatShortRemaining(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const hrs = Math.floor(s / 3600);
  const mins = Math.round((s % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function ChargerDisplayCard({ sample, eta }: Props) {
  const isStandby = !sample || sample.workCategory === 'idle';
  const isDischarging =
    sample != null &&
    (sample.workCategory === 'discharging' || sample.chargingCurrent < 0);
  const isDischargeMode =
    isDischarging || (sample != null && sample.workState === 4);
  const chem = sample?.batteryType ?? 'LiPo';
  const cellLabel = sample && sample.cellCount > 0 ? `${sample.cellCount}S` : '--S';
  const packV = sample ? sample.packVoltage.toFixed(2) : '--.--';
  const currA = sample ? sample.chargingCurrent.toFixed(2) : '--.--';
  const outW = sample ? sample.outputPower.toFixed(1) : '--.-';
  const inV = sample ? sample.inputVoltage.toFixed(2) : '--.--';
  const inW = sample ? sample.inputPower.toFixed(0) : '--';
  const inSub =
    sample && sample.inputPower > 0
      ? `${sample.inputCurrent.toFixed(2)} A · ${inW} W`
      : `${inW} W`;
  const capMah = sample ? sample.capacityDoneMah.toLocaleString() : '0';
  const capAh = sample ? (sample.capacityDoneMah / 1000).toFixed(2) : '0.00';
  const energyWh = sample ? sample.energyDoneWh.toFixed(2) : '0.00';
  const soc = sample ? Math.min(100, Math.max(0, sample.capacityPct)) : 0;
  const eff = sample?.efficiencyPct != null ? `${sample.efficiencyPct.toFixed(1)}%` : '--';
  const totalIr = sample?.totalIrMohm != null ? `${sample.totalIrMohm.toFixed(1)} mΩ` : '--';
  const elapsed = sample
    ? formatDuration(sample.workPeriodMs > 0 ? sample.workPeriodMs / 1000 : sample.elapsedSec)
    : '00:00:00';
  const stateLabel = sample?.workStateLabel ?? 'Standby';
  const category = sample?.workCategory ?? 'idle';

  const etaClock =
    eta != null
      ? new Date(eta.etaTimestamp).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
        })
      : null;

  return (
    <section className="isdt-screen" aria-label="ISDT 608PD Status Display">
      <div className="isdt-row-top">
        <div className="isdt-pack-id">
          <span
            className="chem-pill mono"
            title={isStandby ? 'Last-used chemistry (standby)' : 'Active battery chemistry'}
          >
            {chem}
          </span>
          <span className="cells-pill mono">{cellLabel}</span>
          {isStandby && sample && (
            <span className="hw-badge">Last task values in standby</span>
          )}
        </div>
        <span className={`state-pill ${category}`}>{stateLabel}</span>
      </div>

      {sample && sample.errorCode !== 0 && (
        <div className="banner banner-error">
          <div className="banner-left">
            <AlertTriangle size={16} />
            <span className="mono">
              Charger Fault Code: 0x
              {sample.errorCode.toString(16).toUpperCase().padStart(4, '0')}
            </span>
          </div>
        </div>
      )}

      <div className="isdt-main-metrics">
        <div className="big-metric">
          <span className="big-metric-label">Pack Voltage</span>
          <div className="big-metric-val mono c-white">
            {packV}
            <span className="big-metric-unit">V</span>
          </div>
        </div>

        <div className="big-metric">
          <span className="big-metric-label">
            {isDischargeMode ? 'Discharge Current' : 'Charge Current'}
          </span>
          <div className={`big-metric-val mono ${isDischarging ? 'c-indigo' : 'c-orange'}`}>
            {currA}
            <span className="big-metric-unit">A</span>
          </div>
        </div>

        <div className="big-metric">
          <span className="big-metric-label">
            {isDischargeMode ? 'Discharged Capacity' : 'Charged Capacity'}
          </span>
          <div className="big-metric-val mono c-cyan">
            {capAh}
            <span className="big-metric-unit">Ah</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }} className="mono">
            {capMah} mAh · {energyWh} Wh
          </span>
        </div>

        <div className="big-metric">
          <span className="big-metric-label">Output Power</span>
          <div className="big-metric-val mono c-orange">
            {outW}
            <span className="big-metric-unit">W</span>
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }} className="mono">
            Eff {eff}
          </span>
        </div>
      </div>

      <div className="soc-wrap">
        <div className="soc-head">
          <span>Battery Level (Balance Lead)</span>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
            {eta && (
              <span
                className="mono"
                style={{ fontSize: 11.5, color: 'var(--isdt-green)' }}
                title={`Estimated from ${eta.source === 'configured' ? 'pack rated capacity' : 'observed SoC/mAh rate'} (${eta.effectiveCapacityMah} mAh, ${eta.phase.toUpperCase()} model)`}
              >
                ~{formatShortRemaining(eta.remainingSec)} left · {etaClock}
              </span>
            )}
            <span className="mono c-cyan" style={{ fontWeight: 700 }}>
              {soc}%
            </span>
          </div>
        </div>
        <div className="soc-track">
          <div className="soc-fill" style={{ width: `${soc}%` }} />
        </div>
      </div>

      <div className="sub-metrics">
        <div className="sub-metric">
          <div className="sub-metric-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <PlugZap size={12} /> Input Supply
          </div>
          <div className="sub-metric-val mono c-orange">{inV} V</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }} className="mono">
            {inSub}
          </div>
        </div>

        <div className="sub-metric">
          <div className="sub-metric-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Flame size={12} /> Energy (Est.)
          </div>
          <div className="sub-metric-val mono c-pink">{energyWh} Wh</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }} className="mono">
            {capMah} mAh
          </div>
        </div>

        <div className="sub-metric">
          <div className="sub-metric-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Gauge size={12} /> Pack IR
          </div>
          <div className="sub-metric-val mono c-pink">{totalIr}</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)' }} className="mono">
            ΔV {sample ? `${sample.cellDeltaMv} mV` : '--'}
          </div>
        </div>

        <div className="sub-metric">
          <div className="sub-metric-label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <Clock size={12} /> Task Timer
          </div>
          <div className="sub-metric-val mono c-white">{elapsed}</div>
          <div style={{ fontSize: 11, color: 'var(--text-dim)', display: 'flex', alignItems: 'center', gap: 3 }}>
            {eta ? (
              <span className="mono c-green">
                ETA {formatShortRemaining(eta.remainingSec)}
              </span>
            ) : (
              <>
                <Zap size={10} /> {sample ? `${Math.round(sample.elapsedSec)}s log` : 'Waiting'}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
