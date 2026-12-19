import React, { useState } from 'react';
import { api } from '../../api';

/* ── Handicap editor — controlled per-team ── */
export default function HandicapEditor({ teamId, initialValue, eventId, onSaved, onFail, showToast }) {
  const [val, setVal] = useState(String(initialValue ?? 0));

  const save = async () => {
    const n = parseInt(val);
    if (isNaN(n)) return;
    try {
      await api.updateHandicap(eventId, teamId, n);
      showToast('Handicap updated');
      onSaved();
    } catch (e) { if (onFail) onFail(e); else showToast('Error: ' + e.message); }
  };

  return (
    <input
      type="number"
      value={val}
      onChange={(e) => setVal(e.target.value)}
      onBlur={save}
      style={{ width: 70 }}
    />
  );
}
