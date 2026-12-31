// FL-18: "Rematch" on a finished event. Makes a new draft with the same
// setup, teams and players, dated today. Scores never carry over and every
// team gets a new scoring link. The server checks the plan.
import { AREA } from '../area.js';
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { rematchDefaults } from '../lib/rematch';

export default function RematchCard({ event }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const start = async () => {
    setBusy(true); setError('');
    const d = rematchDefaults(event);
    try {
      let made;
      try {
        made = await api.cloneEvent(event.id, { name: d.name, slug: d.slug, date: d.date, copy_teams: true });
      } catch (e) {
        // A second rematch the same day: add a number to the slug.
        if (!/already exists/i.test(e.message || '')) throw e;
        made = await api.cloneEvent(event.id, { name: d.name, slug: `${d.slug}-${Date.now() % 1000}`, date: d.date, copy_teams: true });
      }
      navigate(`${AREA}/event/${made.id}`);
    } catch (e) {
      setError(e.message || "That didn't go through. Please try again.");
    } finally { setBusy(false); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>🔁 Rematch</h2>
      <p style={{ margin: '0 0 0.75rem', color: 'var(--slate-600)', fontSize: '0.9rem' }}>
        Same setup, teams and players, dated today. Scores don't carry over, and each team gets a new scoring link.
      </p>
      {error && <p style={{ margin: '0 0 0.75rem', color: 'var(--red-500)', fontSize: '0.9rem' }}>{error}</p>}
      <button type="button" className="btn btn-primary" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start a rematch'}</button>
    </div>
  );
}
