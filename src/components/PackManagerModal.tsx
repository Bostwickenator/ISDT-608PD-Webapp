import { useEffect, useState } from 'react';
import { BatteryCharging, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { BatteryPack, ChargeSession } from '../ble/types';
import type { NewBatteryPackInput } from '../store/sessionStore';

const CHEMISTRIES = ['LiPo', 'LiHV', 'LiIon', 'LiFe', 'Pb', 'NiMH', 'ULiHV'];

interface Props {
  open: boolean;
  packs: BatteryPack[];
  sessions: ChargeSession[];
  detectedCellCount?: number;
  detectedChemistry?: string;
  assignAfterCreate?: boolean;
  onClose: () => void;
  onCreatePack: (input: NewBatteryPackInput, assignToActive: boolean) => Promise<void>;
  onUpdatePack: (pack: BatteryPack) => Promise<void>;
  onDeletePack: (id: number) => Promise<void>;
  onSelectPack?: (pack: BatteryPack) => void;
}

export function PackManagerModal({
  open,
  packs,
  sessions,
  detectedCellCount = 0,
  detectedChemistry = 'LiPo',
  assignAfterCreate = false,
  onClose,
  onCreatePack,
  onUpdatePack,
  onDeletePack,
  onSelectPack,
}: Props) {
  const [name, setName] = useState('');
  const [cellCount, setCellCount] = useState<number>(detectedCellCount || 0);
  const [chemistry, setChemistry] = useState<string>(detectedChemistry || 'LiPo');
  const [capacityMah, setCapacityMah] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editCells, setEditCells] = useState<number>(0);
  const [editChem, setEditChem] = useState('LiPo');
  const [editCap, setEditCap] = useState('');

  useEffect(() => {
    if (open) {
      setCellCount(detectedCellCount > 0 ? detectedCellCount : 0);
      setChemistry(CHEMISTRIES.includes(detectedChemistry) ? detectedChemistry : 'LiPo');
      setEditingId(null);
    }
  }, [open, detectedCellCount, detectedChemistry]);

  if (!open) return null;

  const sessionCountByPackId = new Map<number, number>();
  for (const s of sessions) {
    if (s.packId != null) {
      sessionCountByPackId.set(s.packId, (sessionCountByPackId.get(s.packId) ?? 0) + 1);
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreatePack(
        {
          name: name.trim(),
          cellCount,
          chemistry,
          capacityMah: capacityMah.trim() ? Number(capacityMah) : null,
          notes: notes.trim(),
        },
        assignAfterCreate
      );
      setName('');
      setCapacityMah('');
      setNotes('');
      if (assignAfterCreate) {
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (pack: BatteryPack) => {
    setEditingId(pack.id);
    setEditName(pack.name);
    setEditCells(pack.cellCount);
    setEditChem(pack.chemistry || 'LiPo');
    setEditCap(pack.capacityMah != null ? String(pack.capacityMah) : '');
  };

  const saveEdit = async (pack: BatteryPack) => {
    if (!editName.trim()) return;
    await onUpdatePack({
      ...pack,
      name: editName.trim(),
      cellCount: editCells,
      chemistry: editChem,
      capacityMah: editCap.trim() ? Number(editCap) : null,
    });
    setEditingId(null);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card modal-card-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pack-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-header" style={{ marginBottom: 0 }}>
          <h2 id="pack-modal-title" className="card-title">
            <BatteryCharging size={15} className="c-cyan" />
            Battery Packs
            {detectedCellCount > 0 && (
              <span className="hw-badge mono c-cyan">
                Detected {detectedCellCount}S {detectedChemistry}
              </span>
            )}
          </h2>
          <button
            type="button"
            className="btn btn-icon btn-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <form className="pack-form" onSubmit={handleCreate}>
          <div className="pack-form-grid">
            <div className="field-group" style={{ gridColumn: '1 / -1' }}>
              <label className="field-label" htmlFor="new-pack-name">
                New Pack Name
              </label>
              <input
                id="new-pack-name"
                type="text"
                className="field-input"
                placeholder={
                  detectedCellCount > 0
                    ? `e.g. GNB ${detectedCellCount}S 650mAh #1`
                    : 'e.g. CNHL 6S 1500mAh #1'
                }
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="new-pack-cells">
                Cell Count
              </label>
              <select
                id="new-pack-cells"
                className="field-select"
                value={cellCount}
                onChange={(e) => setCellCount(Number(e.target.value))}
              >
                <option value={0}>Any / Unspecified</option>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    {n}S
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="new-pack-chem">
                Chemistry
              </label>
              <select
                id="new-pack-chem"
                className="field-select"
                value={chemistry}
                onChange={(e) => setChemistry(e.target.value)}
              >
                {CHEMISTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="new-pack-cap">
                Rated mAh (opt.)
              </label>
              <input
                id="new-pack-cap"
                type="number"
                min={50}
                max={50000}
                step={50}
                className="field-input mono"
                placeholder="1500"
                value={capacityMah}
                onChange={(e) => setCapacityMah(e.target.value)}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span className="field-help">
              Each pack gets a permanent numeric ID (#1, #2…) for health history tracking.
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim() || submitting}>
              <Plus size={13} /> {assignAfterCreate ? 'Add & Assign Pack' : 'Add Pack'}
            </button>
          </div>
        </form>

        <div className="ack-section">
          <h3 className="ack-section-title">Saved Packs ({packs.length})</h3>
          {packs.length === 0 ? (
            <div className="pack-empty">
              No battery packs saved yet. Add your packs above so the logger can auto-suggest matching{' '}
              {detectedCellCount > 0 ? `${detectedCellCount}S` : '2S / 4S / 6S'} packs when plugged in.
            </div>
          ) : (
            <ul className="ack-list">
              {packs.map((pack) => {
                const count = sessionCountByPackId.get(pack.id) ?? 0;
                const isDetectedMatch = detectedCellCount > 0 && pack.cellCount === detectedCellCount;
                const isEditing = editingId === pack.id;

                return (
                  <li
                    key={pack.id}
                    className={`ack-item ${isDetectedMatch ? 'pack-item-match' : ''}`}
                  >
                    {isEditing ? (
                      <div className="pack-edit-row">
                        <input
                          type="text"
                          className="field-input"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          aria-label="Edit pack name"
                        />
                        <select
                          className="field-select"
                          value={editCells}
                          onChange={(e) => setEditCells(Number(e.target.value))}
                          aria-label="Edit cell count"
                        >
                          <option value={0}>Any</option>
                          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                            <option key={n} value={n}>
                              {n}S
                            </option>
                          ))}
                        </select>
                        <select
                          className="field-select"
                          value={editChem}
                          onChange={(e) => setEditChem(e.target.value)}
                          aria-label="Edit chemistry"
                        >
                          {CHEMISTRIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          className="field-input mono"
                          placeholder="mAh"
                          value={editCap}
                          onChange={(e) => setEditCap(e.target.value)}
                          aria-label="Edit rated capacity"
                        />
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => saveEdit(pack)}
                            title="Save changes"
                          >
                            <Check size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setEditingId(null)}
                            title="Cancel"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="pack-list-row">
                        <div style={{ minWidth: 0 }}>
                          <div className="pack-list-title">
                            <span className="pack-id-badge mono">#{pack.id}</span>
                            <span className="ack-name">{pack.name}</span>
                            <span className="ack-badge mono">
                              {pack.cellCount > 0 ? `${pack.cellCount}S` : 'Any'} {pack.chemistry}
                              {pack.capacityMah ? ` · ${pack.capacityMah}mAh` : ''}
                            </span>
                            {isDetectedMatch && (
                              <span className="hw-badge c-cyan" style={{ borderColor: 'rgba(34,211,238,0.4)' }}>
                                Matches {detectedCellCount}S
                              </span>
                            )}
                          </div>
                          <div className="field-help">
                            {count} {count === 1 ? 'logged session' : 'logged sessions'}
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                          {onSelectPack && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                onSelectPack(pack);
                                onClose();
                              }}
                              title="Assign this pack to the current session"
                            >
                              Use
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-sm btn-icon"
                            onClick={() => startEdit(pack)}
                            title="Rename or edit pack"
                            aria-label={`Edit ${pack.name}`}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger btn-icon"
                            onClick={() => onDeletePack(pack.id)}
                            title="Delete pack profile (existing logs keep pack name)"
                            aria-label={`Delete ${pack.name}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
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
