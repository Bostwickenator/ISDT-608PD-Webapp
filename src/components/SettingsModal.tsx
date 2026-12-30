import { RefreshCw, Settings, X } from 'lucide-react';
import type { BleSettings } from '../ble/types';

interface Props {
  open: boolean;
  settings: BleSettings;
  clientUuidHex: string;
  wakeLockSupported: boolean;
  onClose: () => void;
  onChange: (next: BleSettings) => void;
  onRegenerateUuid: () => void;
}

export function SettingsModal({
  open,
  settings,
  clientUuidHex,
  wakeLockSupported,
  onClose,
  onChange,
  onRegenerateUuid,
}: Props) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="card-header" style={{ marginBottom: 0 }}>
          <h2 className="card-title">
            <Settings size={15} className="c-cyan" />
            BLE &amp; Protocol Settings
          </h2>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="poll-interval">
            Telemetry Poll Interval
          </label>
          <select
            id="poll-interval"
            className="field-select"
            value={settings.pollIntervalMs}
            onChange={(e) => onChange({ ...settings, pollIntervalMs: Number(e.target.value) })}
          >
            <option value={500}>500 ms (2 Hz — High Resolution)</option>
            <option value={1000}>1000 ms (1 Hz — Recommended)</option>
            <option value={2000}>2000 ms (0.5 Hz — Long Charge)</option>
            <option value={5000}>5000 ms (0.2 Hz — Ultra-Low Storage)</option>
          </select>
          <span className="field-help">
            How often the 608PD RealTime frame (0x12 0xE4 → 0x31 0xE5) is polled on AF01.
          </span>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="bind-status">
            AF02 Bind Handshake Mode
          </label>
          <select
            id="bind-status"
            className="field-select"
            value={settings.bindStatusByte}
            onChange={(e) =>
              onChange({ ...settings, bindStatusByte: Number(e.target.value) as 0 | 1 })
            }
          >
            <option value={1}>0x01 — Pairing / First-Time Bind (prompts charger button if new UUID)</option>
            <option value={0}>0x00 — Reconnect Bind (already paired UUID)</option>
          </select>
          <span className="field-help">
            Per-cell voltages and internal resistance are automatically included inside every 0xE5 frame when a balance lead is connected.
          </span>
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.keepScreenAwake}
            disabled={!wakeLockSupported}
            onChange={(e) => onChange({ ...settings, keepScreenAwake: e.target.checked })}
          />
          <div>
            <div>Keep Screen Awake While Connected</div>
            <div className="field-help">
              {wakeLockSupported
                ? 'Uses the Screen Wake Lock API so Android / mobile devices do not sleep and drop Web Bluetooth during logging (keep this app in the foreground).'
                : 'Screen Wake Lock API is not supported in this browser.'}
            </div>
          </div>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.autoRecordTasks}
            onChange={(e) => onChange({ ...settings, autoRecordTasks: e.target.checked })}
          />
          <div>
            <div>Auto-Record Charge &amp; Discharge Sessions</div>
            <div className="field-help">
              Automatically starts a new session whenever the 608PD begins or switches between Charging and Discharging, and stops &amp; saves on Charge/Discharge Done. You can still start or stop manual recording anytime.
            </div>
          </div>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.autoReconnect}
            onChange={(e) => onChange({ ...settings, autoReconnect: e.target.checked })}
          />
          <div>
            <div>Auto-Reconnect on BLE Drop</div>
            <div className="field-help">
              ISDT chargers occasionally drop BLE after ~2 minutes; automatically reconnects while keeping your logging session continuous.
            </div>
          </div>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.acceptAllDevices}
            onChange={(e) => onChange({ ...settings, acceptAllDevices: e.target.checked })}
          />
          <div>
            <div>Show All BLE Devices in Picker</div>
            <div className="field-help">
              Enable if your ISDT 608PD does not appear under the default 0xAF00 / 0xABBA filter.
            </div>
          </div>
        </label>

        <div className="field-group">
          <span className="field-label">Persistent Client Bind UUID (16 bytes)</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <code
              className="mono"
              style={{
                flex: 1,
                fontSize: 11,
                padding: '8px 10px',
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                overflowX: 'auto',
              }}
            >
              {clientUuidHex}
            </code>
            <button
              type="button"
              className="btn btn-sm"
              onClick={onRegenerateUuid}
              title="Generate a new client UUID to force re-pairing"
            >
              <RefreshCw size={13} /> Reset
            </button>
          </div>
          <span className="field-help">
            Kept in localStorage so the 608PD recognizes this browser on future reconnects.
          </span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
