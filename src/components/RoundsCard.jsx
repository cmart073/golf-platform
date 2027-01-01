import { AREA } from '../area.js';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { makeOnce } from '../lib/makeOnce.js';

// Rounds of a multi-day event. Shown on every event page so an organizer can
// turn a one-day event into a 2-, 3- or 4-day event.
export default function RoundsCard({ eventId, onToast }) {
  const [data, setData] = useState(null);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const memo = useRef({});

  const load = useCallback(() => {
    api.getRounds(eventId).then(setData).catch((e) => setError(e.message));
  }, [eventId]);
  useEffect(() => { load(); }, [load]);

  async function addRound() {
    const next = (data?.rounds?.length || 1) + 1;
    if (!confirm(`Add round ${next}? It copies the games, holes and teams of round 1. Each team gets a new scoring link. Scores do not copy.`)) return;
    setBusy(true); setError('');
    try {
      const rounds = async () => (await api.getRounds(eventId)).rounds;
      const r = await makeOnce(memo.current, 'round', { before: rounds, list: rounds, make: () => api.addRound(eventId, { date: date || null }) });
      setDate('');
      load();
      onToast?.(`Round ${r.round_number} added as a draft`);
    } catch (e) { setError(e.message); }
    setBusy(false);
  }

  if (!data) return null;
  const rounds = data.rounds || [];
  const multi = rounds.length > 1;

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>📅 Rounds</h2>
      {!multi && (
        <p style={{ color: 'var(--slate-600)', fontSize: '0.9rem', marginTop: 0 }}>
          This is a one-day event. Add a round to make it a multi-day event. The leaderboard then shows each round and the total for all rounds.
        </p>
      )}
      {multi && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.75rem' }}>
          {rounds.map((r) => (
            <div key={r.id} style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', fontSize: '0.9rem' }}>
              <strong style={{ minWidth: 70 }}>Round {r.round_number}</strong>
              {r.id === eventId
                ? <span>{r.name} (this page)</span>
                : <Link to={`${AREA}/event/${r.id}`}>{r.name}</Link>}
              <span style={{ color: 'var(--slate-500)' }}>{r.date || 'No date'} · {r.status}</span>
            </div>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ fontSize: '0.85rem', color: 'var(--slate-600)' }}>
          Date of round {rounds.length + 1}{' '}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button className="btn btn-secondary" disabled={busy || rounds.length >= 6} onClick={addRound}>
          {busy ? 'Adding…' : `+ Add round ${rounds.length + 1}`}
        </button>
      </div>
      {multi && (
        <p style={{ color: 'var(--slate-500)', fontSize: '0.8rem', marginBottom: 0 }}>
          Teams with the same name add up across rounds. Change a team name in every round, or the totals split.
        </p>
      )}
      {error && <div style={{ color: 'var(--red-600)', marginTop: '0.5rem', fontSize: '0.85rem' }}>{error}</div>}
    </div>
  );
}
