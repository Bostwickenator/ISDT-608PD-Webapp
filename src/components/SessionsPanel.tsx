import { useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Download,
  Eye,
  FileSpreadsheet,
  Filter,
  FolderOpen,
  History,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatDuration } from '../ble/isdtProtocol';
import type { BatteryPack, ChargeSession } from '../ble/types';
import {
  exportSessionCsv,
  exportSessionJson,
  filterSessionsByPack,
  parseImportedSessionJson,
  resolveSessionPackName,
} from '../store/sessionStore';

interface Props {
  sessions: ChargeSession[];
  packs: BatteryPack[];
  activeSessionId: string | null;
  viewingSessionId: string | null;
  onSelectSession: (session: ChargeSession) => void;
  onDeleteSession: (id: string) => void;
  onImportSession: (session: ChargeSession) => void;
  onAssignSessionPack: (sessionId: string, pack: BatteryPack | null) => void;
  onOpenPackManager: () => void;
}

export function SessionsPanel({
  sessions,
  packs,
  activeSessionId,
  viewingSessionId,
  onSelectSession,
  onDeleteSession,
  onImportSession,
  onAssignSessionPack,
  onOpenPackManager,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [packFilter, setPackFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const packsById = useMemo(() => new Map(packs.map((p) => [p.id, p])), [packs]);

  // Count sessions per packId and collect any orphan pack names (e.g. from imported/deleted packs)
  const { countByPackId, unassignedCount, orphanNames } = useMemo(() => {
    const counts = new Map<number, number>();
    const orphans = new Map<string, number>();
    let unassigned = 0;

    for (const s of sessions) {
      if (s.packId != null && packsById.has(s.packId)) {
        counts.set(s.packId, (counts.get(s.packId) ?? 0) + 1);
      } else if (s.packName?.trim()) {
        const name = s.packName.trim();
        orphans.set(name, (orphans.get(name) ?? 0) + 1);
      } else {
        unassigned += 1;
      }
    }
    return {
      countByPackId: counts,
      unassignedCount: unassigned,
      orphanNames: Array.from(orphans.entries()).sort((a, b) => a[0].localeCompare(b[0])),
    };
  }, [sessions, packsById]);

  const filteredSessions = useMemo(
    () => filterSessionsByPack(sessions, packs, packFilter, searchQuery),
    [sessions, packs, packFilter, searchQuery]
  );

  // Compute health history metrics when filtered to a single specific pack
  const packHealthStats = useMemo(() => {
    if (
      (!packFilter.startsWith('id:') && !packFilter.startsWith('name:')) ||
      filteredSessions.length === 0
    ) {
      return null;
    }

    const chronological = [...filteredSessions].sort((a, b) => a.startedAt - b.startedAt);
    const irReadings = chronological
      .map((s) => s.summary.finalTotalIrMohm)
      .filter((v): v is number => v != null && Number.isFinite(v));

    const deltas = chronological.map((s) => s.summary.finalCellDeltaMv);
    const avgDeltaMv =
      deltas.length > 0 ? Math.round(deltas.reduce((a, b) => a + b, 0) / deltas.length) : 0;
    const latestDeltaMv = deltas[deltas.length - 1] ?? 0;

    const totalMahSum = chronological.reduce((sum, s) => sum + s.summary.totalMah, 0);
    const avgMah = Math.round(totalMahSum / chronological.length);

    const selectedPack = packFilter.startsWith('id:')
      ? packsById.get(Number(packFilter.slice(3))) ?? null
      : null;

    return {
      label: selectedPack
        ? `#${selectedPack.id} · ${selectedPack.name}`
        : packFilter.slice(5),
      cycles: chronological.length,
      firstIr: irReadings.length > 0 ? irReadings[0] : null,
      latestIr: irReadings.length > 0 ? irReadings[irReadings.length - 1] : null,
      avgDeltaMv,
      latestDeltaMv,
      avgMah,
      totalMahSum,
    };
  }, [packFilter, filteredSessions, packsById]);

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

  const hasActiveFilters = packFilter !== 'all' || searchQuery.trim().length > 0;

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <History size={15} className="c-cyan" />
          Saved Charge Sessions ({filteredSessions.length}
          {hasActiveFilters ? ` / ${sessions.length}` : ''})
        </h2>

        <div className="chart-controls">
          <button type="button" className="btn btn-sm" onClick={onOpenPackManager}>
            <BatteryCharging size={14} /> Manage Packs ({packs.length})
          </button>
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

      {/* Pack Filter & Search Bar */}
      {sessions.length > 0 && (
        <div className="sessions-filter-bar">
          <div className="sessions-filter-group">
            <Filter size={13} className="c-cyan" />
            <select
              className="field-select sessions-filter-select"
              value={packFilter}
              onChange={(e) => setPackFilter(e.target.value)}
              aria-label="Filter saved sessions by battery pack"
            >
              <option value="all">All Packs ({sessions.length})</option>
              {packs.map((p) => {
                const count = countByPackId.get(p.id) ?? 0;
                return (
                  <option key={p.id} value={`id:${p.id}`}>
                    #{p.id} · {p.name}
                    {p.cellCount > 0 ? ` (${p.cellCount}S)` : ''} — {count}
                  </option>
                );
              })}
              {orphanNames.map(([name, count]) => (
                <option key={`orphan:${name}`} value={`name:${name}`}>
                  {name} (archived) — {count}
                </option>
              ))}
              {unassignedCount > 0 && (
                <option value="unassigned">Unassigned — {unassignedCount}</option>
              )}
            </select>
          </div>

          <div className="sessions-search-wrap">
            <Search size={13} className="sessions-search-icon" />
            <input
              type="text"
              className="field-input sessions-search-input"
              placeholder="Filter by pack or session name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search sessions by pack or session name"
            />
            {searchQuery && (
              <button
                type="button"
                className="sessions-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setPackFilter('all');
                setSearchQuery('');
              }}
            >
              Reset Filter
            </button>
          )}
        </div>
      )}

      {/* Pack Health History Summary (when filtered to a single pack) */}
      {packHealthStats && (
        <div className="pack-health-strip">
          <div className="pack-health-title">
            <BatteryCharging size={14} className="c-cyan" />
            <span>
              Health History: <strong>{packHealthStats.label}</strong>
            </span>
          </div>
          <div className="pack-health-metrics mono">
            <div className="pack-health-metric">
              <span className="pack-health-lbl">Logged Cycles</span>
              <span className="pack-health-val c-white">{packHealthStats.cycles}</span>
            </div>
            <div className="pack-health-metric">
              <span className="pack-health-lbl">Pack IR (First → Latest)</span>
              <span className="pack-health-val c-pink">
                {packHealthStats.latestIr != null
                  ? packHealthStats.firstIr != null && packHealthStats.cycles > 1
                    ? `${packHealthStats.firstIr.toFixed(1)} → ${packHealthStats.latestIr.toFixed(1)} mΩ`
                    : `${packHealthStats.latestIr.toFixed(1)} mΩ`
                  : '--'}
              </span>
            </div>
            <div className="pack-health-metric">
              <span className="pack-health-lbl">Final ΔV (Latest / Avg)</span>
              <span className="pack-health-val c-yellow">
                {packHealthStats.latestDeltaMv} / {packHealthStats.avgDeltaMv} mV
              </span>
            </div>
            <div className="pack-health-metric">
              <span className="pack-health-lbl">Avg / Total Charged</span>
              <span className="pack-health-val c-cyan">
                {packHealthStats.avgMah.toLocaleString()} / {packHealthStats.totalMahSum.toLocaleString()} mAh
              </span>
            </div>
          </div>
        </div>
      )}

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
      ) : filteredSessions.length === 0 ? (
        <div
          style={{
            padding: '36px 16px',
            textAlign: 'center',
            color: 'var(--text-dim)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <Filter size={24} />
          <div>No saved sessions match the current pack filter.</div>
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
                <th>Final ΔV / IR</th>
                <th>Samples</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredSessions.map((s) => {
                const isLive = s.id === activeSessionId;
                const isViewing = s.id === viewingSessionId;
                const sum = s.summary;
                const resolvedPackName = resolveSessionPackName(s, packsById);
                const hasLivePack = s.packId != null && packsById.has(s.packId);
                const isArchivedPack = !hasLivePack && Boolean(resolvedPackName);
                const selectedPackValue = hasLivePack
                  ? String(s.packId)
                  : isArchivedPack
                    ? '__archived__'
                    : '';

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
                    <td>
                      <div className="session-pack-cell">
                        <div className="mono" style={{ fontSize: 12 }}>
                          <span className="c-yellow">{sum.batteryType}</span>{' '}
                          <span className="c-cyan">{sum.cellCount > 0 ? `${sum.cellCount}S` : '--'}</span>
                        </div>
                        {packs.length > 0 || isArchivedPack ? (
                          <select
                            className="session-pack-inline-select"
                            value={selectedPackValue}
                            aria-label={`Assign battery pack for ${s.name}`}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '__archived__') return;
                              const nextPack = val ? packsById.get(Number(val)) ?? null : null;
                              onAssignSessionPack(s.id, nextPack);
                            }}
                          >
                            {isArchivedPack && (
                              <option value="__archived__" disabled>
                                {resolvedPackName} (archived)
                              </option>
                            )}
                            <option value="">Unassigned</option>
                            {packs.map((p) => (
                              <option key={p.id} value={p.id}>
                                #{p.id} · {p.name}
                                {p.cellCount > 0 ? ` (${p.cellCount}S)` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Unassigned</span>
                        )}
                      </div>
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
                    <td className="mono">
                      <div>{sum.finalCellDeltaMv} mV</div>
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        {sum.finalTotalIrMohm != null ? `${sum.finalTotalIrMohm.toFixed(1)} mΩ` : '-- mΩ'}
                      </div>
                    </td>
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

      {filteredSessions.length > 0 && (
        <div className="sessions-mobile-list">
          {filteredSessions.map((s) => {
            const isLive = s.id === activeSessionId;
            const isViewing = s.id === viewingSessionId;
            const sum = s.summary;
            const resolvedPackName = resolveSessionPackName(s, packsById);
            const hasLivePack = s.packId != null && packsById.has(s.packId);
            const isArchivedPack = !hasLivePack && Boolean(resolvedPackName);
            const selectedPackValue = hasLivePack
              ? String(s.packId)
              : isArchivedPack
                ? '__archived__'
                : '';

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

                {(packs.length > 0 || isArchivedPack) && (
                  <select
                    className="session-pack-inline-select"
                    value={selectedPackValue}
                    aria-label={`Assign battery pack for ${s.name}`}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__archived__') return;
                      const nextPack = val ? packsById.get(Number(val)) ?? null : null;
                      onAssignSessionPack(s.id, nextPack);
                    }}
                  >
                    {isArchivedPack && (
                      <option value="__archived__" disabled>
                        Pack: {resolvedPackName} (archived)
                      </option>
                    )}
                    <option value="">Pack: Unassigned</option>
                    {packs.map((p) => (
                      <option key={p.id} value={p.id}>
                        Pack: #{p.id} · {p.name}
                        {p.cellCount > 0 ? ` (${p.cellCount}S)` : ''}
                      </option>
                    ))}
                  </select>
                )}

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
                    <div className="session-mobile-stat-lbl">Duration / ΔV / IR</div>
                    <div>
                      {formatDuration(sum.durationSec)} · {sum.finalCellDeltaMv}mV
                      {sum.finalTotalIrMohm != null ? ` · ${sum.finalTotalIrMohm.toFixed(1)}mΩ` : ''}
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
