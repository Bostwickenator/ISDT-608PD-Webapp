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
  type Plugin,
} from 'chart.js';
import { Activity, Layers } from 'lucide-react';
import { formatDuration } from '../ble/isdtProtocol';
import {
  aggregateSamplesForChart,
  type ChargeEtaEstimate,
} from '../ble/telemetryMath';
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
  sessionId?: string | null;
  eta?: ChargeEtaEstimate | null;
}

type TimeWindow = '60' | '300' | '900' | '3600' | 'all' | 'eta';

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

/** Compact X-axis elapsed time label that never jams on narrow mobile screens */
function formatAxisTime(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}h`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function useIsCompactScreen(): boolean {
  const [compact, setCompact] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 640
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return compact;
}

interface EtaMarkerPluginOptions {
  etaSec: number | null;
  label?: string;
}

/** Draws a subtle vertical dashed projection line at the estimated completion time */
const etaMarkerPlugin: Plugin<'line', EtaMarkerPluginOptions> = {
  id: 'etaMarker',
  afterDatasetsDraw(chart, _args, options) {
    const etaSec = options?.etaSec;
    if (etaSec == null || !Number.isFinite(etaSec)) return;

    const xScale = chart.scales.x;
    const { top, bottom, left, right } = chart.chartArea;
    if (!xScale || top == null || bottom == null) return;

    const x = xScale.getPixelForValue(etaSec);
    if (x < left || x > right) return;

    const ctx = chart.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
    ctx.lineWidth = 1.25;
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();

    const text = options.label || `Est. ${formatAxisTime(etaSec)}`;
    ctx.setLineDash([]);
    ctx.font = '600 10px "JetBrains Mono", monospace';
    const textWidth = ctx.measureText(text).width;
    const pillW = textWidth + 8;
    const pillH = 16;
    const pillX = Math.min(Math.max(left + 2, x - pillW / 2), right - pillW - 2);
    const pillY = top + 4;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#34d399';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pillX + 4, pillY + pillH / 2 + 0.5);
    ctx.restore();
  },
};

export function ChargeCharts({ samples, sessionId, eta }: Props) {
  const isCompact = useIsCompactScreen();
  const [windowSec, setWindowSec] = useState<TimeWindow>('eta');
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

  // Hysteresis-locked X-axis max for ETA scale so the timeline never twitches
  const [lockedAxisMaxSec, setLockedAxisMaxSec] = useState<number | null>(null);
  const lastSessionIdRef = useRef<string | null | undefined>(sessionId);

  useEffect(() => {
    if (lastSessionIdRef.current !== sessionId) {
      lastSessionIdRef.current = sessionId;
      setLockedAxisMaxSec(null);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!eta) return;
    setLockedAxisMaxSec((prev) => {
      if (prev == null) return eta.suggestedAxisMaxSec;
      // Bump up if projected completion approaches/exceeds current locked axis
      if (eta.estimatedTotalSec > prev * 0.96) return eta.suggestedAxisMaxSec;
      // Step down only if estimate dropped drastically (e.g. user changed pack capacity)
      if (eta.suggestedAxisMaxSec < prev * 0.6) return eta.suggestedAxisMaxSec;
      return prev;
    });
  }, [eta]);

  const useEtaScale = windowSec === 'eta' && eta != null && lockedAxisMaxSec != null;

  const windowedSamples = useMemo(() => {
    if (samples.length === 0) return [];
    let sliced = samples;
    let forcedSpanSec: number | undefined;

    if (windowSec !== 'all' && windowSec !== 'eta') {
      const span = Number(windowSec);
      const latestElapsed = samples[samples.length - 1].elapsedSec;
      const cutoff = latestElapsed - span;
      sliced = samples.filter((s) => s.elapsedSec >= cutoff);
      forcedSpanSec = span;
    } else if (useEtaScale && lockedAxisMaxSec != null) {
      // Lock bucket width to the full projected charge duration so buckets
      // never re-quantize mid-charge (zero aliasing / zero shimmer)
      forcedSpanSec = lockedAxisMaxSec;
    }

    const targetPoints = isCompact ? 180 : 360;
    return aggregateSamplesForChart(sliced, targetPoints, forcedSpanSec);
  }, [samples, windowSec, isCompact, useEtaScale, lockedAxisMaxSec]);

  const activeCellIndices = useMemo(() => {
    const present = new Set<number>();
    for (const s of windowedSamples) {
      s.cells.forEach((v, idx) => {
        if (v > 0.2) present.add(idx);
      });
    }
    return Array.from(present).sort((a, b) => a - b);
  }, [windowedSamples]);

  const hasData = samples.length > 0;
  const hasCellData =
    cellChartMode === 'cells' ? activeCellIndices.length > 0 : samples.length > 0;

  const etaMarkerSec =
    useEtaScale && eta && samples.length > 0 && eta.estimatedTotalSec > samples[samples.length - 1].elapsedSec
      ? eta.estimatedTotalSec
      : null;

  // Initialize Primary Charge Curve Chart
  useEffect(() => {
    const ctx = mainCanvasRef.current?.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: { datasets: [] },
      plugins: [etaMarkerPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: {
          padding: { left: 2, right: 6, top: 6, bottom: 2 },
        },
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#0f172a',
            borderColor: 'rgba(255,255,255,0.16)',
            borderWidth: 1,
            titleFont: { family: 'JetBrains Mono', size: 11 },
            bodyFont: { family: 'JetBrains Mono', size: 11 },
            callbacks: {
              title: (items) => {
                const x = items[0]?.parsed.x;
                return x != null ? `Elapsed ${formatDuration(x)}` : '';
              },
              label: (ctx) => {
                const val = ctx.parsed.y;
                if (val == null) return '';
                const rawLabel = ctx.dataset.label || '';
                if (rawLabel.startsWith('Current A')) {
                  const prefix = val < 0 ? 'Discharge Current' : 'Charge Current';
                  return `${prefix}: ${val.toFixed(2)} A`;
                }
                return `${rawLabel}: ${val.toFixed(2)}`;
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
              font: { family: 'JetBrains Mono', size: 10 },
              autoSkip: true,
              autoSkipPadding: 14,
              maxRotation: 0,
              maxTicksLimit: 5,
              callback: (val) => formatAxisTime(Number(val)),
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
              font: { family: 'JetBrains Mono', size: 10 },
              maxTicksLimit: 5,
              padding: 4,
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
              font: { family: 'JetBrains Mono', size: 10 },
              maxTicksLimit: 5,
              padding: 4,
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

  // Update Primary Charge Curve Data & Responsive Axis Settings
  useEffect(() => {
    const chart = mainChartRef.current;
    if (!chart) return;

    const activePrimary = PRIMARY_SERIES.filter((s) => visibleSeries[s.key]);
    const hasLeft = activePrimary.some((s) => s.yAxisID === 'yV');
    const hasRight = activePrimary.some((s) => s.yAxisID === 'yRight');

    const datasets = activePrimary.map((s) => ({
      label: `${s.label} (${s.unit})`,
      data: windowedSamples.map((pt) => ({
        x: pt.elapsedSec,
        y: pt[s.key],
      })),
      borderColor: s.color,
      backgroundColor: `${s.color}22`,
      borderWidth: isCompact ? 1.8 : 2,
      borderDash: s.dashed ? [5, 4] : undefined,
      borderJoinStyle: 'round' as const,
      borderCapStyle: 'round' as const,
      pointRadius: 0,
      pointHoverRadius: 4,
      tension: 0,
      yAxisID: s.yAxisID,
    }));

    const xScale = chart.options.scales?.x;
    if (xScale) {
      if (useEtaScale && lockedAxisMaxSec != null) {
        xScale.min = 0;
        xScale.max = lockedAxisMaxSec;
      } else {
        xScale.min = undefined;
        xScale.max = undefined;
      }
      if ('ticks' in xScale && xScale.ticks) {
        xScale.ticks.maxTicksLimit = isCompact ? 4 : 8;
        xScale.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
      }
    }

    const plugins = chart.options.plugins as Record<string, unknown>;
    plugins.etaMarker = {
      etaSec: etaMarkerSec,
      label: etaMarkerSec != null ? `Est. ${formatAxisTime(etaMarkerSec)}` : undefined,
    };

    const yVScale = chart.options.scales?.yV;
    if (yVScale) {
      yVScale.display = hasLeft;
      if ('title' in yVScale && yVScale.title) {
        yVScale.title.display = !isCompact;
      }
      if ('ticks' in yVScale && yVScale.ticks) {
        yVScale.ticks.maxTicksLimit = isCompact ? 5 : 6;
        yVScale.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
      }
    }

    const rightLabels = activePrimary
      .filter((s) => s.yAxisID === 'yRight')
      .map((s) => s.unit);
    const yRightScale = chart.options.scales?.yRight;
    if (yRightScale) {
      yRightScale.display = hasRight;
      if ('title' in yRightScale && yRightScale.title) {
        yRightScale.title.display = !isCompact;
        yRightScale.title.text =
          rightLabels.length > 0 ? Array.from(new Set(rightLabels)).join(' / ') : 'Current (A)';
      }
      if ('ticks' in yRightScale && yRightScale.ticks) {
        yRightScale.ticks.maxTicksLimit = isCompact ? 5 : 6;
        yRightScale.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
      }
    }

    chart.data.datasets = datasets;
    chart.resize();
    chart.update('none');
  }, [windowedSamples, visibleSeries, isCompact, useEtaScale, lockedAxisMaxSec, etaMarkerSec]);

  // Initialize Per-Cell / Delta Chart
  useEffect(() => {
    const ctx = cellCanvasRef.current?.getContext('2d');
    if (!ctx) return;

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: { datasets: [] },
      plugins: [etaMarkerPlugin],
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        layout: {
          padding: { left: 2, right: 6, top: 4, bottom: 2 },
        },
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            labels: {
              color: '#cbd5e1',
              boxWidth: 8,
              boxHeight: 8,
              padding: 10,
              usePointStyle: true,
              font: { family: 'JetBrains Mono', size: 10 },
            },
          },
          tooltip: {
            backgroundColor: '#0f172a',
            borderColor: 'rgba(255,255,255,0.16)',
            borderWidth: 1,
            titleFont: { family: 'JetBrains Mono', size: 11 },
            bodyFont: { family: 'JetBrains Mono', size: 11 },
            callbacks: {
              title: (items) => {
                const x = items[0]?.parsed.x;
                return x != null ? `Elapsed ${formatDuration(x)}` : '';
              },
              label: (ctx) => {
                const val = ctx.parsed.y;
                if (val == null) return '';
                const lbl = ctx.dataset.label || '';
                if (lbl.includes('mV')) return `${lbl}: ${Math.round(val)} mV`;
                if (lbl.includes('mΩ')) return `${lbl}: ${val.toFixed(1)} mΩ`;
                return `${lbl}: ${val.toFixed(3)} V`;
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
              font: { family: 'JetBrains Mono', size: 10 },
              autoSkip: true,
              autoSkipPadding: 14,
              maxRotation: 0,
              maxTicksLimit: 5,
              callback: (val) => formatAxisTime(Number(val)),
            },
          },
          yLeft: {
            type: 'linear',
            position: 'left',
            grid: { color: 'rgba(255,255,255,0.06)' },
            ticks: {
              color: '#cbd5e1',
              font: { family: 'JetBrains Mono', size: 10 },
              maxTicksLimit: 5,
              padding: 4,
            },
          },
          yRight: {
            type: 'linear',
            position: 'right',
            display: false,
            grid: { drawOnChartArea: false },
            ticks: {
              color: '#f472b6',
              font: { family: 'JetBrains Mono', size: 10 },
              maxTicksLimit: 5,
              padding: 4,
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

  // Update Per-Cell / Delta Chart Data & Responsive Axis Settings
  useEffect(() => {
    const chart = cellChartRef.current;
    if (!chart) return;

    const xScale = chart.options.scales?.x;
    if (xScale) {
      if (useEtaScale && lockedAxisMaxSec != null) {
        xScale.min = 0;
        xScale.max = lockedAxisMaxSec;
      } else {
        xScale.min = undefined;
        xScale.max = undefined;
      }
      if ('ticks' in xScale && xScale.ticks) {
        xScale.ticks.maxTicksLimit = isCompact ? 4 : 8;
        xScale.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
      }
    }

    const plugins = chart.options.plugins as Record<string, unknown>;
    plugins.etaMarker = {
      etaSec: etaMarkerSec,
      label: etaMarkerSec != null ? `Est. ${formatAxisTime(etaMarkerSec)}` : undefined,
    };

    const yLeft = chart.options.scales?.yLeft;
    const yRight = chart.options.scales?.yRight;

    if (cellChartMode === 'cells') {
      if (yLeft && 'ticks' in yLeft && yLeft.ticks) {
        yLeft.ticks.maxTicksLimit = isCompact ? 5 : 6;
        yLeft.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
        yLeft.ticks.callback = (val) =>
          isCompact ? `${Number(val).toFixed(2)}V` : `${Number(val).toFixed(3)}V`;
      }
      if (yRight) yRight.display = false;

      chart.data.datasets = activeCellIndices.map((cellIdx) => {
        const color = CELL_COLORS[cellIdx % CELL_COLORS.length];
        return {
          label: isCompact ? `C${cellIdx + 1}` : `C${cellIdx + 1} (V)`,
          data: windowedSamples
            .filter((s) => (s.cells[cellIdx] ?? 0) > 0.2)
            .map((s) => ({ x: s.elapsedSec, y: s.cells[cellIdx] })),
          borderColor: color,
          backgroundColor: `${color}22`,
          borderWidth: 1.8,
          borderJoinStyle: 'round' as const,
          borderCapStyle: 'round' as const,
          pointRadius: 0,
          pointHoverRadius: 3,
          tension: 0,
          yAxisID: 'yLeft',
        };
      });
    } else {
      if (yLeft && 'ticks' in yLeft && yLeft.ticks) {
        yLeft.ticks.maxTicksLimit = isCompact ? 5 : 6;
        yLeft.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
        yLeft.ticks.callback = (val) => `${Math.round(Number(val))}mV`;
      }
      if (yRight) {
        const hasIr = windowedSamples.some((s) => s.totalIrMohm != null);
        yRight.display = hasIr;
        if ('ticks' in yRight && yRight.ticks) {
          yRight.ticks.maxTicksLimit = isCompact ? 5 : 6;
          yRight.ticks.font = { family: 'JetBrains Mono', size: isCompact ? 10 : 11 };
          yRight.ticks.callback = (val) => `${Number(val).toFixed(1)}mΩ`;
        }
      }

      chart.data.datasets = [
        {
          label: isCompact ? 'ΔV (mV)' : 'Cell Delta ΔV (mV)',
          data: windowedSamples.map((s) => ({ x: s.elapsedSec, y: s.cellDeltaMv })),
          borderColor: '#facc15',
          backgroundColor: 'rgba(250, 204, 21, 0.12)',
          fill: true,
          borderWidth: 2,
          borderJoinStyle: 'round' as const,
          borderCapStyle: 'round' as const,
          pointRadius: 0,
          tension: 0,
          yAxisID: 'yLeft',
        },
        {
          label: isCompact ? 'IR (mΩ)' : 'Total Pack IR (mΩ)',
          data: windowedSamples
            .filter((s) => s.totalIrMohm != null)
            .map((s) => ({ x: s.elapsedSec, y: s.totalIrMohm! })),
          borderColor: '#f472b6',
          backgroundColor: 'rgba(244, 114, 182, 0.1)',
          borderWidth: 2,
          borderDash: [4, 4],
          borderJoinStyle: 'round' as const,
          borderCapStyle: 'round' as const,
          pointRadius: 0,
          tension: 0,
          yAxisID: 'yRight',
        },
      ];
    }

    chart.resize();
    chart.update('none');
  }, [
    windowedSamples,
    cellChartMode,
    activeCellIndices,
    isCompact,
    useEtaScale,
    lockedAxisMaxSec,
    etaMarkerSec,
  ]);

  const toggleSeries = (key: string) => {
    setVisibleSeries((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="charts-stack">
      <section className="card">
        <div className="card-header">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <h2 className="card-title">
              <Activity size={15} className="c-orange" />
              Charge Telemetry Curve
            </h2>
            {useEtaScale && eta && lockedAxisMaxSec != null && (
              <span
                className="hw-badge mono c-green"
                style={{ borderColor: 'rgba(52, 211, 153, 0.35)' }}
                title={`Consistent X-axis locked to ${formatAxisTime(lockedAxisMaxSec)} using ${
                  eta.source === 'configured' ? 'pack capacity' : 'auto-inferred capacity'
                } (${eta.effectiveCapacityMah} mAh)`}
              >
                Scale {formatAxisTime(lockedAxisMaxSec)} ·{' '}
                {eta.source === 'inferred' ? '~' : ''}
                {eta.effectiveCapacityMah}mAh
              </span>
            )}
          </div>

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
                  ['eta', 'Est.'],
                ] as [TimeWindow, string][]
              ).map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  className={`window-btn ${windowSec === val ? 'active' : ''}`}
                  onClick={() => setWindowSec(val)}
                  title={
                    val === 'eta'
                      ? 'Project X-axis across estimated completion time for a steady scale (uses pack capacity + SoC)'
                      : undefined
                  }
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className={`chart-canvas-wrap ${!hasData ? 'is-empty' : ''}`}>
          <canvas
            ref={mainCanvasRef}
            style={{ opacity: hasData ? 1 : 0, pointerEvents: hasData ? 'auto' : 'none' }}
          />
          {!hasData && (
            <div className="chart-empty">
              <Activity size={24} />
              <div>Connect your ISDT 608PD or launch Demo Mode to start graphing</div>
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

        <div className={`chart-canvas-wrap compact ${!hasCellData ? 'is-empty' : ''}`}>
          <canvas
            ref={cellCanvasRef}
            style={{ opacity: hasCellData ? 1 : 0, pointerEvents: hasCellData ? 'auto' : 'none' }}
          />
          {!hasCellData && (
            <div className="chart-empty">
              <Layers size={22} />
              <div>
                {hasData && cellChartMode === 'cells'
                  ? 'Connect the balance lead to plot individual cell voltages'
                  : 'Waiting for per-cell telemetry samples'}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
