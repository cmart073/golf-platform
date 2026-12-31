import { AREA } from '../../area.js';
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';

/* ── Danger zone: delete event (FL-11 move) ── */
export default function DangerZone({ eventId, event, showToast }) {
  const navigate = useNavigate();
  const handleDeleteEvent = async () => {
    if (!event) return;
    const name = event.name;
    if (!window.confirm(`Delete "${name}"? This will permanently remove all teams, scores, and game data. This cannot be undone.`)) return;
    try {
      await api.deleteEvent(eventId);
      navigate(`${AREA}/org/${event.org_id}`);
    } catch (e) { showToast('Delete failed: ' + e.message); }
  };

  return (
    <div className="card god-card" style={{ marginTop: '2rem', borderColor: 'var(--red-200, #fecaca)' }}>
      <h2 style={{ color: 'var(--red-600, #dc2626)' }}>⚠️ Danger Zone</h2>
      <p style={{ fontSize: '0.85rem', color: 'var(--slate-500)', marginBottom: '1rem' }}>
        Permanently delete this event and all associated teams, scores, and game data. This action cannot be undone.
      </p>
      <button
        className="btn"
        style={{ background: 'var(--red-600, #dc2626)', color: 'white', border: 'none' }}
        onClick={handleDeleteEvent}
      >
        🗑️ Delete Event
      </button>
    </div>
  );
}
