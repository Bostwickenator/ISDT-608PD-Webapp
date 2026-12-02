import { useMemo, useState } from 'react';
import { Download, Pause, Play, Send, Square, Terminal, Trash2 } from 'lucide-react';
import type { OpcodeLogEntry } from '../ble/types';
import { exportOpcodeJsonl } from '../store/sessionStore';

interface Props {
  entries: OpcodeLogEntry[];
  paused: boolean;
  connected: boolean;
  onTogglePause: () => void;
  onClear: () => void;
  onQuerySettings: () => Promise<void>;
  onQueryPresets: () => Promise<void>;
  onStopTask: () => Promise<void>;
  onSendRaw: (cmd: number, payload: number[]) => Promise<void>;
}

type FilterMode = 'all' | 'RX' | 'TX' | 'AF02' | 'SYS';

export function OpcodeLogPanel({
  entries,
  paused,
  connected,
  onTogglePause,
  onClear,
  onQuerySettings,
  onQueryPresets,
  onStopTask,
  onSendRaw,
}: Props) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [rawCmdHex, setRawCmdHex] = useState('9E');
  const [rawPayloadHex, setRawPayloadHex] = useState('');
  const [ctrlStatus, setCtrlStatus] = useState('');

  const filtered = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'AF02') return entries.filter((e) => e.characteristic === 'AF02');
    return entries.filter((e) => e.direction === filter);
  }, [entries, filter]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    try {
      await fn();
      setCtrlStatus(`Sent ${label}`);
    } catch (err) {
      setCtrlStatus(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="charts-stack">
      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Terminal size={15} className="c-yellow" />
            BLE Opcode Log ({filtered.length} frames)
          </h2>

          <div className="chart-controls">
            <div className="window-group">
              {(['all', 'RX', 'TX', 'AF02', 'SYS'] as FilterMode[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`window-btn ${filter === f ? 'active' : ''}`}
                  onClick={() => setFilter(f)}
                >
                  {f.toUpperCase()}
                </button>
              ))}
            </div>

            <button type="button" className="btn btn-sm" onClick={onTogglePause}>
              {paused ? <Play size={13} /> : <Pause size={13} />}
              {paused ? 'Resume' : 'Pause'}
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={entries.length === 0}
              onClick={() => exportOpcodeJsonl(entries)}
            >
              <Download size={13} /> Export JSONL
            </button>

            <button type="button" className="btn btn-sm btn-danger" onClick={onClear}>
              <Trash2 size={13} /> Clear
            </button>
          </div>
        </div>

        <div className="table-wrap" style={{ maxHeight: 460, overflowY: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Dir</th>
                <th>Char</th>
                <th>Opcode</th>
                <th>Len</th>
                <th>Summary</th>
                <th>Raw Hex Payload</th>
              </tr>
            </thead>
            <tbody className="mono">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 28, color: 'var(--text-dim)' }}>
                    No BLE frames captured yet.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.id}>
                    <td style={{ whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>
                      {new Date(row.timestamp).toLocaleTimeString([], {
                        hour12: false,
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td>
                      <span className={`dir-badge dir-${row.direction}`}>{row.direction}</span>
                    </td>
                    <td>{row.characteristic}</td>
                    <td className="c-yellow">
                      0x{row.opcode.toString(16).toUpperCase().padStart(2, '0')}
                    </td>
                    <td>{row.length}</td>
                    <td style={{ fontFamily: 'var(--font-sans)' }}>{row.note}</td>
                    <td className="hex-cell" title={row.hex}>
                      {row.hex || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <Send size={14} className="c-orange" />
            ISDT 608PD Commands (AF01)
          </h2>
          {ctrlStatus && (
            <span className="mono" style={{ fontSize: 12, color: 'var(--isdt-cyan)' }}>
              {ctrlStatus}
            </span>
          )}
        </div>
        <p style={{ margin: '0 0 12px', fontSize: 12.5, color: 'var(--text-muted)' }}>
          Verified 608PD AF01 commands: <code className="mono">0xE4</code> RealTime (polled automatically),{' '}
          <code className="mono">0x9E</code> Settings, <code className="mono">0xEC</code> Presets, and{' '}
          <code className="mono">0xE6</code> Stop Task.
        </p>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!connected}
            onClick={() => runAction('SettingsGet (0x9E)', onQuerySettings)}
          >
            Read Settings (0x9E)
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!connected}
            onClick={() => runAction('PresetsGet (0xEC)', onQueryPresets)}
          >
            Read Presets (0xEC)
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={!connected}
            onClick={() => runAction('Stop Task (0xE6)', onStopTask)}
          >
            <Square size={12} /> Stop Active Task (0xE6)
          </button>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
            <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Custom 0x12</span>
            <input
              className="field-input mono"
              style={{ width: 58, padding: '5px 8px' }}
              value={rawCmdHex}
              onChange={(e) => setRawCmdHex(e.target.value)}
              placeholder="cmd"
              aria-label="Command hex byte"
            />
            <input
              className="field-input mono"
              style={{ width: 120, padding: '5px 8px' }}
              value={rawPayloadHex}
              onChange={(e) => setRawPayloadHex(e.target.value)}
              placeholder="payload hex (opt)"
              aria-label="Optional payload hex bytes"
            />
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!connected}
              onClick={() => {
                const c = parseInt(rawCmdHex, 16);
                if (Number.isNaN(c)) {
                  setCtrlStatus('Enter a valid hex command byte (e.g. 9E)');
                  return;
                }
                const clean = rawPayloadHex.replace(/[^0-9a-fA-F]/g, '');
                const payload: number[] = [];
                for (let i = 0; i + 1 < clean.length; i += 2) {
                  payload.push(parseInt(clean.slice(i, i + 2), 16));
                }
                runAction(`Custom 0x12 0x${c.toString(16).toUpperCase()}`, () =>
                  onSendRaw(c, payload)
                );
              }}
            >
              Send
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
