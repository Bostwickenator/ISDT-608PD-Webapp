import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryCharging,
  Bluetooth,
  BluetoothOff,
  BookOpen,
  CheckCircle2,
  Circle,
  Download,
  FileSpreadsheet,
  History,
  Info,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings,
  SkipForward,
  Smartphone,
  Square,
  Sun,
  Terminal,
  WifiOff,
  Zap,
} from 'lucide-react';
import { usePwaStatus } from './pwa';
import { useWakeLock } from './hooks/useWakeLock';
import { IsdtDemoSimulator } from './ble/demoSimulator';
import {
  DEFAULT_BLE_SETTINGS,
  IsdtBleClient,
  isWebBluetoothSupported,
} from './ble/isdtClient';
import { formatDuration } from './ble/isdtProtocol';
import { estimateChargeCompletion } from './ble/telemetryMath';
import type {
  BatteryPack,
  BleSettings,
  ChargeSession,
  ConnectionState,
  HardwareInfo,
  OpcodeLogEntry,
  TelemetrySample,
} from './ble/types';
import { AcknowledgementsModal } from './components/AcknowledgementsModal';
import { CellMonitor } from './components/CellMonitor';
import { ChargeCharts } from './components/ChargeCharts';
import { ChargerDisplayCard } from './components/ChargerDisplayCard';
import { OpcodeLogPanel } from './components/OpcodeLogPanel';
import { PackManagerModal } from './components/PackManagerModal';
import { SessionsPanel } from './components/SessionsPanel';
import { SettingsModal } from './components/SettingsModal';
import {
  INITIAL_RECORDING_STATE,
  evaluateRecordingTransition,
  getTaskSessionLabel,
  hasBatteryAttached,
  isActiveTaskCategory,
  type RecordingState,
} from './store/recordingController';
import {
  computeSessionSummary,
  createNewSession,
  createPackInDb,
  deletePackFromDb,
  deleteSessionFromDb,
  exportSessionCsv,
  exportSessionJson,
  listPacksFromDb,
  listSessionsFromDb,
  partitionPacksByCellCount,
  saveSessionToDb,
  updatePackInDb,
  type NewBatteryPackInput,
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
  const { offlineReady, isOnline, canInstall, promptInstall } = usePwaStatus();
  const [offlineBannerDismissed, setOfflineBannerDismissed] = useState(false);

  const [settings, setSettings] = useState<BleSettings>(loadSavedSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ackOpen, setAckOpen] = useState(false);
  const [packModalOpen, setPackModalOpen] = useState(false);
  const [packModalAssignOnCreate, setPackModalAssignOnCreate] = useState(false);
  const [dismissedPackPromptKey, setDismissedPackPromptKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');

  const [connState, setConnState] = useState<ConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState('Ready — connect your ISDT 608PD or try Demo Mode');
  const [deviceName, setDeviceName] = useState('ISDT 608PD');
  const [hwInfo, setHwInfo] = useState<HardwareInfo | null>(null);
  const [clientUuidHex, setClientUuidHex] = useState('');

  // Live telemetry & logging session
  const [liveSession, setLiveSession] = useState<ChargeSession | null>(null);
  const [liveSample, setLiveSample] = useState<TelemetrySample | null>(null);
  const [recordingState, setRecordingState] = useState<RecordingState>(INITIAL_RECORDING_STATE);
  const [stagedPack, setStagedPack] = useState<BatteryPack | null>(null);
  const [demoSpeed, setDemoSpeed] = useState<number>(10);

  // Saved battery packs & historical sessions
  const [savedPacks, setSavedPacks] = useState<BatteryPack[]>([]);
  const [savedSessions, setSavedSessions] = useState<ChargeSession[]>([]);
  const [viewingSession, setViewingSession] = useState<ChargeSession | null>(null);

  // Saved-session replay state (for evaluating ETA & watching real logs unfold)
  const [replayCount, setReplayCount] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(20);
  const [replayRunId, setReplayRunId] = useState(0);
  const [replayCapOverride, setReplayCapOverride] = useState('');
  const replayElapsedRef = useRef(0);

  // Opcode diagnostic log
  const [opcodeLog, setOpcodeLog] = useState<OpcodeLogEntry[]>([]);
  const [opcodePaused, setOpcodePaused] = useState(false);

  const clientRef = useRef<IsdtBleClient | null>(null);
  const demoRef = useRef<IsdtDemoSimulator | null>(null);
  const recordingStateRef = useRef<RecordingState>(INITIAL_RECORDING_STATE);
  const autoRecordTasksRef = useRef(settings.autoRecordTasks);
  const stagedPackRef = useRef<BatteryPack | null>(null);
  const deviceNameRef = useRef(deviceName);
  const hwInfoRef = useRef<HardwareInfo | null>(hwInfo);
  const isDemoRef = useRef(false);
  const opcodePausedRef = useRef(opcodePaused);
  const liveSessionRef = useRef<ChargeSession | null>(null);
  const liveSampleRef = useRef<TelemetrySample | null>(null);
  const samplesSinceSaveRef = useRef(0);

  const setRecording = useCallback((next: RecordingState) => {
    recordingStateRef.current = next;
    setRecordingState(next);
  }, []);

  useEffect(() => {
    autoRecordTasksRef.current = settings.autoRecordTasks;
  }, [settings.autoRecordTasks]);

  useEffect(() => {
    stagedPackRef.current = stagedPack;
  }, [stagedPack]);

  useEffect(() => {
    deviceNameRef.current = deviceName;
  }, [deviceName]);

  useEffect(() => {
    hwInfoRef.current = hwInfo;
  }, [hwInfo]);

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

  const refreshSavedPacks = useCallback(async () => {
    try {
      const list = await listPacksFromDb();
      setSavedPacks(list);
    } catch {
      // ignore IndexedDB errors in private mode
    }
  }, []);

  useEffect(() => {
    refreshSavedSessions();
    refreshSavedPacks();
  }, [refreshSavedSessions, refreshSavedPacks]);

  const handleIncomingOpcode = useCallback((entry: OpcodeLogEntry) => {
    if (opcodePausedRef.current) return;
    setOpcodeLog((prev) => [entry, ...prev].slice(0, MAX_OPCODE_ROWS));
  }, []);

  const flushSessionToDb = useCallback(
    async (session: ChargeSession | null) => {
      if (!session || session.samples.length === 0) return;
      samplesSinceSaveRef.current = 0;
      try {
        await saveSessionToDb(session);
        await refreshSavedSessions();
      } catch {
        // ignore storage errors
      }
    },
    [refreshSavedSessions]
  );

  const appendSampleToLiveSession = useCallback(
    (sample: TelemetrySample, forceSave = false) => {
      const prev = liveSessionRef.current;
      if (!prev) return;

      const isFirstSample = prev.samples.length === 0;
      let startedAt = prev.startedAt;
      let sampleToLog = sample;

      // Anchor session start to the first sample so non-demo graphs start cleanly at 00:00:00
      if (isFirstSample && !prev.isDemo) {
        startedAt = sample.timestamp;
        sampleToLog = { ...sample, elapsedSec: 0 };
        clientRef.current?.setSessionStart(startedAt);
      }

      const nextSamples = [...prev.samples, sampleToLog];
      const updated: ChargeSession = {
        ...prev,
        startedAt,
        endedAt: sampleToLog.timestamp,
        samples: nextSamples,
        summary: computeSessionSummary(nextSamples),
      };
      liveSessionRef.current = updated;
      setLiveSession(updated);

      samplesSinceSaveRef.current += 1;
      if (forceSave || samplesSinceSaveRef.current >= 5 || nextSamples.length === 1) {
        samplesSinceSaveRef.current = 0;
        saveSessionToDb(updated)
          .then(() => refreshSavedSessions())
          .catch(() => {});
      }
    },
    [refreshSavedSessions]
  );

  const createLiveSession = useCallback(
    (taskLabel: string, pack: BatteryPack | null, isDemo: boolean) => {
      const sess = createNewSession(
        deviceNameRef.current,
        hwInfoRef.current,
        isDemo,
        undefined,
        pack,
        taskLabel
      );
      liveSessionRef.current = sess;
      samplesSinceSaveRef.current = 0;
      setLiveSession(sess);
      setViewingSession(null);
      setDismissedPackPromptKey(null);
      clientRef.current?.setSessionStart(sess.startedAt);
      return sess;
    },
    []
  );

  const handleIncomingTelemetry = useCallback(
    (sample: TelemetrySample) => {
      liveSampleRef.current = sample;
      setLiveSample(sample);

      const { nextState, action } = evaluateRecordingTransition(
        recordingStateRef.current,
        sample,
        autoRecordTasksRef.current
      );

      if (nextState !== recordingStateRef.current) {
        setRecording(nextState);
      }

      // If battery is unplugged while not recording, clear staged pack so the next pack prompts fresh
      if (nextState.mode === 'idle' && !hasBatteryAttached(sample) && stagedPackRef.current) {
        stagedPackRef.current = null;
        setStagedPack(null);
      }

      if (action.type === 'ignore') {
        return;
      }

      if (action.type === 'start_new_auto') {
        // Save any prior session before starting a new auto-recorded session
        if (liveSessionRef.current && liveSessionRef.current.samples.length > 0) {
          void flushSessionToDb(liveSessionRef.current);
        }

        // Inherit staged pack only if its cell count matches the detected pack (or is unspecified)
        const candidatePack = stagedPackRef.current;
        const packMatches =
          candidatePack != null &&
          (candidatePack.cellCount === 0 ||
            sample.cellCount === 0 ||
            candidatePack.cellCount === sample.cellCount);
        const packToUse = packMatches ? candidatePack : null;
        if (!packMatches && candidatePack) {
          stagedPackRef.current = null;
          setStagedPack(null);
        }

        createLiveSession(action.taskLabel, packToUse, isDemoRef.current);
        appendSampleToLiveSession(sample, true);
        return;
      }

      if (action.type === 'append') {
        if (!liveSessionRef.current) {
          createLiveSession('Manual Log', stagedPackRef.current, isDemoRef.current);
        }
        appendSampleToLiveSession(sample, false);
        return;
      }

      if (action.type === 'finish_and_append') {
        appendSampleToLiveSession(sample, true);
        return;
      }

      if (action.type === 'finish_without_append') {
        void flushSessionToDb(liveSessionRef.current);
      }
    },
    [setRecording, flushSessionToDb, createLiveSession, appendSampleToLiveSession]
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

  const handleConnectBle = async () => {
    demoRef.current?.stop();
    isDemoRef.current = false;
    deviceNameRef.current = 'ISDT 608PD';
    hwInfoRef.current = null;
    setDeviceName('ISDT 608PD');
    setHwInfo(null);
    liveSampleRef.current = null;
    setLiveSample(null);
    liveSessionRef.current = null;
    setLiveSession(null);
    stagedPackRef.current = null;
    setStagedPack(null);
    setViewingSession(null);
    setDismissedPackPromptKey(null);
    setRecording(INITIAL_RECORDING_STATE);

    try {
      await clientRef.current?.connect();
    } catch {
      // ignore user cancel or connect failure
    }
  };

  const handleStartDemo = async () => {
    if (connState === 'connected' || connState === 'reconnecting' || connState === 'pairing') {
      await clientRef.current?.disconnect();
    }
    demoRef.current?.stop();

    isDemoRef.current = true;
    deviceNameRef.current = 'ISDT 608PD (Simulated)';
    hwInfoRef.current = null;
    setDeviceName('ISDT 608PD (Simulated)');
    setHwInfo(null);
    liveSampleRef.current = null;
    setLiveSample(null);
    liveSessionRef.current = null;
    setLiveSession(null);
    stagedPackRef.current = null;
    setStagedPack(null);
    setViewingSession(null);
    setDismissedPackPromptKey(null);
    setRecording(INITIAL_RECORDING_STATE);

    const sim = new IsdtDemoSimulator({
      onDeviceInfo: (name, info) => {
        deviceNameRef.current = name;
        hwInfoRef.current = info;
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
    setStatusMessage('Demo Mode — simulating 6S 1500mAh LiPo CC→CV→Done charge cycle');
    sim.start(Date.now());
  };

  const handleDisconnect = async () => {
    await flushSessionToDb(liveSessionRef.current);
    setRecording(INITIAL_RECORDING_STATE);

    if (connState === 'demo') {
      demoRef.current?.stop();
      demoRef.current = null;
      isDemoRef.current = false;
      setConnState('disconnected');
      setStatusMessage('Demo stopped — session saved');
      return;
    }

    await clientRef.current?.disconnect();
  };

  const handleStartManualRecording = async () => {
    await flushSessionToDb(liveSessionRef.current);
    const currentSample = liveSampleRef.current;
    const taskLabel =
      currentSample && isActiveTaskCategory(currentSample.workCategory)
        ? getTaskSessionLabel(currentSample.workCategory)
        : 'Manual Log';

    setRecording({
      mode: 'manual',
      activeTask: null,
      suppressedTask: null,
      consecutiveIdleCount: 0,
      lastStopReason: null,
    });

    createLiveSession(taskLabel, stagedPackRef.current, isDemoRef.current);
    if (currentSample) {
      appendSampleToLiveSession(currentSample, true);
    }
  };

  const handleStopRecording = async () => {
    await flushSessionToDb(liveSessionRef.current);
    const currentCat = liveSampleRef.current?.workCategory;
    const suppressedTask = currentCat && isActiveTaskCategory(currentCat) ? currentCat : null;

    setRecording({
      mode: 'idle',
      activeTask: null,
      suppressedTask,
      consecutiveIdleCount: 0,
      lastStopReason: 'stopped_by_user',
    });
  };

  const handleNewSession = async () => {
    await flushSessionToDb(liveSessionRef.current);
    const isDemo = connState === 'demo';
    const currentSample = liveSampleRef.current;

    if (isDemo) {
      liveSessionRef.current = null;
      setLiveSession(null);
      setRecording(INITIAL_RECORDING_STATE);
      demoRef.current?.start(Date.now());
      return;
    }

    const wasManual = recordingStateRef.current.mode === 'manual';
    const currentCat = currentSample?.workCategory;
    const taskLabel =
      currentCat && isActiveTaskCategory(currentCat)
        ? getTaskSessionLabel(currentCat)
        : 'Manual Log';

    if (wasManual || !currentCat || !isActiveTaskCategory(currentCat)) {
      setRecording({
        mode: 'manual',
        activeTask: null,
        suppressedTask: null,
        consecutiveIdleCount: 0,
        lastStopReason: null,
      });
    } else {
      setRecording({
        mode: 'auto',
        activeTask: currentCat,
        suppressedTask: null,
        consecutiveIdleCount: 0,
        lastStopReason: null,
      });
    }

    createLiveSession(taskLabel, stagedPackRef.current, false);
    if (currentSample) {
      appendSampleToLiveSession(currentSample, true);
    }
  };

  const handleRenameSession = (newName: string) => {
    if (viewingSession) {
      const updated = { ...viewingSession, name: newName };
      setViewingSession(updated);
      saveSessionToDb(updated).then(refreshSavedSessions).catch(() => {});
    } else if (liveSession) {
      const updated = { ...liveSession, name: newName };
      liveSessionRef.current = updated;
      setLiveSession(updated);
      if (updated.samples.length > 0) {
        saveSessionToDb(updated).then(refreshSavedSessions).catch(() => {});
      }
    }
  };

  const handleAssignPackToDisplayedSession = useCallback(
    (pack: BatteryPack | null) => {
      const packId = pack ? pack.id : null;
      const packName = pack ? pack.name : null;
      const packCapacityMah = pack?.capacityMah ?? null;

      if (viewingSession) {
        const updated = { ...viewingSession, packId, packName, packCapacityMah };
        setViewingSession(updated);
        saveSessionToDb(updated).then(refreshSavedSessions).catch(() => {});
      } else {
        stagedPackRef.current = pack;
        setStagedPack(pack);
        if (liveSessionRef.current) {
          const updated = { ...liveSessionRef.current, packId, packName, packCapacityMah };
          liveSessionRef.current = updated;
          setLiveSession(updated);
          if (updated.samples.length > 0) {
            saveSessionToDb(updated).then(refreshSavedSessions).catch(() => {});
          }
        }
      }
    },
    [viewingSession, refreshSavedSessions]
  );

  const handleAssignPackToSessionId = useCallback(
    async (sessionId: string, pack: BatteryPack | null) => {
      const packId = pack ? pack.id : null;
      const packName = pack ? pack.name : null;
      const packCapacityMah = pack?.capacityMah ?? null;

      const target = savedSessions.find((s) => s.id === sessionId);
      if (target) {
        const updated = { ...target, packId, packName, packCapacityMah };
        await saveSessionToDb(updated).catch(() => {});
      }

      if (liveSessionRef.current?.id === sessionId) {
        const updatedLive = { ...liveSessionRef.current, packId, packName, packCapacityMah };
        liveSessionRef.current = updatedLive;
        setLiveSession(updatedLive);
      }
      if (viewingSession?.id === sessionId) {
        setViewingSession((prev) =>
          prev ? { ...prev, packId, packName, packCapacityMah } : prev
        );
      }

      await refreshSavedSessions();
    },
    [savedSessions, viewingSession, refreshSavedSessions]
  );

  const handleCreatePack = useCallback(
    async (input: NewBatteryPackInput, assignToActive: boolean) => {
      const created = await createPackInDb(input);
      await refreshSavedPacks();
      if (assignToActive) {
        handleAssignPackToDisplayedSession(created);
      }
    },
    [refreshSavedPacks, handleAssignPackToDisplayedSession]
  );

  const handleUpdatePack = useCallback(
    async (pack: BatteryPack) => {
      const updated = await updatePackInDb(pack);
      await refreshSavedPacks();

      // Keep packName in sync on any sessions referencing this numeric packId
      const matchingSessions = savedSessions.filter((s) => s.packId === updated.id);
      for (const s of matchingSessions) {
        if (s.packName !== updated.name) {
          await saveSessionToDb({ ...s, packName: updated.name }).catch(() => {});
        }
      }
      if (liveSessionRef.current?.packId === updated.id) {
        const nextLive = { ...liveSessionRef.current, packName: updated.name };
        liveSessionRef.current = nextLive;
        setLiveSession(nextLive);
      }
      if (viewingSession?.packId === updated.id) {
        setViewingSession((prev) => (prev ? { ...prev, packName: updated.name } : prev));
      }
      if (matchingSessions.length > 0) {
        await refreshSavedSessions();
      }
    },
    [refreshSavedPacks, refreshSavedSessions, savedSessions, viewingSession]
  );

  const handleDeletePack = useCallback(
    async (id: number) => {
      await deletePackFromDb(id);
      await refreshSavedPacks();
    },
    [refreshSavedPacks]
  );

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

  // Reset replay whenever switching away from or between saved sessions
  useEffect(() => {
    setReplayCount(null);
    setReplayPlaying(false);
    setReplayCapOverride('');
    setReplayRunId((n) => n + 1);
    replayElapsedRef.current = 0;
  }, [viewingSession?.id]);

  // Advance replay smoothly along the session's real elapsedSec timeline
  useEffect(() => {
    if (!replayPlaying || !viewingSession || viewingSession.samples.length === 0) {
      return;
    }

    const allSamples = viewingSession.samples;
    const tickMs = 100;
    const timer = setInterval(() => {
      replayElapsedRef.current += (tickMs / 1000) * replaySpeed;
      setReplayCount((prev) => {
        const cur = prev ?? 1;
        let next = cur;
        while (
          next < allSamples.length &&
          allSamples[next].elapsedSec <= replayElapsedRef.current
        ) {
          next++;
        }
        // Ensure progress even if consecutive samples share identical elapsedSec
        if (next === cur && cur < allSamples.length && replaySpeed >= 10) {
          const gap = allSamples[cur].elapsedSec - replayElapsedRef.current;
          if (gap <= 0) next = cur + 1;
        }
        if (next >= allSamples.length) {
          setReplayPlaying(false);
          return allSamples.length;
        }
        return next;
      });
    }, tickMs);

    return () => clearInterval(timer);
  }, [replayPlaying, viewingSession, replaySpeed]);

  const handleToggleReplay = () => {
    if (!viewingSession || viewingSession.samples.length < 2) return;
    if (replayPlaying) {
      setReplayPlaying(false);
      return;
    }
    const atEndOrFull = replayCount == null || replayCount >= viewingSession.samples.length;
    if (atEndOrFull) {
      setReplayRunId((n) => n + 1);
      setReplayCount(1);
      replayElapsedRef.current = viewingSession.samples[0].elapsedSec;
    } else {
      replayElapsedRef.current =
        viewingSession.samples[Math.max(0, replayCount - 1)].elapsedSec;
    }
    setReplayPlaying(true);
  };

  const handleRestartReplay = () => {
    if (!viewingSession || viewingSession.samples.length === 0) return;
    setReplayRunId((n) => n + 1);
    setReplayCount(1);
    replayElapsedRef.current = viewingSession.samples[0].elapsedSec;
    setReplayPlaying(true);
  };

  const handleExitReplayToFull = () => {
    setReplayPlaying(false);
    setReplayCount(null);
    setReplayRunId((n) => n + 1);
  };

  const handleScrubReplay = (nextCount: number) => {
    if (!viewingSession || viewingSession.samples.length === 0) return;
    const clamped = Math.max(1, Math.min(viewingSession.samples.length, nextCount));
    if (replayCount != null && clamped < replayCount) {
      // Scrubbing backwards resets chart ETA axis lock cleanly
      setReplayRunId((n) => n + 1);
    }
    setReplayCount(clamped);
    replayElapsedRef.current = viewingSession.samples[clamped - 1].elapsedSec;
  };

  // Determine which session / sample is currently displayed in the Dashboard
  const isReplayingSaved = viewingSession != null && replayCount != null;
  const displayedSession = viewingSession ?? liveSession;
  const displayedSamples = useMemo(() => {
    if (!displayedSession) return [];
    if (viewingSession && replayCount != null) {
      return viewingSession.samples.slice(0, replayCount);
    }
    return displayedSession.samples;
  }, [displayedSession, viewingSession, replayCount]);

  const displayedSample = useMemo(() => {
    if (viewingSession) {
      return displayedSamples.length > 0
        ? displayedSamples[displayedSamples.length - 1]
        : null;
    }
    return liveSample;
  }, [viewingSession, displayedSamples, liveSample]);

  // Actual duration of the saved session (end of last active task sample, or full session end)
  const viewingActualTotalSec = useMemo(() => {
    if (!viewingSession || viewingSession.samples.length === 0) return 0;
    const arr = viewingSession.samples;
    for (let i = arr.length - 1; i >= 0; i--) {
      if (isActiveTaskCategory(arr[i].workCategory)) {
        return arr[i].elapsedSec;
      }
    }
    return arr[arr.length - 1].elapsedSec;
  }, [viewingSession]);

  const bleSupported = isWebBluetoothSupported();
  const isConnectedOrDemo =
    connState === 'connected' ||
    connState === 'demo' ||
    connState === 'pairing' ||
    connState === 'reconnecting';

  const wakeLock = useWakeLock(settings.keepScreenAwake && isConnectedOrDemo);

  const packsById = useMemo(() => new Map(savedPacks.map((p) => [p.id, p])), [savedPacks]);
  const detectedCellCount = liveSample && liveSample.cellCount > 0 ? liveSample.cellCount : 0;
  const detectedChemistry = liveSample?.batteryType || 'LiPo';
  const displayedCellCount =
    displayedSample && displayedSample.cellCount > 0
      ? displayedSample.cellCount
      : displayedSession?.summary.cellCount ?? 0;

  const { matching: matchingPacks, other: otherPacks } = useMemo(
    () => partitionPacksByCellCount(savedPacks, displayedCellCount),
    [savedPacks, displayedCellCount]
  );

  const { matching: detectedMatchingPacks } = useMemo(
    () => partitionPacksByCellCount(savedPacks, detectedCellCount),
    [savedPacks, detectedCellCount]
  );

  const assignedLivePack =
    liveSession?.packId != null
      ? packsById.get(liveSession.packId) ?? null
      : stagedPack != null
        ? packsById.get(stagedPack.id) ?? stagedPack
        : null;
  const livePackCellMismatch =
    !viewingSession &&
    isConnectedOrDemo &&
    detectedCellCount > 0 &&
    assignedLivePack != null &&
    assignedLivePack.cellCount > 0 &&
    assignedLivePack.cellCount !== detectedCellCount;

  const packPromptKey =
    isConnectedOrDemo && detectedCellCount > 0
      ? `${liveSession?.id ?? 'standby'}:${detectedCellCount}:${livePackCellMismatch ? 'mismatch' : 'unassigned'}`
      : null;

  const showDetectedPackPrompt =
    !viewingSession &&
    isConnectedOrDemo &&
    detectedCellCount > 0 &&
    (assignedLivePack == null || livePackCellMismatch) &&
    dismissedPackPromptKey !== packPromptKey;

  const displayedHasArchivedPack =
    Boolean(displayedSession?.packName) &&
    !(displayedSession?.packId != null && packsById.has(displayedSession.packId));

  const selectedDisplayedPackVal = viewingSession
    ? viewingSession.packId != null && packsById.has(viewingSession.packId)
      ? String(viewingSession.packId)
      : displayedHasArchivedPack
        ? '__archived__'
        : ''
    : assignedLivePack && packsById.has(assignedLivePack.id)
      ? String(assignedLivePack.id)
      : displayedHasArchivedPack
        ? '__archived__'
        : '';

  const isRecording = recordingState.mode !== 'idle';

  const displayedPackCapacityMah = useMemo(() => {
    if (isReplayingSaved && replayCapOverride.trim() !== '') {
      const parsed = Number(replayCapOverride);
      if (Number.isFinite(parsed) && parsed >= 50) return parsed;
    }
    const packId = displayedSession?.packId ?? assignedLivePack?.id ?? null;
    const packFromDb = packId != null ? packsById.get(packId) : null;
    if (packFromDb?.capacityMah) return packFromDb.capacityMah;
    if (displayedSession?.packCapacityMah) return displayedSession.packCapacityMah;
    if (displayedSession?.isDemo || connState === 'demo') return 1500;
    return null;
  }, [isReplayingSaved, replayCapOverride, displayedSession, assignedLivePack, packsById, connState]);

  const chargeEta = useMemo(
    () =>
      viewingSession && !isReplayingSaved
        ? null
        : estimateChargeCompletion(displayedSamples, displayedPackCapacityMah),
    [viewingSession, isReplayingSaved, displayedSamples, displayedPackCapacityMah]
  );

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

          {!isOnline && (
            <span className="offline-pill" title="Working offline — Bluetooth and IndexedDB logging continue normally">
              <WifiOff size={13} /> Offline
            </span>
          )}

          {wakeLock.isActive && (
            <span
              className="awake-pill"
              title="Screen Wake Lock active — keeping screen awake while connected"
            >
              <Sun size={13} /> Awake
            </span>
          )}

          {canInstall && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={promptInstall}
              title="Install ISDT 608PD Logger for offline use"
            >
              <Smartphone size={14} /> Install App
            </button>
          )}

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
      {offlineReady && !offlineBannerDismissed && (
        <div className="banner banner-info">
          <div className="banner-left">
            <CheckCircle2 size={16} />
            <span>
              <strong>Offline ready:</strong> Cached locally — you can use Bluetooth logging and view saved sessions without internet.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setOfflineBannerDismissed(true)}
          >
            Dismiss
          </button>
        </div>
      )}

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
        <div className="banner banner-info replay-banner">
          <div className="replay-banner-top">
            <div className="banner-left">
              <Info size={16} />
              <span>
                {isReplayingSaved ? 'Replaying' : 'Inspecting'} saved session{' '}
                <strong>{viewingSession.name}</strong> (
                {isReplayingSaved
                  ? `${replayCount.toLocaleString()} / ${viewingSession.samples.length.toLocaleString()}`
                  : viewingSession.samples.length.toLocaleString()}{' '}
                samples)
              </span>
            </div>
            <div className="replay-top-actions">
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={viewingSession.samples.length < 2}
                onClick={handleToggleReplay}
              >
                {replayPlaying ? <Pause size={13} /> : <Play size={13} />}
                {replayPlaying
                  ? 'Pause'
                  : isReplayingSaved && replayCount < viewingSession.samples.length
                    ? 'Resume'
                    : 'Replay'}
              </button>
              {isReplayingSaved && (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleRestartReplay}
                    title="Restart replay from beginning"
                  >
                    <RotateCcw size={13} />
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleExitReplayToFull}
                    title="Show full session"
                  >
                    <SkipForward size={13} /> Full
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setViewingSession(null)}
              >
                Return to Live View
              </button>
            </div>
          </div>

          {isReplayingSaved && viewingSession.samples.length > 1 && (
            <div className="replay-controls-row">
              <div className="demo-speed-group" title="Replay speed multiplier">
                <span>Speed</span>
                {[1, 5, 20, 60, 120].map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    className={`speed-btn ${replaySpeed === spd ? 'active' : ''}`}
                    onClick={() => setReplaySpeed(spd)}
                  >
                    {spd}×
                  </button>
                ))}
              </div>

              <label className="replay-cap-field" title="Optional pack capacity (mAh) to test ETA estimator (leave blank for pack default / auto-infer)">
                <span>mAh</span>
                <input
                  type="number"
                  min={50}
                  max={100000}
                  step={50}
                  className="field-input mono replay-cap-input"
                  value={replayCapOverride}
                  onChange={(e) => setReplayCapOverride(e.target.value)}
                  placeholder={displayedPackCapacityMah ? String(displayedPackCapacityMah) : 'Auto'}
                />
              </label>

              <div className="replay-scrubber-wrap">
                <span className="mono" style={{ fontSize: 11.5, whiteSpace: 'nowrap' }}>
                  {formatDuration(displayedSample?.elapsedSec ?? 0)} /{' '}
                  {formatDuration(viewingActualTotalSec)}
                </span>
                <input
                  type="range"
                  className="replay-scrubber"
                  min={1}
                  max={viewingSession.samples.length}
                  value={replayCount}
                  onChange={(e) => handleScrubReplay(Number(e.target.value))}
                  aria-label="Replay timeline position"
                />
              </div>

              {chargeEta && viewingActualTotalSec > 0 && (() => {
                const errSec = chargeEta.estimatedTotalSec - Math.round(viewingActualTotalSec);
                const absErr = Math.abs(errSec);
                const sign = errSec >= 0 ? '+' : '−';
                const errPct = Math.round((absErr / Math.max(1, viewingActualTotalSec)) * 100);
                const toneClass =
                  errPct <= 10 ? 'c-green' : errPct <= 25 ? 'c-yellow' : 'c-orange';
                return (
                  <span
                    className={`hw-badge mono ${toneClass}`}
                    style={{ whiteSpace: 'nowrap' }}
                    title={`Estimator (${chargeEta.phase.toUpperCase()}, ${chargeEta.source} ${chargeEta.effectiveCapacityMah} mAh) vs actual session end`}
                  >
                    Est {formatDuration(chargeEta.estimatedTotalSec)} ({sign}
                    {formatDuration(absErr)} · {chargeEta.phase.toUpperCase()})
                  </span>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {showDetectedPackPrompt && (
        <div className="banner banner-pack">
          <div className="pack-prompt-body">
            <div className="banner-left">
              <BatteryCharging size={16} className="c-cyan" />
              <span>
                {livePackCellMismatch && assignedLivePack ? (
                  <>
                    <strong>Detected {detectedCellCount}S {detectedChemistry} pack</strong> — current session is tagged{' '}
                    <span className="mono">#{assignedLivePack.id} {assignedLivePack.name} ({assignedLivePack.cellCount}S)</span>. Pick a {detectedCellCount}S pack:
                  </>
                ) : (
                  <>
                    <strong>Detected {detectedCellCount}S {detectedChemistry} pack</strong> —{' '}
                    {detectedMatchingPacks.length > 0
                      ? `pick a ${detectedCellCount}S pack for health tracking:`
                      : `no saved ${detectedCellCount}S packs yet.`}
                  </>
                )}
              </span>
            </div>

            <div className="pack-prompt-pills">
              {detectedMatchingPacks.map((pack) => (
                <button
                  key={pack.id}
                  type="button"
                  className="btn btn-sm pack-quick-btn"
                  onClick={() => handleAssignPackToDisplayedSession(pack)}
                >
                  <span className="pack-id-badge mono">#{pack.id}</span>
                  <span>{pack.name}</span>
                  {pack.capacityMah && (
                    <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                      {pack.capacityMah}mAh
                    </span>
                  )}
                </button>
              ))}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  setPackModalAssignOnCreate(true);
                  setPackModalOpen(true);
                }}
              >
                <Plus size={13} /> New {detectedCellCount}S Pack
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDismissedPackPromptKey(packPromptKey)}
              >
                Dismiss
              </button>
            </div>
          </div>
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
            <Activity size={14} />
            <span className="tab-label-full">Telemetry &amp; Graphs</span>
            <span className="tab-label-short">Live</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'sessions' ? 'active' : ''}`}
            onClick={() => setActiveTab('sessions')}
          >
            <History size={14} />
            <span className="tab-label-full">Saved Sessions</span>
            <span className="tab-label-short">Logs</span>
            <span className="tab-count mono">{savedSessions.length}</span>
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'opcodes' ? 'active' : ''}`}
            onClick={() => setActiveTab('opcodes')}
          >
            <Terminal size={14} />
            <span className="tab-label-full">Opcode Log</span>
            <span className="tab-label-short">BLE</span>
            <span className="tab-count mono">{opcodeLog.length}</span>
          </button>
        </nav>

        <div className="session-bar">
          {!viewingSession && isConnectedOrDemo && (
            recordingState.mode === 'auto' ? (
              <span
                className="rec-badge mono"
                title="Auto-recording active task — will stop and save automatically when complete"
              >
                <span className="rec-dot" />
                AUTO REC · {displayedSamples.length}
              </span>
            ) : recordingState.mode === 'manual' ? (
              <span
                className="rec-badge manual mono"
                title="Manual recording active — click Stop Rec when finished"
              >
                <span className="rec-dot" />
                MANUAL REC · {displayedSamples.length}
              </span>
            ) : recordingState.lastStopReason === 'completed' ? (
              <span
                className="done-badge mono"
                title="Task reached complete — session saved automatically. A new log will auto-start on the next charge/discharge, or click Record to log manually."
              >
                <CheckCircle2 size={12} /> DONE · SAVED
              </span>
            ) : (
              <span
                className="pause-badge mono"
                title={
                  settings.autoRecordTasks
                    ? 'Waiting for Charging or Discharging to start — or click Record to log manually'
                    : 'Auto-record is off — click Record to start logging manually'
                }
              >
                <Circle size={10} /> {settings.autoRecordTasks ? 'AUTO-ARMED' : 'STANDBY'}
              </span>
            )
          )}

          {(displayedSession || isConnectedOrDemo) && (
            <div className="pack-select-wrap">
              <BatteryCharging size={13} className="pack-select-icon c-cyan" />
              <select
                className="pack-select"
                value={selectedDisplayedPackVal}
                aria-label="Battery pack for current session"
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__archived__') return;
                  if (val === '__new__') {
                    setPackModalAssignOnCreate(true);
                    setPackModalOpen(true);
                    return;
                  }
                  const nextPack = val ? packsById.get(Number(val)) ?? null : null;
                  handleAssignPackToDisplayedSession(nextPack);
                }}
              >
                {displayedHasArchivedPack && displayedSession?.packName && (
                  <option value="__archived__" disabled>
                    {displayedSession.packName} (archived)
                  </option>
                )}
                <option value="">
                  {displayedSession
                    ? 'Unassigned'
                    : displayedCellCount > 0
                      ? `Select ${displayedCellCount}S Pack…`
                      : 'Unassigned'}
                </option>
                {matchingPacks.length > 0 && (
                  <optgroup label={`Detected ${displayedCellCount}S Packs`}>
                    {matchingPacks.map((p) => (
                      <option key={p.id} value={p.id}>
                        #{p.id} · {p.name} ({p.cellCount}S {p.chemistry})
                      </option>
                    ))}
                  </optgroup>
                )}
                {otherPacks.length > 0 && (
                  <optgroup label={matchingPacks.length > 0 ? 'Other Packs' : 'Saved Packs'}>
                    {otherPacks.map((p) => (
                      <option key={p.id} value={p.id}>
                        #{p.id} · {p.name}
                        {p.cellCount > 0 ? ` (${p.cellCount}S ${p.chemistry})` : ` (${p.chemistry})`}
                      </option>
                    ))}
                  </optgroup>
                )}
                <option value="__new__">
                  + New {displayedCellCount > 0 ? `${displayedCellCount}S ` : ''}Pack…
                </option>
              </select>
            </div>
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

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setPackModalAssignOnCreate(Boolean(displayedSession || isConnectedOrDemo));
              setPackModalOpen(true);
            }}
            title="Manage saved battery packs"
          >
            <BatteryCharging size={13} /> Packs ({savedPacks.length})
          </button>

          {!viewingSession && isConnectedOrDemo && (
            isRecording ? (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={handleStopRecording}
                  title="Stop recording and save current session"
                >
                  <Square size={12} /> Stop Rec
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleNewSession}
                  title="Save current session and start a new log immediately"
                >
                  <Plus size={13} /> New Log
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-sm btn-record"
                onClick={handleStartManualRecording}
                title="Start manual recording immediately (records through all charger states until stopped)"
              >
                <Circle size={11} fill="currentColor" /> Record
              </button>
            )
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
            <ChargerDisplayCard sample={displayedSample} eta={chargeEta} />
            <CellMonitor sample={displayedSample} />
          </div>
          <ChargeCharts
            samples={displayedSamples}
            sessionId={
              displayedSession ? `${displayedSession.id}:${replayRunId}` : null
            }
            eta={chargeEta}
          />
        </>
      )}

      {activeTab === 'sessions' && (
        <SessionsPanel
          sessions={savedSessions}
          packs={savedPacks}
          activeSessionId={isRecording ? liveSession?.id ?? null : null}
          viewingSessionId={viewingSession?.id ?? null}
          onSelectSession={(sess) => {
            setViewingSession(sess);
            setActiveTab('dashboard');
          }}
          onDeleteSession={handleDeleteSession}
          onImportSession={handleImportSession}
          onAssignSessionPack={handleAssignPackToSessionId}
          onOpenPackManager={() => {
            setPackModalAssignOnCreate(false);
            setPackModalOpen(true);
          }}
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

      <footer className="app-footer">
        <span className="app-footer-text">
          Inspired by{' '}
          <a
            href="https://github.com/wilcox101-maker/ISDT-608PD-ESP32-HMI"
            target="_blank"
            rel="noopener noreferrer"
            className="ack-link"
          >
            ISDT-608PD-ESP32-HMI
          </a>{' '}
          · Built with React, Chart.js, Lucide &amp; Vite
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setAckOpen(true)}
        >
          <BookOpen size={13} /> Acknowledgements
        </button>
      </footer>

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        clientUuidHex={clientUuidHex}
        wakeLockSupported={wakeLock.supported}
        onClose={() => setSettingsOpen(false)}
        onChange={handleUpdateSettings}
        onRegenerateUuid={() => {
          if (clientRef.current) {
            setClientUuidHex(clientRef.current.resetClientUuid());
          }
        }}
      />

      <PackManagerModal
        open={packModalOpen}
        packs={savedPacks}
        sessions={savedSessions}
        detectedCellCount={detectedCellCount}
        detectedChemistry={detectedChemistry}
        assignAfterCreate={packModalAssignOnCreate}
        onClose={() => setPackModalOpen(false)}
        onCreatePack={handleCreatePack}
        onUpdatePack={handleUpdatePack}
        onDeletePack={handleDeletePack}
        onSelectPack={
          displayedSession || isConnectedOrDemo ? handleAssignPackToDisplayedSession : undefined
        }
      />

      <AcknowledgementsModal open={ackOpen} onClose={() => setAckOpen(false)} />
    </div>
  );
}
