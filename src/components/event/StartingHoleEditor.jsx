import React, { useState } from 'react';
import { api } from '../../api';

/* ── Starting Hole inline editor ── */
export default function StartingHoleEditor({ teamId, initialValue, eventId, onSaved, onLimit, showToast }) {
  const [val, setVal] = useState(initialValue != null ? String(initialValue) : '');

  const save = async () => {
    const n = val === '' ? null : parseInt(val);
    if (n !== null && (isNaN(n) || n < 1 || n > 18)) { showToast('Starting hole must be 1–18'); return; }
    try {
      await api.updateStartingHole(eventId, teamId, n);
      showToast(n == null ? 'Starting hole cleared' : `Starting hole set to ${n}`);
      onSaved();
    } catch (e) {
      // FL-60: a plan limit shows as the inline note with the way to move up.
      if (e.planLimit && onLimit) { onLimit(e); setVal(initialValue != null ? String(initialValue) : ''); }
      else showToast('Error: ' + e.message);
    }
  };

  return (
    <input
      type="number"
      min="1"
      max="18"
      placeholder="—"
      value={val}
      onChange={(e) => setVal(e.target.value)}
      onBlur={save}
      style={{ width: 70 }}
      title="Starting hole (1–18 for shotgun starts)"
    />
  );
}
