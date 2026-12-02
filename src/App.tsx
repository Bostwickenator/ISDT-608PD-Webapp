import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bluetooth,
  BluetoothOff,
  Download,
  FileSpreadsheet,
  History,
  Info,
  Pause,
  Play,
  Plus,
  Settings,
  Terminal,
  Zap,
} from 'lucide-react';
import { IsdtDemoSimulator } from './ble/demoSimulator';
import {
  DEFAULT_BLE_SETTINGS,
  IsdtBleClient,
  isWebBluetoothSupported,
} from './ble/isdtClient';
import type {
  BleSettings,
  ChargeSession,
  ConnectionState,
  HardwareInfo,
  OpcodeLogEntry,
  TelemetrySample,
} from './ble/types';
import { CellMonitor } from './components/CellMonitor';
import { ChargeCharts } from './components/ChargeCharts';
import { ChargerDisplayCard } from './components/ChargerDisplayCard';
import { OpcodeLogPanel } from './components/OpcodeLogPanel';
import { SessionsPanel } from './components/SessionsPanel';
import { SettingsModal } from './components/SettingsModal';
import {
  computeSessionSummary,
  createNewSession,
  deleteSessionFromDb,
  exportSessionCsv,
  exportSessionJson,
  listSessionsFromDb,
  saveSessionToDb,
} from './store/sessionStore';

const SETTINGS_STORAGE_KEY = 'isdt608pd.bleSettings.v1';
const MAX_OPCODE_ROWS = 400;

function loadSavedSettings(): BleSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) return { ...DEFAULT_BLE_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return DEFAULT_BLE_SETTINGS;
}

type ActiveTab = 'dashboard' | 'sessions' | 'opcodes';

export function App() {
  const [settings, setSettings] = useState<BleSettings>(loadSavedSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');

  const [connState, setConnState] = useState<ConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState('Ready — connect your ISDT 608PD or try Demo Mode');
  const [deviceName, setDeviceName] = useState('ISDT 608PD');
  const [hwInfo, setHwInfo] = useState<HardwareInfo | null>(null);
  const [clientUuidHex, setClientUuidHex] = useState('');

  // Live telemetry & logging session
  const [liveSession, setLiveSession] = useState<ChargeSession | null>(null);
  const [liveSample, setLiveSample] = useState<TelemetrySample | null>(null);
  const [loggingEnabled, setLoggingEnabled] = useState(true);
  const [demoSpeed, setDemoSpeed] = useState<number>(10);

  // Saved historical sessions & inspection mode
  const [savedSessions, setSavedSessions] = useState<ChargeSession[]>([]);
  const [viewingSession, setViewingSession] = useState<ChargeSession | null>(null);

  // Opcode diagnostic log
  const [opcodeLog, setOpcodeLog] = useState<OpcodeLogEntry[]>([]);
  const [opcodePaused, setOpcodePaused] = useState(false);

  const clientRef = useRef<IsdtBleClient | null>(null);
  const demoRef = useRef<IsdtDemoSimulator | null>(null);
  const loggingEnabledRef = useRef(loggingEnabled);
  const opcodePausedRef = useRef(opcodePaused);
  const liveSessionRef = useRef<ChargeSession | null>(null);
  const samplesSinceSaveRef = useRef(0);

  useEffect(() => {
    loggingEnabledRef.current = loggingEnabled;
  }, [loggingEnabled]);

  useEffect(() => {
    opcodePausedRef.current = opcodePaused;
  }, [opcodePaused]);

  useEffect(() => {
    liveSessionRef.current = liveSession;
  }, [liveSession]);

  const refreshSavedSessions = useCallback(async () => {
    try {
      const list = await listSessionsFromDb();
      setSavedSessions(list);
    } catch {
      // ignore IndexedDB errors in private mode
    }
  }, []);

  useEffect(() => {
    refreshSavedSessions();
  }, [refreshSavedSessions]);

  const handleIncomingOpcode = useCallback((entry: OpcodeLogEntry) => {
    if (opcodePausedRef.current) return;
    setOpcodeLog((prev) => [entry, ...prev].slice(0, MAX_OPCODE_ROWS));
  }, []);

  const handleIncomingTelemetry = useCallback(
    (sample: TelemetrySample) => {
      setLiveSample(sample);

      if (!loggingEnabledRef.current) return;

      setLiveSession((prev) => {
        if (!prev) return prev;
        const nextSamples = [...prev.samples, sample];
        const updated: ChargeSession = {
          ...prev,
          endedAt: sample.timestamp,
          samples: nextSamples,
          summary: computeSessionSummary(nextSamples),
        };
        liveSessionRef.current = updated;

        samplesSinceSaveRef.current += 1;
        if (samplesSinceSaveRef.current >= 5 || nextSamples.length === 1) {
          samplesSinceSaveRef.current = 0;
          saveSessionToDb(updated)
            .then(() => refreshSavedSessions())
            .catch(() => {});
        }
        return updated;
      });
    },
    [refreshSavedSessions]
  );

  // Instantiate BLE client once
  useEffect(() => {
    const client = new IsdtBleClient(
      {
        onStateChange: (state, msg) => {
          setConnState(state);
          if (msg) setStatusMessage(msg);
        },
        onDeviceInfo: (name, info) => {
          setDeviceName(name);
          setHwInfo(info);
          setLiveSession((prev) =>
            prev ? { ...prev, deviceName: name, hardwareInfo: info } : prev
          );
        },
        onTelemetry: handleIncomingTelemetry,
        onOpcode: handleIncomingOpcode,
      },
      settings
    );
    clientRef.current = client;
    setClientUuidHex(client.getClientUuidHex());

    return () => {
      client.disconnect().catch(() => {});
      demoRef.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdateSettings = (next: BleSettings) => {
    setSettings(next);
    clientRef.current?.updateSettings(next);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const startFreshSession = useCallback(
    (devName: string, info: HardwareInfo | null, isDemo: boolean) => {
      const sess = createNewSession(devName, info, isDemo);
      liveSessionRef.current = sess;
      samplesSinceSaveRef.current = 0;
      setLiveSession(sess);
      setViewingSession(null);
      setLoggingEnabled(true);
      clientRef.current?.setSessionStart(sess.startedAt);
      return sess;
    },
    []
  );

  const handleConnectBle = async () => {
    demoRef.current?.stop();
    const sess = startFreshSession('ISDT 608PD', null, false);
    try {
      await clientRef.current?.connect();
    } catch {
      // If user cancelled before any samples, clear empty session
      if (sess.samples.length === 0) {
        setLiveSession(null);
      }
    }
  };

  const handleStartDemo = async () => {
    if (connState === 'connected' || connState === 'reconnecting' || connState === 'pairing') {
      await clientRef.current?.disconnect();
    }
    demoRef.current?.stop();

    const sess = startFreshSession('ISDT 608PD (Simulated)', null, true);
    const sim = new IsdtDemoSimulator({
      onDeviceInfo: (name, info) => {
        setDeviceName(name);
        setHwInfo(info);
        setLiveSession((prev) =>
          prev ? { ...prev, deviceName: name, hardwareInfo: info } : prev
        );
      },
      onTelemetry: handleIncomingTelemetry,
      onOpcode: handleIncomingOpcode,
    });
    sim.setSpeed(demoSpeed);
    demoRef.current = sim;
    setConnState('demo');
    setStatusMessage('Demo Mode — simulating 6S 1500mAh LiPo CC→CV charge cycle via real ISDT frames');
    sim.start(sess.startedAt);
  };

  const handleDisconnect = async () => {
    if (liveSessionRef.current && liveSessionRef.current.samples.length > 0) {
      await saveSessionToDb(liveSessionRef.current).catch(() => {});
      await refreshSavedSessions();
    }

    if (connState === 'demo') {
      demoRef.current?.stop();
      demoRef.current = null;
      setConnState('disconnected');
      setStatusMessage('Demo stopped — session saved');
      return;
    }

    await clientRef.current?.disconnect();
  };

  const handleNewSession = async () => {
    if (liveSessionRef.current && liveSessionRef.current.samples.length > 0) {
      await saveSessionToDb(liveSessionRef.current).catch(() => {});
      await refreshSavedSessions();
    }
    const isDemo = connState === 'demo';
    const sess = startFreshSession(deviceName, hwInfo, isDemo);
    if (isDemo) {
      demoRef.current?.start(sess.startedAt);
    }
  };

  const handleRenameSession = (newName: string) => {
    if (viewingSession) {
      const updated = { ...viewingSession, name: newName };
      setViewingSession(updated);
      saveSessionToDb(updated).then(refreshSavedSessions).catch(() => {});
    } else if (liveSession) {
      const updated = { ...liveSession, name: newName };
      setLiveSession(updated);
      if (updated.samples.length > 0) {
        saveSessionToDb(updated).then(refreshSavedSessions).catch(() => {});
      }
    }
  };

  const handleDeleteSession = async (id: string) => {
    await deleteSessionFromDb(id);
    if (viewingSession?.id === id) setViewingSession(null);
    await refreshSavedSessions();
  };

  const handleImportSession = async (imported: ChargeSession) => {
    await saveSessionToDb(imported);
    await refreshSavedSessions();
    setViewingSession(imported);
    setActiveTab('dashboard');
  };

  const handleChangeDemoSpeed = (speed: number) => {
    setDemoSpeed(speed);
    demoRef.current?.setSpeed(speed);
  };

  // Determine which session / sample is currently displayed in the Dashboard
  const displayedSession = viewingSession ?? liveSession;
  const displayedSamples = displayedSession?.samples ?? [];
  const displayedSample = useMemo(() => {
    if (viewingSession) {
      return viewingSession.samples.length > 0
        ? viewingSession.samples[viewingSession.samples.length - 1]
        : null;
    }
    return liveSample;
  }, [viewingSession, liveSample]);

  const bleSupported = isWebBluetoothSupported();
  const isConnectedOrDemo =
    connState === 'connected' ||
    connState === 'demo' ||
    connState === 'pairing' ||
    connState === 'reconnecting';

  const statusLabelMap: Record<ConnectionState, string> = {
    disconnected: 'Disconnected',
    connecting: 'Connecting...',
    pairing: 'Confirm on 608PD',
    connected: 'Connected',
    reconnecting: 'Reconnecting...',
    demo: 'Demo Mode',
  };

  return (
    <div className="app-shell">
      {/* Top Header */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Zap size={20} />
          </div>
          <div>
            <h1 className="brand-title">
              ISDT 608PD Telemetry &amp; Logger
              {hwInfo && (
                <span className="hw-badge mono">
                  HW {hwInfo.hwVersion} · FW {hwInfo.fwVersion}
                </span>
              )}
            </h1>
            <div className="brand-sub">{statusMessage}</div>
          </div>
        </div>

        <div className="topbar-controls">
          <span className={`status-pill ${connState}`}>
            <span className="status-dot" />
            {statusLabelMap[connState]}
          </span>

          {connState === 'demo' && (
            <div className="demo-speed-group" title="Simulation speed multiplier">
              <span>Speed</span>
              {[1, 10, 60].map((spd) => (
                <button
                  key={spd}
                  type="button"
                  className={`speed-btn ${demoSpeed === spd ? 'active' : ''}`}
                  onClick={() => handleChangeDemoSpeed(spd)}
                >
                  {spd}×
                </button>
              ))}
            </div>
          )}

          {!isConnectedOrDemo ? (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleConnectBle}
                disabled={!bleSupported}
                title={
                  bleSupported
                    ? 'Connect to ISDT 608PD over Web Bluetooth'
                    : 'Web Bluetooth requires Chrome, Edge, or Opera'
                }
              >
                <Bluetooth size={15} /> Connect 608PD
              </button>
              <button type="button" className="btn btn-demo" onClick={handleStartDemo}>
                <Play size={14} /> Demo Mode
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-danger" onClick={handleDisconnect}>
              <BluetoothOff size={15} /> {connState === 'demo' ? 'Stop Demo' : 'Disconnect'}
            </button>
          )}

          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setSettingsOpen(true)}
            title="BLE & Protocol Settings"
            aria-label="BLE and Protocol Settings"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      {/* Contextual Alerts */}
      {!bleSupported && (
        <div className="banner banner-warn">
          <div className="banner-left">
            <AlertTriangle size={16} />
            <span>
              Web Bluetooth is unavailable in this browser. Open this app in{' '}
              <strong>Chrome, Edge, or Opera</strong> (desktop or Android) over{' '}
              <code className="mono">localhost</code> or <code className="mono">HTTPS</code> to connect to a physical ISDT 608PD — or try <strong>Demo Mode</strong> now.
            </span>
          </div>
        </div>
      )}

      {connState === 'pairing' && (
        <div className="banner banner-warn">
          <div className="banner-left">
            <Bluetooth size={16} />
            <span>
              <strong>Pairing Required:</strong> Press any button on your ISDT 608PD to confirm the Bluetooth bind handshake.
            </span>
          </div>
        </div>
      )}

      {viewingSession && (
        <div className="banner banner-info">
          <div className="banner-left">
            <Info size={16} />
            <span>
              Inspecting saved session <strong>{viewingSession.name}</strong> (
              {viewingSession.samples.length.toLocaleString()} samples)
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setViewingSession(null)}
          >
            Return to Live View
          </button>
        </div>
      )}

      {/* Navigation Tabs + Active Session Controls */}
      <div className="nav-row">
        <nav className="tabs" aria-label="Views">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <Activity size={14} /> Telemetry &amp; Graphs
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'sessions' ? 'active' : ''}`}
            onClick={() => setActiveTab('sessions')}
          >
            <History size={14} /> Saved Sessions
            <span className="tab-count mono">{savedSessions.length}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'opcodes' ? 'active' : ''}`}
            onClick={() => setActiveTab('opcodes')}
          >
            <Terminal size={14} /> Opcode Log
            <span className="tab-count mono">{opcodeLog.length}</span>
          </button>
        </nav>

        <div className="session-bar">
          {!viewingSession && isConnectedOrDemo && loggingEnabled && (
            <span className="rec-badge mono">
              <span className="rec-dot" />
              LOG {displayedSamples.length}
            </span>
          )}

          {displayedSession && (
            <input
              type="text"
              className="session-input"
              value={displayedSession.name}
              onChange={(e) => handleRenameSession(e.target.value)}
              placeholder="Session name..."
              aria-label="Charge session name"
            />
          )}

          {!viewingSession && isConnectedOrDemo && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setLoggingEnabled((v) => !v)}
              >
                {loggingEnabled ? <Pause size={13} /> : <Play size={13} />}
                {loggingEnabled ? 'Pause Log' : 'Resume Log'}
              </button>
              <button type="button" className="btn btn-sm" onClick={handleNewSession}>
                <Plus size={13} /> New Log
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-sm"
            disabled={!displayedSession || displayedSession.samples.length === 0}
            onClick={() => displayedSession && exportSessionCsv(displayedSession)}
          >
            <FileSpreadsheet size={13} /> CSV
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!displayedSession || displayedSession.samples.length === 0}
            onClick={() => displayedSession && exportSessionJson(displayedSession)}
          >
            <Download size={13} /> JSON
          </button>
        </div>
      </div>

      {/* Main Content */}
      {activeTab === 'dashboard' && (
        <>
          <div className="hero-grid">
            <ChargerDisplayCard sample={displayedSample} />
            <CellMonitor sample={displayedSample} />
          </div>
          <ChargeCharts samples={displayedSamples} />
        </>
      )}

      {activeTab === 'sessions' && (
        <SessionsPanel
          sessions={savedSessions}
          activeSessionId={liveSession?.id ?? null}
          viewingSessionId={viewingSession?.id ?? null}
          onSelectSession={(sess) => {
            setViewingSession(sess);
            setActiveTab('dashboard');
          }}
          onDeleteSession={handleDeleteSession}
          onImportSession={handleImportSession}
        />
      )}

      {activeTab === 'opcodes' && (
        <OpcodeLogPanel
          entries={opcodeLog}
          paused={opcodePaused}
          connected={connState === 'connected'}
          onTogglePause={() => setOpcodePaused((p) => !p)}
          onClear={() => setOpcodeLog([])}
          onQuerySettings={async () => {
            await clientRef.current?.querySettings();
          }}
          onQueryPresets={async () => {
            await clientRef.current?.queryPresets();
          }}
          onStopTask={async () => {
            await clientRef.current?.stopTask();
          }}
          onSendRaw={async (cmd, payload) => {
            await clientRef.current?.sendRawCommand(cmd, payload);
          }}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        clientUuidHex={clientUuidHex}
        onClose={() => setSettingsOpen(false)}
        onChange={handleUpdateSettings}
        onRegenerateUuid={() => {
          if (clientRef.current) {
            setClientUuidHex(clientRef.current.resetClientUuid());
          }
        }}
      />
    </div>
  );
}
