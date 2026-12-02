import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
  type ChartConfiguration,
} from 'chart.js';
import { Activity, Layers } from 'lucide-react';
import { formatDuration } from '../ble/isdtProtocol';
import type { TelemetrySample } from '../ble/types';

Chart.register(
  LineController,
  LineElement,
  PointElement,
  LinearScale,
  Tooltip,
  Legend,
  Filler
);

interface Props {
  samples: TelemetrySample[];
}

type TimeWindow = '60' | '300' | '900' | '3600' | 'all';

interface SeriesDef {
  key: 'packVoltage' | 'chargingCurrent' | 'outputPower' | 'inputVoltage' | 'capacityDoneMah' | 'capacityPct';
  label: string;
  unit: string;
  color: string;
  yAxisID: 'yV' | 'yRight';
  dashed?: boolean;
}

const PRIMARY_SERIES: SeriesDef[] = [
  { key: 'packVoltage', label: 'Pack V', unit: 'V', color: '#f8fafc', yAxisID: 'yV' },
  { key: 'chargingCurrent', label: 'Current A', unit: 'A', color: '#fb923c', yAxisID: 'yRight' },
  { key: 'outputPower', label: 'Power W', unit: 'W', color: '#facc15', yAxisID: 'yRight', dashed: true },
  { key: 'inputVoltage', label: 'Input V', unit: 'V', color: '#818cf8', yAxisID: 'yV', dashed: true },
  { key: 'capacityDoneMah', label: 'mAh', unit: 'mAh', color: '#22d3ee', yAxisID: 'yRight' },
  { key: 'capacityPct', label: 'SoC %', unit: '%', color: '#34d399', yAxisID: 'yRight', dashed: true },
];

const CELL_COLORS = [
  '#22d3ee', // C1 Cyan
  '#facc15', // C2 Yellow
  '#fb923c', // C3 Orange
  '#f472b6', // C4 Pink
  '#34d399', // C5 Emerald
  '#a78bfa', // C6 Violet
  '#38bdf8', // C7 Sky
  '#fb7185', // C8 Rose
];

function downsample<T>(items: T[], maxPoints: number): T[] {
  if (items.length <= maxPoints) return items;
  const step = (items.length - 1) / (maxPoints - 1);
  const out: T[] = [];
  for (let i = 0; i < maxPoints; i++) {
    out.push(items[Math.round(i * step)]);
  }
  return out;
}

export function ChargeCharts({ samples }: Props) {
  const [windowSec, setWindowSec] = useState<TimeWindow>('all');
  const [visibleSeries, setVisibleSeries] = useState<Record<string, boolean>>({
    packVoltage: true,
    chargingCurrent: true,
    outputPower: true,
    inputVoltage: false,
    capacityDoneMah: false,
    capacityPct: false,
  });
  const [cellChartMode, setCellChartMode] = useState<'cells' | 'deltaIr'>('cells');

  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mainChartRef = useRef<Chart | null>(null);

  const cellCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cellChartRef = useRef<Chart | null>(null);

  const windowedSamples = useMemo(() => {
    if (samples.length === 0) return [];
    let sliced = samples;
    if (windowSec !== 'all') {
      const span = Number(windowSec);
      const latestElapsed = samples[samples.length - 1].elapsedSec;
      const cutoff = latestElapsed - span;
      sliced = samples.filter((s) => s.elapsedSec >= cutoff);
    }
    return downsample(sliced, 900);
  }, [samples, windowSec]);

  const activeCellIndices = useMemo(() => {
    const present = new Set<number>();
    for (const s of windowedSamples) {
      s.cells.forEach((v, idx) => {
        if (v > 0.2) present.add(idx);
      });
    }
    return Array.from(present).sort((a, b) => a - b);
  }, [windowedSamples]);

  // Initialize Primary Charge Curve Chart
  useEffect(() => {
    const ctx = mainCanvasRef.current?.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: { datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            borderColor: 'rgba(255,255,255,0.16)',
            borderWidth: 1,
            titleFont: { family: 'JetBrains Mono', size: 12 },
            bodyFont: { family: 'JetBrains Mono', size: 12 },
            callbacks: {
              title: (items) => {
                const x = items[0]?.parsed.x;
                return x != null ? `Elapsed ${formatDuration(x)}` : '';
              },
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            grid: { color: 'rgba(255,255,255,0.05)' },
            ticks: {
              color: '#94a3b8',
              font: { family: 'JetBrains Mono', size: 11 },
              maxTicksLimit: 9,
              callback: (val) => formatDuration(Number(val)),
            },
          },
          yV: {
            type: 'linear',
            position: 'left',
            title: {
              display: true,
              text: 'Voltage (V)',
              color: '#cbd5e1',
              font: { family: 'Inter', size: 11, weight: 600 },
            },
            grid: { color: 'rgba(255,255,255,0.06)' },
            ticks: {
              color: '#cbd5e1',
              font: { family: 'JetBrains Mono', size: 11 },
              callback: (val) => `${Number(val).toFixed(1)}V`,
            },
          },
          yRight: {
            type: 'linear',
            position: 'right',
            title: {
              display: true,
              text: 'A / W / mAh',
              color: '#fb923c',
              font: { family: 'Inter', size: 11, weight: 600 },
            },
            grid: { drawOnChartArea: false },
            ticks: {
              color: '#fb923c',
              font: { family: 'JetBrains Mono', size: 11 },
            },
          },
        },
      },
    };

    mainChartRef.current = new Chart(ctx, config);
    return () => {
      mainChartRef.current?.destroy();
      mainChartRef.current = null;
    };
  }, []);

  // Update Primary Charge Curve Data
  useEffect(() => {
    const chart = mainChartRef.current;
    if (!chart) return;

    const datasets = PRIMARY_SERIES.filter((s) => visibleSeries[s.key]).map((s) => ({
      label: `${s.label} (${s.unit})`,
      data: windowedSamples.map((pt) => ({
        x: pt.elapsedSec,
        y: pt[s.key],
      })),
      borderColor: s.color,
      backgroundColor: `${s.color}22`,
      borderWidth: 2,
      borderDash: s.dashed ? [5, 4] : undefined,
      pointRadius: 0,
      pointHoverRadius: 4,
      tension: 0.15,
      yAxisID: s.yAxisID,
    }));

    // Update right axis title dynamically
    const rightLabels = PRIMARY_SERIES.filter(
      (s) => visibleSeries[s.key] && s.yAxisID === 'yRight'
    ).map((s) => s.unit);
    const yRightScale = chart.options.scales?.yRight;
    if (yRightScale && 'title' in yRightScale && yRightScale.title) {
      yRightScale.title.text =
        rightLabels.length > 0 ? Array.from(new Set(rightLabels)).join(' / ') : 'Current (A)';
    }

    chart.data.datasets = datasets;
    chart.update('none');
  }, [windowedSamples, visibleSeries]);

  // Initialize Per-Cell / Delta Chart
  useEffect(() => {
    const ctx = cellCanvasRef.current?.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: { datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: {
              color: '#cbd5e1',
              boxWidth: 10,
              boxHeight: 10,
              usePointStyle: true,
              font: { family: 'JetBrains Mono', size: 11 },
            },
          },
          tooltip: {
            backgroundColor: '#0f172a',
            borderColor: 'rgba(255,255,255,0.16)',
            borderWidth: 1,
            titleFont: { family: 'JetBrains Mono', size: 12 },
            bodyFont: { family: 'JetBrains Mono', size: 12 },
            callbacks: {
              title: (items) => {
                const x = items[0]?.parsed.x;
                return x != null ? `Elapsed ${formatDuration(x)}` : '';
              },
            },
          },
        },
        scales: {
          x: {
            type: 'linear',
            grid: { color: 'rgba(255,255,255,0.05)' },
            ticks: {
              color: '#94a3b8',
              font: { family: 'JetBrains Mono', size: 11 },
              maxTicksLimit: 9,
              callback: (val) => formatDuration(Number(val)),
            },
          },
          yLeft: {
            type: 'linear',
            position: 'left',
            grid: { color: 'rgba(255,255,255,0.06)' },
            ticks: {
              color: '#cbd5e1',
              font: { family: 'JetBrains Mono', size: 11 },
            },
          },
          yRight: {
            type: 'linear',
            position: 'right',
            display: false,
            grid: { drawOnChartArea: false },
            ticks: {
              color: '#f472b6',
              font: { family: 'JetBrains Mono', size: 11 },
            },
          },
        },
      },
    };

    cellChartRef.current = new Chart(ctx, config);
    return () => {
      cellChartRef.current?.destroy();
      cellChartRef.current = null;
    };
  }, []);

  // Update Per-Cell / Delta Chart Data
  useEffect(() => {
    const chart = cellChartRef.current;
    if (!chart) return;

    const yLeft = chart.options.scales?.yLeft;
    const yRight = chart.options.scales?.yRight;

    if (cellChartMode === 'cells') {
      if (yLeft && 'ticks' in yLeft && yLeft.ticks) {
        yLeft.ticks.callback = (val) => `${Number(val).toFixed(3)}V`;
      }
      if (yRight) yRight.display = false;

      chart.data.datasets = activeCellIndices.map((cellIdx) => {
        const color = CELL_COLORS[cellIdx % CELL_COLORS.length];
        return {
          label: `C${cellIdx + 1} (V)`,
          data: windowedSamples
            .filter((s) => (s.cells[cellIdx] ?? 0) > 0.2)
            .map((s) => ({ x: s.elapsedSec, y: s.cells[cellIdx] })),
          borderColor: color,
          backgroundColor: `${color}22`,
          borderWidth: 1.8,
          pointRadius: 0,
          pointHoverRadius: 3,
          tension: 0.15,
          yAxisID: 'yLeft',
        };
      });
    } else {
      if (yLeft && 'ticks' in yLeft && yLeft.ticks) {
        yLeft.ticks.callback = (val) => `${Math.round(Number(val))} mV`;
      }
      if (yRight) {
        yRight.display = true;
        if ('ticks' in yRight && yRight.ticks) {
          yRight.ticks.callback = (val) => `${Number(val).toFixed(1)} mΩ`;
        }
      }

      chart.data.datasets = [
        {
          label: 'Cell Delta ΔV (mV)',
          data: windowedSamples.map((s) => ({ x: s.elapsedSec, y: s.cellDeltaMv })),
          borderColor: '#facc15',
          backgroundColor: 'rgba(250, 204, 21, 0.12)',
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
          yAxisID: 'yLeft',
        },
        {
          label: 'Total Pack IR (mΩ)',
          data: windowedSamples
            .filter((s) => s.totalIrMohm != null)
            .map((s) => ({ x: s.elapsedSec, y: s.totalIrMohm! })),
          borderColor: '#f472b6',
          backgroundColor: 'rgba(244, 114, 182, 0.1)',
          borderWidth: 2,
          borderDash: [4, 4],
          pointRadius: 0,
          tension: 0.2,
          yAxisID: 'yRight',
        },
      ];
    }

    chart.update('none');
  }, [windowedSamples, cellChartMode, activeCellIndices]);

  const toggleSeries = (key: string) => {
    setVisibleSeries((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="charts-stack">
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Activity size={15} className="c-orange" />
            Charge Telemetry Curve
          </h2>

          <div className="chart-controls">
            {PRIMARY_SERIES.map((s) => (
              <button
                key={s.key}
                type="button"
                className={`series-toggle ${visibleSeries[s.key] ? 'active' : ''}`}
                onClick={() => toggleSeries(s.key)}
              >
                <span className="series-swatch" style={{ background: s.color }} />
                {s.label}
              </button>
            ))}

            <div className="window-group" role="group" aria-label="Time Window">
              {(
                [
                  ['60', '1m'],
                  ['300', '5m'],
                  ['900', '15m'],
                  ['3600', '1h'],
                  ['all', 'All'],
                ] as [TimeWindow, string][]
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`window-btn ${windowSec === val ? 'active' : ''}`}
                  onClick={() => setWindowSec(val)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="chart-canvas-wrap">
          <canvas ref={mainCanvasRef} />
          {samples.length === 0 && (
            <div className="chart-empty">
              <Activity size={24} />
              <div>Connect an ISDT 608PD via Bluetooth or launch Demo Mode to start graphing</div>
            </div>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Layers size={15} className="c-cyan" />
            {cellChartMode === 'cells'
              ? 'Per-Cell Voltage Convergence'
              : 'Cell Balance Delta (mV) & Pack IR (mΩ)'}
          </h2>

          <div className="window-group">
            <button
              type="button"
              className={`window-btn ${cellChartMode === 'cells' ? 'active' : ''}`}
              onClick={() => setCellChartMode('cells')}
            >
              Cell Voltages
            </button>
            <button
              type="button"
              className={`window-btn ${cellChartMode === 'deltaIr' ? 'active' : ''}`}
              onClick={() => setCellChartMode('deltaIr')}
            >
              Delta mV &amp; IR
            </button>
          </div>
        </div>

        <div className="chart-canvas-wrap compact">
          <canvas ref={cellCanvasRef} />
          {samples.length === 0 && (
            <div className="chart-empty">
              <Layers size={22} />
              <div>Waiting for per-cell telemetry samples</div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
