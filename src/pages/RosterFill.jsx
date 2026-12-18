import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import AgreeLine from '../components/AgreeLine.jsx';
import { usePageTitle } from '../lib/usePageTitle.js';

// FL-6: a team captain opens the roster link the organizer sent and types
// the player names. Names only: this page never opens scoring.
export default function RosterFill() {
  usePageTitle('Team roster');
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [names, setNames] = useState([]);
  const [error, setError] = useState('');
  const [closed, setClosed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    api.getRoster(token)
      .then((d) => {
        if (!live) return;
        setData(d);
        setNames(Array.from({ length: d.slots }, (_, i) => d.names[i] || ''));
      })
      .catch((e) => {
        if (!live) return;
        setClosed(true);
        setError(e.message || 'This link is closed. Ask your organizer for a new one.');
      });
    return () => { live = false; };
  }, [token]);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (!names.some((n) => n.trim())) { setError('Type at least one player name.'); return; }
    setSaving(true);
    try {
      const r = await api.saveRoster(token, names);
      setData((d) => ({ ...d, names: r.names, slots: r.slots }));
      setNames(Array.from({ length: r.slots }, (_, i) => r.names[i] || ''));
      setSaved(true);
    } catch (ex) {
      if (ex.status === 404) setClosed(true);
      setError(ex.message || 'Something went wrong. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const wrap = { maxWidth: 520, margin: '0 auto', padding: '1.5rem 1rem 3rem' };

  if (closed) {
    return (
      <div className="container" style={wrap}>
        <section className="card" style={{ padding: '1.25rem' }}>
          <h1 style={{ fontSize: '1.3rem', margin: '0 0 0.5rem' }}>Team roster</h1>
          <p style={{ margin: 0 }}>{error}</p>
        </section>
      </div>
    );
  }
  if (!data) return <div className="container" style={wrap}><p>Loading...</p></div>;

  const where = [data.event.date, data.event.course].filter(Boolean).join(' · ');
  return (
    <div className="container roster-fill" style={wrap}>
      <section className="card" style={{ padding: '1.25rem' }}>
        <div style={{ fontSize: '0.85rem', color: 'var(--slate-500)' }}>{data.event.name}{where ? ` · ${where}` : ''}</div>
        <h1 style={{ fontSize: '1.4rem', margin: '0.25rem 0 0.75rem' }}>{data.team_name}</h1>
        {saved ? (
          <div className="roster-saved" role="status" style={{ marginBottom: '1rem', color: 'var(--green-700)', fontWeight: 600 }}>
            Thanks, your team is set. You can come back to this link to fix a name before the round.
          </div>
        ) : (
          <p style={{ margin: '0 0 1rem', color: 'var(--slate-600)' }}>Type your players' names, then tap Save.</p>
        )}
        <form onSubmit={save}>
          {names.map((n, i) => (
            <label key={i} style={{ display: 'block', marginBottom: '0.6rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>Player {i + 1}</span>
              <input
                className="input"
                value={n}
                maxLength={60}
                autoComplete="off"
                onChange={(e) => { const next = [...names]; next[i] = e.target.value; setNames(next); setSaved(false); }}
                style={{ width: '100%' }}
              />
            </label>
          ))}
          {error && <div className="form-error" role="alert" style={{ color: 'var(--red-600, #dc2626)', margin: '0.5rem 0' }}>{error}</div>}
          <button type="submit" className="btn btn-primary" disabled={saving} style={{ width: '100%', marginTop: '0.5rem' }}>
            {saving ? 'Saving...' : 'Save'}
          </button>
          <AgreeLine className="muted roster-agree" />
        </form>
      </section>
    </div>
  );
}
