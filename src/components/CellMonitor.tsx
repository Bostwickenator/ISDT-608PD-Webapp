import { BatteryCharging } from 'lucide-react';
import type { TelemetrySample } from '../ble/types';

interface Props {
  sample: TelemetrySample | null;
}

function getChemistryBounds(batteryType: string): { min: number; max: number } {
  switch (batteryType) {
    case 'LiHV':
    case 'ULiHV':
      return { min: 3.3, max: 4.35 };
    case 'LiFe':
      return { min: 2.8, max: 3.65 };
    case 'Pb':
      return { min: 1.8, max: 2.4 };
    case 'NiMH/Cd':
      return { min: 0.9, max: 1.5 };
    default:
      return { min: 3.3, max: 4.2 };
  }
}

function getBarColor(pct: number, isMin: boolean, isMax: boolean): string {
  if (isMax) return 'linear-gradient(90deg, #06b6d4, #22d3ee)';
  if (isMin) return 'linear-gradient(90deg, #ea580c, #fb923c)';
  if (pct >= 92) return 'linear-gradient(90deg, #10b981, #34d399)';
  return 'linear-gradient(90deg, #0284c7, #38bdf8)';
}

export function CellMonitor({ sample }: Props) {
  const cells = sample?.cells ?? [0, 0, 0, 0, 0, 0];
  const cellIr = sample?.cellIrMohm ?? [];
  const bounds = getChemistryBounds(sample?.batteryType ?? 'LiPo');
  const activeCount = cells.filter((v) => v > 0.2).length;
  const deltaMv = sample?.cellDeltaMv ?? 0;

  let deltaClass = 'delta-good';
  if (deltaMv > 35) deltaClass = 'delta-bad';
  else if (deltaMv > 15) deltaClass = 'delta-warn';

  // Find indices of min & max active cells
  let minIdx = -1;
  let maxIdx = -1;
  if (activeCount >= 2) {
    let minVal = Infinity;
    let maxVal = -Infinity;
    cells.forEach((v, idx) => {
      if (v > 0.2) {
        if (v < minVal) {
          minVal = v;
          minIdx = idx;
        }
        if (v > maxVal) {
          maxVal = v;
          maxIdx = idx;
        }
      }
    });
  }

  return (
    <section className="card" aria-label="Per-Cell Voltages and Internal Resistance">
      <div className="card-header">
        <h2 className="card-title">
          <BatteryCharging size={15} className="c-cyan" />
          Cell Balance &amp; IR ({activeCount > 0 ? `${activeCount}S active` : 'No cells'})
        </h2>
        <span className={`delta-badge mono ${activeCount >= 2 ? deltaClass : ''}`}>
          ΔV {activeCount >= 2 ? `${deltaMv} mV` : '--'}
        </span>
      </div>

      <div className="cell-grid">
        {cells.map((v, idx) => {
          const active = v > 0.2;
          const pct = active
            ? Math.min(100, Math.max(0, ((v - bounds.min) / (bounds.max - bounds.min)) * 100))
            : 0;
          const isMin = idx === minIdx && deltaMv >= 5;
          const isMax = idx === maxIdx && deltaMv >= 5;
          const ir = cellIr[idx];

          return (
            <div
              key={idx}
              className={`cell-card ${active ? '' : 'inactive'} ${isMin ? 'is-min' : ''} ${
                isMax ? 'is-max' : ''
              }`}
            >
              <div className="cell-top">
                <span className="cell-idx mono">
                  C{idx + 1}
                  {isMax ? ' ▲' : isMin ? ' ▼' : ''}
                </span>
                <span className="cell-v mono">{active ? `${v.toFixed(3)} V` : '-.--- V'}</span>
              </div>

              <div className="cell-bar-track">
                <div
                  className="cell-bar-fill"
                  style={{
                    width: `${pct}%`,
                    background: getBarColor(pct, isMin, isMax),
                  }}
                />
              </div>

              <div className="cell-bottom mono">
                <span>{active ? `${Math.round(pct)}%` : 'Empty'}</span>
                <span className={ir != null ? 'c-pink' : ''}>
                  IR {ir != null ? `${ir.toFixed(1)} mΩ` : '--'}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
