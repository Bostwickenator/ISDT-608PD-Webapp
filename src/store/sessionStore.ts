import type {
  ChargeSession,
  HardwareInfo,
  OpcodeLogEntry,
  SessionSummary,
  TelemetrySample,
} from '../ble/types';

const DB_NAME = 'isdt-608pd-logger-db';
const DB_VERSION = 1;
const STORE_NAME = 'sessions';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('startedAt', 'startedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function computeSessionSummary(samples: TelemetrySample[]): SessionSummary {
  if (samples.length === 0) {
    return {
      sampleCount: 0,
      durationSec: 0,
      batteryType: 'LiPo',
      cellCount: 0,
      startPackV: 0,
      endPackV: 0,
      peakVoltageV: 0,
      peakCurrentA: 0,
      peakPowerW: 0,
      totalMah: 0,
      totalWh: 0,
      maxCellDeltaMv: 0,
      finalCellDeltaMv: 0,
      finalState: 'Idle',
    };
  }

  const first = samples[0];
  const last = samples[samples.length - 1];
  let peakVoltageV = 0;
  let peakCurrentA = 0;
  let peakPowerW = 0;
  let maxCellDeltaMv = 0;
  let totalMah = 0;
  let totalWh = 0;

  for (const s of samples) {
    if (s.packVoltage > peakVoltageV) peakVoltageV = s.packVoltage;
    if (Math.abs(s.chargingCurrent) > Math.abs(peakCurrentA)) peakCurrentA = s.chargingCurrent;
    if (s.outputPower > peakPowerW) peakPowerW = s.outputPower;
    if (s.cellDeltaMv > maxCellDeltaMv) maxCellDeltaMv = s.cellDeltaMv;
    if (s.capacityDoneMah > totalMah) totalMah = s.capacityDoneMah;
    if (s.energyDoneWh > totalWh) totalWh = s.energyDoneWh;
  }

  return {
    sampleCount: samples.length,
    durationSec: last.elapsedSec,
    batteryType: last.batteryType || first.batteryType || 'LiPo',
    cellCount: last.cellCount || first.cellCount || 0,
    startPackV: first.packVoltage,
    endPackV: last.packVoltage,
    peakVoltageV,
    peakCurrentA,
    peakPowerW,
    totalMah,
    totalWh,
    maxCellDeltaMv,
    finalCellDeltaMv: last.cellDeltaMv,
    finalState: last.workStateLabel,
  };
}

export function createNewSession(
  deviceName: string,
  hardwareInfo: HardwareInfo | null,
  isDemo: boolean,
  customName?: string
): ChargeSession {
  const now = Date.now();
  const stamp = new Date(now).toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  return {
    id: `sess_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: customName || `${isDemo ? '[Demo] ' : ''}Charge Log — ${stamp}`,
    startedAt: now,
    endedAt: null,
    deviceName,
    hardwareInfo,
    isDemo,
    samples: [],
    summary: computeSessionSummary([]),
  };
}

export async function saveSessionToDb(session: ChargeSession): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      ...session,
      summary: computeSessionSummary(session.samples),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listSessionsFromDb(): Promise<ChargeSession[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result as ChargeSession[]).sort((a, b) => b.startedAt - a.startedAt);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function deleteSessionFromDb(id: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------------------------------------------------------------------------
// Export / Import helpers
// ---------------------------------------------------------------------------

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'isdt_608pd_log';
}

export function exportSessionCsv(session: ChargeSession): void {
  const maxCells = Math.max(
    6,
    ...session.samples.map((s) => s.cells.length)
  );
  const cellHeaders = Array.from({ length: maxCells }, (_, i) => `cell${i + 1}_V`);
  const irHeaders = Array.from({ length: maxCells }, (_, i) => `cell${i + 1}_IR_mOhm`);

  const header = [
    'iso_timestamp',
    'elapsed_sec',
    'work_state',
    'work_state_code',
    'battery_type',
    'cell_count',
    'pack_voltage_V',
    'current_A',
    'output_power_W',
    'input_voltage_V',
    'input_current_A',
    'input_power_W',
    'efficiency_pct',
    'capacity_pct',
    'capacity_done_mAh',
    'energy_done_Wh',
    'work_period_ms',
    'cell_delta_mV',
    'total_ir_mOhm',
    'error_code',
    ...cellHeaders,
    ...irHeaders,
  ].join(',');

  const rows = session.samples.map((s) => {
    const cells = Array.from({ length: maxCells }, (_, i) =>
      (s.cells[i] ?? 0).toFixed(3)
    );
    const irs = Array.from({ length: maxCells }, (_, i) =>
      s.cellIrMohm[i] != null ? s.cellIrMohm[i]!.toFixed(1) : ''
    );
    return [
      new Date(s.timestamp).toISOString(),
      s.elapsedSec.toFixed(1),
      `"${s.workStateLabel.replace(/"/g, '""')}"`,
      s.workState,
      s.batteryType,
      s.cellCount,
      s.packVoltage.toFixed(3),
      s.chargingCurrent.toFixed(3),
      s.outputPower.toFixed(2),
      s.inputVoltage.toFixed(3),
      s.inputCurrent.toFixed(3),
      s.inputPower.toFixed(2),
      s.efficiencyPct != null ? s.efficiencyPct.toFixed(1) : '',
      s.capacityPct,
      s.capacityDoneMah,
      s.energyDoneWh.toFixed(3),
      s.workPeriodMs,
      s.cellDeltaMv,
      s.totalIrMohm != null ? s.totalIrMohm.toFixed(1) : '',
      s.errorCode,
      ...cells,
      ...irs,
    ].join(',');
  });

  const csv = [header, ...rows].join('\r\n');
  triggerDownload(`${sanitizeFilename(session.name)}.csv`, csv, 'text/csv;charset=utf-8');
}

export function exportSessionJson(session: ChargeSession): void {
  const payload = JSON.stringify(
    {
      ...session,
      summary: computeSessionSummary(session.samples),
      exportedAt: new Date().toISOString(),
      format: 'isdt-608pd-ble-logger/v1',
    },
    null,
    2
  );
  triggerDownload(`${sanitizeFilename(session.name)}.json`, payload, 'application/json');
}

export function exportOpcodeJsonl(entries: OpcodeLogEntry[]): void {
  const lines = entries.map((e) =>
    JSON.stringify({
      t: new Date(e.timestamp).toISOString(),
      kind: e.direction === 'TX' ? 'write' : e.direction === 'RX' ? 'notify' : 'sys',
      char: e.characteristic,
      op: `0x${e.opcode.toString(16).padStart(2, '0')}`,
      len: e.length,
      note: e.note,
      hex: e.hex.toLowerCase(),
    })
  );
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  triggerDownload(`isdt_608pd_opcodes_${stamp}.jsonl`, lines.join('\n'), 'application/x-ndjson');
}

export function parseImportedSessionJson(text: string): ChargeSession {
  const parsed = JSON.parse(text) as Partial<ChargeSession>;
  if (!parsed || !Array.isArray(parsed.samples)) {
    throw new Error('Invalid session JSON: missing samples array');
  }
  const now = Date.now();
  return {
    id: `imp_${now}_${Math.random().toString(36).slice(2, 6)}`,
    name: parsed.name || 'Imported Charge Session',
    startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : now,
    endedAt: typeof parsed.endedAt === 'number' ? parsed.endedAt : null,
    deviceName: parsed.deviceName || 'ISDT 608PD',
    hardwareInfo: parsed.hardwareInfo ?? null,
    isDemo: Boolean(parsed.isDemo),
    samples: parsed.samples,
    summary: computeSessionSummary(parsed.samples),
  };
}
