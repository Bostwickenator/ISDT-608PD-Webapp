import type {
  BatteryPack,
  ChargeSession,
  HardwareInfo,
  OpcodeLogEntry,
  SessionSummary,
  TelemetrySample,
} from '../ble/types';

const DB_NAME = 'isdt-608pd-logger-db';
const DB_VERSION = 2;
const STORE_NAME = 'sessions';
const PACKS_STORE_NAME = 'packs';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('startedAt', 'startedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(PACKS_STORE_NAME)) {
        const packStore = db.createObjectStore(PACKS_STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true,
        });
        packStore.createIndex('cellCount', 'cellCount', { unique: false });
        packStore.createIndex('name', 'name', { unique: false });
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
      finalTotalIrMohm: null,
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
  let lastValidIr: number | null = null;

  for (const s of samples) {
    if (s.packVoltage > peakVoltageV) peakVoltageV = s.packVoltage;
    if (Math.abs(s.chargingCurrent) > Math.abs(peakCurrentA)) peakCurrentA = s.chargingCurrent;
    if (s.outputPower > peakPowerW) peakPowerW = s.outputPower;
    if (s.cellDeltaMv > maxCellDeltaMv) maxCellDeltaMv = s.cellDeltaMv;
    if (s.capacityDoneMah > totalMah) totalMah = s.capacityDoneMah;
    if (s.energyDoneWh > totalWh) totalWh = s.energyDoneWh;
    if (s.totalIrMohm != null && Number.isFinite(s.totalIrMohm)) {
      lastValidIr = s.totalIrMohm;
    }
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
    finalTotalIrMohm: lastValidIr,
    finalState: last.workStateLabel,
  };
}

export function createNewSession(
  deviceName: string,
  hardwareInfo: HardwareInfo | null,
  isDemo: boolean,
  customName?: string,
  pack?: BatteryPack | null,
  taskLabel = 'Charge Log'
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
    name: customName || `${isDemo ? '[Demo] ' : ''}${taskLabel} — ${stamp}`,
    packId: pack ? pack.id : null,
    packName: pack ? pack.name : null,
    packCapacityMah: pack?.capacityMah ?? null,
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
// Battery Pack CRUD & Helpers (numeric auto-increment IDs in IndexedDB)
// ---------------------------------------------------------------------------

export interface NewBatteryPackInput {
  name: string;
  cellCount: number;
  chemistry?: string;
  capacityMah?: number | null;
  notes?: string;
}

export async function listPacksFromDb(): Promise<BatteryPack[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PACKS_STORE_NAME, 'readonly');
    const req = tx.objectStore(PACKS_STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result as BatteryPack[]).sort((a, b) => a.id - b.id);
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function createPackInDb(input: NewBatteryPackInput): Promise<BatteryPack> {
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error('Pack name cannot be empty');
  }
  const record: Omit<BatteryPack, 'id'> = {
    name: trimmedName,
    cellCount: Math.max(0, Math.min(8, Math.floor(input.cellCount || 0))),
    chemistry: input.chemistry || 'LiPo',
    capacityMah:
      input.capacityMah != null && Number.isFinite(input.capacityMah) && input.capacityMah > 0
        ? Math.round(input.capacityMah)
        : null,
    notes: input.notes?.trim() || '',
    createdAt: Date.now(),
  };

  if (typeof indexedDB === 'undefined') {
    return { id: 1, ...record };
  }

  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PACKS_STORE_NAME, 'readwrite');
    const req = tx.objectStore(PACKS_STORE_NAME).add(record);
    let assignedId = 0;
    req.onsuccess = () => {
      assignedId = Number(req.result);
    };
    tx.oncomplete = () => resolve({ id: assignedId, ...record });
    tx.onerror = () => reject(tx.error);
  });
}

export async function updatePackInDb(pack: BatteryPack): Promise<BatteryPack> {
  const normalized: BatteryPack = {
    ...pack,
    name: pack.name.trim() || pack.name,
    cellCount: Math.max(0, Math.min(8, Math.floor(pack.cellCount || 0))),
    chemistry: pack.chemistry || 'LiPo',
    capacityMah:
      pack.capacityMah != null && Number.isFinite(pack.capacityMah) && pack.capacityMah > 0
        ? Math.round(pack.capacityMah)
        : null,
    notes: pack.notes?.trim() || '',
  };

  if (typeof indexedDB === 'undefined') return normalized;

  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PACKS_STORE_NAME, 'readwrite');
    tx.objectStore(PACKS_STORE_NAME).put(normalized);
    tx.oncomplete = () => resolve(normalized);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deletePackFromDb(id: number): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PACKS_STORE_NAME, 'readwrite');
    tx.objectStore(PACKS_STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Partition saved battery packs into those matching a detected cell count (e.g. 2S)
 * and all other packs. When `detectedCellCount` is 0/null, returns all packs under `other`.
 */
export function partitionPacksByCellCount(
  packs: BatteryPack[],
  detectedCellCount: number | null | undefined
): { matching: BatteryPack[]; other: BatteryPack[] } {
  if (!detectedCellCount || detectedCellCount <= 0) {
    return { matching: [], other: packs };
  }
  const matching: BatteryPack[] = [];
  const other: BatteryPack[] = [];
  for (const p of packs) {
    if (p.cellCount === detectedCellCount) {
      matching.push(p);
    } else {
      other.push(p);
    }
  }
  return { matching, other };
}

/** Resolve display name for a session's pack, preferring the live pack record if it still exists. */
export function resolveSessionPackName(
  session: Pick<ChargeSession, 'packId' | 'packName'>,
  packsById: Map<number, BatteryPack>
): string | null {
  if (session.packId != null) {
    const live = packsById.get(session.packId);
    if (live) return live.name;
  }
  return session.packName?.trim() || null;
}

/**
 * Filter saved sessions by pack selection ('all', 'unassigned', `id:<num>`, or `name:<str>`)
 * and optional free-text search query (matches pack name, pack #ID, or session name).
 */
export function filterSessionsByPack(
  sessions: ChargeSession[],
  packs: BatteryPack[],
  packFilter: string,
  searchQuery = ''
): ChargeSession[] {
  const packsById = new Map(packs.map((p) => [p.id, p]));
  const query = searchQuery.trim().toLowerCase();

  return sessions.filter((s) => {
    const resolvedName = resolveSessionPackName(s, packsById);

    if (packFilter === 'unassigned') {
      if (s.packId != null || resolvedName) return false;
    } else if (packFilter.startsWith('id:')) {
      const targetId = Number(packFilter.slice(3));
      if (s.packId !== targetId) return false;
    } else if (packFilter.startsWith('name:')) {
      const targetName = packFilter.slice(5).toLowerCase();
      if ((resolvedName ?? '').toLowerCase() !== targetName) return false;
    }

    if (query) {
      const packIdText = s.packId != null ? `#${s.packId}` : '';
      const haystack = `${resolvedName ?? ''} ${packIdText} ${s.name}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    return true;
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
    'pack_id',
    'pack_name',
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
    const escapedPackName = session.packName
      ? `"${session.packName.replace(/"/g, '""')}"`
      : '';
    return [
      new Date(s.timestamp).toISOString(),
      s.elapsedSec.toFixed(1),
      session.packId != null ? session.packId : '',
      escapedPackName,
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
    packId: typeof parsed.packId === 'number' && Number.isFinite(parsed.packId) ? parsed.packId : null,
    packName: typeof parsed.packName === 'string' && parsed.packName.trim() ? parsed.packName.trim() : null,
    startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : now,
    endedAt: typeof parsed.endedAt === 'number' ? parsed.endedAt : null,
    deviceName: parsed.deviceName || 'ISDT 608PD',
    hardwareInfo: parsed.hardwareInfo ?? null,
    isDemo: Boolean(parsed.isDemo),
    packCapacityMah: typeof parsed.packCapacityMah === 'number' ? parsed.packCapacityMah : null,
    samples: parsed.samples,
    summary: computeSessionSummary(parsed.samples),
  };
}
