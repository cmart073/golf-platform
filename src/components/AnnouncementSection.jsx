// Admin "Announcement" card (FL-7): post or clear a short note that shows on
// every team's scoring screen, the leaderboard and TV mode.
import React, { useEffect, useState } from 'react';
import { api } from '../api';

const MAX = 200;

export default function AnnouncementSection({ eventId, announcement, updatedAt, onUpdate }) {
  const [text, setText] = useState(announcement || '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => { setText(announcement || ''); }, [announcement]);

  const save = async (value) => {
    setBusy(true); setMsg('');
    try {
      await api.setAnnouncement(eventId, value);
      setMsg(value ? 'Posted. Phones show it within a minute.' : 'Cleared.');
      if (onUpdate) await onUpdate();
    } catch (e) {
      setMsg(e.message || 'Could not save the note.');
    } finally { setBusy(false); }
  };

  const since = updatedAt ? new Date(updatedAt) : null;

  return (
    <div className="card god-card announcement-card" style={{ marginBottom: '1.5rem' }}>
      <h2>📣 Announcement</h2>
      <p style={{ margin: '0 0 0.75rem', color: 'var(--slate-600)', fontSize: '0.9rem' }}>
        A short note for everyone, like "Lunch at the turn". It shows at the top of every team's scoring screen,
        the leaderboard and TV mode. Phones pick it up within a minute.
      </p>
      <textarea
        className="announcement-input"
        rows={2}
        maxLength={MAX}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Shotgun moved to 1:15"
        aria-label="Announcement text"
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
        <button type="button" className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => save(text)}>Post</button>
        {announcement && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save('')}>Clear</button>
        )}
        <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>{text.length}/{MAX}</span>
      </div>
      {announcement && since && !Number.isNaN(since.getTime()) && (
        <div style={{ fontSize: '0.8rem', color: 'var(--slate-500)', marginTop: '0.5rem' }}>
          Showing since {since.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </div>
      )}
      {msg && <div style={{ fontSize: '0.85rem', marginTop: '0.5rem' }} role="status">{msg}</div>}
    </div>
  );
}
