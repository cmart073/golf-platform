// FL-18: "Rematch" on a finished event. Makes a new draft with the same
// setup, teams and players, dated today. Scores never carry over and every
// team gets a new scoring link. The server checks the plan.
import { AREA } from '../area.js';
import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { rematchDefaults } from '../lib/rematch';
import { makeOnce } from '../lib/makeOnce.js';

export default function RematchCard({ event }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const memo = useRef({});

  const start = async () => {
    setBusy(true); setError('');
    const d = rematchDefaults(event);
    try {
      const events = () => api.getEvents(event.org_id);
      const made = await makeOnce(memo.current, d.slug, { before: events, list: events, mine: (e) => e.slug.startsWith(d.slug), make: async (again) => {
        const copy = (slug) => { memo.current.slug = slug; return api.cloneEvent(event.id, { name: d.name, slug, date: d.date, copy_teams: true }); };
        try {
          return await copy((again && memo.current.slug) || d.slug);
        } catch (e) {
          if (!/already exists/i.test(e.message || '')) throw e;
          if (again) throw new Error('taken by the first press'); // it just got there: makeOnce looks for it
          return copy(`${d.slug}-${Date.now() % 1000}`); // a second rematch the same day
        }
      } });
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
