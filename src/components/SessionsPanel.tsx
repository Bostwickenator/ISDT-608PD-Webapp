import { useRef } from 'react';
import {
  Download,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  History,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatDuration } from '../ble/isdtProtocol';
import type { ChargeSession } from '../ble/types';
import {
  exportSessionCsv,
  exportSessionJson,
  parseImportedSessionJson,
} from '../store/sessionStore';

interface Props {
  sessions: ChargeSession[];
  activeSessionId: string | null;
  viewingSessionId: string | null;
  onSelectSession: (session: ChargeSession) => void;
  onDeleteSession: (id: string) => void;
  onImportSession: (session: ChargeSession) => void;
}

export function SessionsPanel({
  sessions,
  activeSessionId,
  viewingSessionId,
  onSelectSession,
  onDeleteSession,
  onImportSession,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseImportedSessionJson(text);
      onImportSession(imported);
    } catch (err) {
      alert(`Failed to import session JSON: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = '';
    }
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <History size={15} className="c-cyan" />
          Saved Charge Sessions ({sessions.length})
        </h2>

        <div className="chart-controls">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} /> Import JSON
          </button>
        </div>
      </div>

      {sessions.length === 0 ? (
        <div
          style={{
            padding: '44px 16px',
            textAlign: 'center',
            color: 'var(--text-dim)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <FolderOpen size={28} />
          <div>No saved charge sessions yet.</div>
          <div style={{ fontSize: 12 }}>
            Sessions are saved automatically to IndexedDB as telemetry streams in.
          </div>
        </div>
      ) : (
        <div className="table-wrap sessions-desktop-table">
          <table className="data-table">
            <thead>
              <tr>
                <th>Session</th>
                <th>Pack</th>
                <th>Duration</th>
                <th>Pack V (Start → End)</th>
                <th>Peak I / W</th>
                <th>Charged</th>
                <th>Final ΔV</th>
                <th>Samples</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => {
                const isLive = s.id === activeSessionId;
                const isViewing = s.id === viewingSessionId;
                const sum = s.summary;
                return (
                  <tr key={s.id}>
                    <td>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{s.name}</span>
                        {isLive && (
                          <span className="hw-badge c-green" style={{ borderColor: 'rgba(52,211,153,0.4)' }}>
                            LIVE
                          </span>
                        )}
                        {isViewing && !isLive && (
                          <span className="hw-badge c-cyan" style={{ borderColor: 'rgba(34,211,238,0.4)' }}>
                            VIEWING
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                        {new Date(s.startedAt).toLocaleString()} · {s.deviceName}
                      </div>
                    </td>
                    <td className="mono">
                      <span className="c-yellow">{sum.batteryType}</span>{' '}
                      <span className="c-cyan">{sum.cellCount > 0 ? `${sum.cellCount}S` : '--'}</span>
                    </td>
                    <td className="mono">{formatDuration(sum.durationSec)}</td>
                    <td className="mono">
                      {sum.startPackV.toFixed(2)}V → <strong className="c-white">{sum.endPackV.toFixed(2)}V</strong>
                    </td>
                    <td className="mono c-orange">
                      {sum.peakCurrentA.toFixed(2)}A / {sum.peakPowerW.toFixed(1)}W
                    </td>
                    <td className="mono c-cyan">
                      {sum.totalMah.toLocaleString()} mAh
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        {sum.totalWh.toFixed(2)} Wh
                      </div>
                    </td>
                    <td className="mono">{sum.finalCellDeltaMv} mV</td>
                    <td className="mono">{sum.sampleCount.toLocaleString()}</td>
                    <td>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Inspect session in graphs"
                          onClick={() => onSelectSession(s)}
                        >
                          <Eye size={13} /> Graph
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Export CSV"
                          onClick={() => exportSessionCsv(s)}
                        >
                          <FileSpreadsheet size={13} /> CSV
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          title="Export JSON"
                          onClick={() => exportSessionJson(s)}
                        >
                          <Download size={13} /> JSON
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          title="Delete session"
                          disabled={isLive}
                          onClick={() => onDeleteSession(s.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {sessions.length > 0 && (
        <div className="sessions-mobile-list">
          {sessions.map((s) => {
            const isLive = s.id === activeSessionId;
            const isViewing = s.id === viewingSessionId;
            const sum = s.summary;
            return (
              <article key={s.id} className="session-mobile-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                      <span>{s.name}</span>
                      {isLive && (
                        <span className="hw-badge c-green" style={{ borderColor: 'rgba(52,211,153,0.4)' }}>
                          LIVE
                        </span>
                      )}
                      {isViewing && !isLive && (
                        <span className="hw-badge c-cyan" style={{ borderColor: 'rgba(34,211,238,0.4)' }}>
                          VIEWING
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                      {new Date(s.startedAt).toLocaleString()} · {sum.sampleCount.toLocaleString()} pts
                    </div>
                  </div>
                  <span className="mono" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>
                    <span className="c-yellow">{sum.batteryType}</span>{' '}
                    <span className="c-cyan">{sum.cellCount > 0 ? `${sum.cellCount}S` : '--'}</span>
                  </span>
                </div>

                <div className="session-mobile-meta mono">
                  <div className="session-mobile-stat">
                    <div className="session-mobile-stat-lbl">Pack V</div>
                    <div>
                      {sum.startPackV.toFixed(2)} → <strong className="c-white">{sum.endPackV.toFixed(2)}V</strong>
                    </div>
                  </div>
                  <div className="session-mobile-stat">
                    <div className="session-mobile-stat-lbl">Charged</div>
                    <div className="c-cyan">
                      {sum.totalMah.toLocaleString()} mAh · {sum.totalWh.toFixed(2)} Wh
                    </div>
                  </div>
                  <div className="session-mobile-stat">
                    <div className="session-mobile-stat-lbl">Peak I / W</div>
                    <div className="c-orange">
                      {sum.peakCurrentA.toFixed(2)}A / {sum.peakPowerW.toFixed(1)}W
                    </div>
                  </div>
                  <div className="session-mobile-stat">
                    <div className="session-mobile-stat-lbl">Duration / ΔV</div>
                    <div>
                      {formatDuration(sum.durationSec)} · {sum.finalCellDeltaMv} mV
                    </div>
                  </div>
                </div>

                <div className="session-mobile-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onSelectSession(s)}
                  >
                    <Eye size={13} /> Graph
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => exportSessionCsv(s)}
                  >
                    <FileSpreadsheet size={13} /> CSV
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => exportSessionJson(s)}
                  >
                    <Download size={13} /> JSON
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    disabled={isLive}
                    onClick={() => onDeleteSession(s.id)}
                    aria-label="Delete session"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
