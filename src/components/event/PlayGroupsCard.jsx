import { publicOrigin } from '../../area.js';
import React, { useEffect, useState, useCallback } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../../api';

/* ── FL-50: playing groups inside one round ──
   A league round of 40 splits into foursomes. Each group scores on its own
   phone with its own link and sees only its own players; the leaderboard,
   games and season table stay one round. Single-scorer rounds only. */
export default function PlayGroupsCard({ eventId, event, teams, showToast }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState(4);
  const [qrFor, setQrFor] = useState(null);
  const origin = publicOrigin();

  const load = useCallback(async () => {
    try { setData(await api.getPlayGroups(eventId)); setError(''); }
    catch (e) { setError(e.message); setData(null); }
  }, [eventId]);

  // Reload when the roster changes, so new players show as not in a group.
  useEffect(() => { load(); }, [load, (teams || []).length]);

  const run = async (fn, okMsg) => {
    setBusy(true); setError('');
    try { const res = await fn(); if (res && res.groups) setData((d) => ({ ...(d || {}), ...res })); else await load(); if (okMsg) showToast?.(okMsg); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const hasTeeTimes = (teams || []).some((t) => t.tee_time);
  const groups = data?.groups || [];
  const copy = (text, msg) => { navigator.clipboard.writeText(text).then(() => showToast?.(msg)).catch(() => window.prompt('Copy this', text)); };
  const allLinks = () => groups.map((g) => `${g.label}: ${origin}${g.scorer_url}`).join('\n');

  // Move one player: send every assignment with that player's new group.
  const move = (teamId, label) => {
    const assignments = [];
    for (const g of groups) for (const id of g.team_ids) assignments.push({ team_id: id, label: id === teamId ? label : g.label });
    for (const u of data?.unassigned || []) if (u.id === teamId) assignments.push({ team_id: u.id, label });
    return run(() => api.setPlayGroups(eventId, { assignments }), 'Moved.');
  };

  const teamName = (id) => (teams || []).find((t) => t.id === id)?.team_name || 'Player';

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2 style={{ margin: 0 }}>🧑‍🤝‍🧑 Groups</h2>
      <p className="muted" style={{ margin: '0.25rem 0 0.75rem' }}>
        Split this round into groups. Each group scores on its own phone with its own link and sees only its own players. The leaderboard, games and season table stay one round.
      </p>
      {error && <p className="season-error">{error}</p>}
      {!data && !error && <p className="muted">Loading...</p>}
      {data?.locked && <p className="muted">🔒 {data.note}</p>}
      {data && !data.locked && data.note && <p className="muted">{data.note}</p>}

      {data && data.can_change && (
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
          <label className="muted">Players per group{' '}
            <select value={size} onChange={(e) => setSize(Number(e.target.value))} disabled={busy}>
              {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button className="btn btn-primary btn-sm" disabled={busy || (teams || []).length < 2}
            onClick={() => {
              if (groups.length && !window.confirm('Split again? Every group gets a new link and the old group links stop working.')) return;
              run(() => api.setPlayGroups(eventId, { mode: 'auto', size, order: hasTeeTimes ? 'tee_time' : 'entry' }), 'Groups ready.');
            }}>
            {groups.length ? 'Split again' : 'Split into groups'}
          </button>
          {groups.length > 0 && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => copy(allLinks(), 'All group links copied.')}>Copy all links</button>}
          {groups.length > 0 && (
            <button className="btn btn-danger btn-sm" disabled={busy}
              onClick={() => { if (window.confirm('Turn off groups? The group links stop working; the main scorer link keeps working.')) run(() => api.clearPlayGroups(eventId), 'Groups turned off.'); }}>
              Turn off groups
            </button>
          )}
        </div>
      )}

      {groups.map((g) => (
        <div key={g.id} className="season-league-row" style={{ alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 14rem' }}>
            <strong>{g.label}</strong> <span className="muted">· {g.team_ids.length} {g.team_ids.length === 1 ? 'player' : 'players'}</span>
            <div>
              {g.team_ids.map((id) => (
                <div key={id} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: '0.9rem' }}>
                  <span>{teamName(id)}</span>
                  {data.can_change && groups.length > 1 && (
                    <select aria-label={`Move ${teamName(id)}`} value={g.label} disabled={busy} onChange={(e) => move(id, e.target.value)}>
                      {groups.map((o) => <option key={o.id} value={o.label}>{o.label}</option>)}
                    </select>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
            <button className="copy-btn" onClick={() => copy(`${origin}${g.scorer_url}`, `${g.label} link copied.`)}>Copy link</button>
            <button className="copy-btn" onClick={() => setQrFor(qrFor === g.id ? null : g.id)}>{qrFor === g.id ? 'Hide QR' : 'QR'}</button>
            {event.status !== 'completed' && (
              <button className="copy-btn" disabled={busy}
                onClick={() => { if (window.confirm(`New link for ${g.label}? Its old link stops working.`)) run(() => api.regenPlayGroup(eventId, g.id), `${g.label} has a new link.`); }}>
                New link
              </button>
            )}
          </div>
          {qrFor === g.id && (
            <div style={{ flexBasis: '100%', textAlign: 'center' }}>
              <QRCodeSVG value={`${origin}${g.scorer_url}`} size={180} level="M" includeMargin />
              <div className="muted">{g.label}: scan to score</div>
            </div>
          )}
        </div>
      ))}

      {(data?.unassigned || []).length > 0 && (
        <div style={{ marginTop: '0.75rem' }}>
          <strong>Not in a group yet</strong>
          {data.unassigned.map((u) => (
            <div key={u.id} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', fontSize: '0.9rem' }}>
              <span>{u.name}</span>
              {data.can_change && (
                <select aria-label={`Put ${u.name} in a group`} value="" disabled={busy} onChange={(e) => e.target.value && move(u.id, e.target.value)}>
                  <option value="">Pick a group</option>
                  {groups.map((o) => <option key={o.id} value={o.label}>{o.label}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
