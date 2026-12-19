import React from 'react';
import { api } from '../../api';
import { TeeTimeEditor } from '../DayOfCard';
import PlanLimitNote from '../PlanLimitNote.jsx';

/* ── Event controls: status, leaderboard toggle, go-live checklist, links (FL-11 move) ── */
export default function EventControlsCard({ eventId, event, readiness, readyErrors, lbVisible, publicBase, origin, onUpdate, showToast }) {
  const [limitError, setLimitError] = React.useState(null); // FL-56
  const handleStatusChange = async (status, problems = 0) => {
    const confirm_msg = status === 'live' && problems > 0
      ? `The checklist shows ${problems} problem${problems > 1 ? 's' : ''}. Open scoring anyway?`
      : status === 'completed'
      ? 'Lock & complete this event? Teams will no longer be able to edit scores.'
      : status === 'live'
      ? 'Set event to LIVE? Teams will be able to enter scores.'
      : null;
    if (confirm_msg && !window.confirm(confirm_msg)) return;
    setLimitError(null);
    try {
      await api.updateStatus(eventId, status);
      showToast(`Event → ${status.toUpperCase()}`);
      onUpdate();
    } catch (e) {
      if (e.planLimit) setLimitError(e);
      else showToast('Error: ' + e.message);
    }
  };

  const handleLeaderboardToggle = async (visible) => {
    try {
      await api.setLeaderboardVisibility(eventId, visible);
      showToast(visible ? 'Leaderboard visible' : 'Leaderboard hidden');
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  const handleNameDisplay = async (value) => {
    try {
      await api.setNameDisplay(eventId, value);
      showToast(value === 'short' ? 'Public pages show first name + last initial' : 'Public pages show full names');
      onUpdate();
    } catch (e) { showToast('Error: ' + e.message); }
  };

  return (
    <div className="card god-card" style={{ marginBottom: '1.5rem' }}>
      <h2>⚡ Event Controls</h2>
      <PlanLimitNote error={limitError} orgId={event?.org_id || null} orgName={event?.org_name || ''} className="plan-limit-note" style={{ background: 'var(--red-50, #fef2f2)', color: 'var(--red-700, #b91c1c)', border: '1px solid var(--red-200, #fecaca)', borderRadius: 8, padding: '0.6rem 0.8rem', marginBottom: '1rem', fontSize: '0.9rem' }} />
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        {event.status === 'draft' && (
          <button className="btn btn-primary" onClick={() => handleStatusChange('live', readyErrors.length)}>▶ Open scoring (go live)</button>
        )}
        {event.status === 'live' && (
          <button className="btn btn-danger" onClick={() => handleStatusChange('completed')}>🔒 Lock & Complete</button>
        )}
        {event.status === 'completed' && (
          <button className="btn btn-secondary" onClick={() => handleStatusChange('live')}>↩ Reopen Event</button>
        )}
        <div style={{ borderLeft: '1px solid var(--slate-200)', margin: '0 0.25rem' }} />
        {lbVisible ? (
          <button className="btn btn-secondary" onClick={() => handleLeaderboardToggle(false)}>🙈 Hide Leaderboard</button>
        ) : (
          <button className="btn btn-primary" onClick={() => handleLeaderboardToggle(true)}>👁 Show Leaderboard</button>
        )}
      </div>

      {/* FL-22: optional start time shown on the players' day-of card (outings with tee-time starts use each team's own time) */}
      {event.status !== 'completed' && (
        <TeeTimeEditor
          value={event.start_time || ''}
          onSave={async (t) => { await api.patchEvent(eventId, { start_time: t }); showToast(t ? 'Start time saved' : 'Start time cleared'); onUpdate(); }}
        />
      )}

      {/* FL-30: how names show on public pages */}
      <div className="god-name-display" style={{ marginBottom: '1rem', fontSize: '0.9rem' }}>
        <label>
          Show player names as{' '}
          <select value={event.name_display === 'short' ? 'short' : 'full'} onChange={(e) => handleNameDisplay(e.target.value)} aria-label="Show player names as">
            <option value="full">Full name</option>
            <option value="short">First name + last initial</option>
          </select>
        </label>
        <div className="muted" style={{ fontSize: '0.8rem', marginTop: '0.25rem' }}>
          Shortened names show on the leaderboard, TV, results and embed. It shortens every name, team names too. Free rounds always use first name + last initial.
        </div>
      </div>

      {event.status === 'draft' && (
        <div className={`wiz-issues ${readyErrors.length ? 'err' : readiness.warnings.length ? 'warn' : 'ok'}`} style={{ marginBottom: '1rem' }}>
          <strong>{readyErrors.length ? 'Before you go live' : 'Ready to go live'}</strong>
          {readyErrors.length === 0 && readiness.warnings.length === 0 && <div>Teams, games and scorecard check out.</div>}
          {(readyErrors.length > 0 || readiness.warnings.length > 0) && (
            <ul>
              {readyErrors.map((e, i) => <li key={`e${i}`}>{e.message}</li>)}
              {readiness.warnings.map((w, i) => <li key={`w${i}`} style={{ opacity: 0.85 }}>{w.message}</li>)}
            </ul>
          )}
        </div>
      )}

      {/* Public Links */}
      {publicBase && (
        <div className="god-public-links">
          <div className="god-public-links-label">PUBLIC LINKS</div>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', fontSize: '0.85rem' }}>
            <a href={`${publicBase}/leaderboard`} target="_blank" rel="noopener">📊 Leaderboard</a>
            <a href={`${publicBase}/tv`} target="_blank" rel="noopener">📺 TV Mode</a>
          </div>
        </div>
      )}

      {event.scorer_token && (
        <div className="god-scorer-link">
          <div className="god-public-links-label">🎮 MATCH SCORER LINK</div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <a href={`${origin}/match/${event.scorer_token}`} target="_blank" rel="noopener" style={{ fontSize: '0.85rem', fontWeight: 600 }}>
              📱 Open Match Scorer
            </a>
            <code style={{ fontSize: '0.7rem', color: 'var(--slate-500)', background: 'var(--slate-100)', padding: '0.2rem 0.5rem', borderRadius: 4 }}>
              {event.scorer_token.slice(0, 8)}...
            </code>
            <button className="copy-btn" onClick={() => { navigator.clipboard.writeText(`${origin}/match/${event.scorer_token}`); showToast('Scorer link copied!'); }}>
              Copy
            </button>
            <button
              className="copy-btn"
              onClick={async () => {
                if (!confirm('Regenerate the scorer link? The current link will stop working immediately.')) return;
                try {
                  await api.regenScorerToken(eventId);
                  showToast('Scorer token regenerated');
                  onUpdate();
                } catch (e) { showToast('Error: ' + e.message); }
              }}
              title="Issue a new scorer link"
            >
              ↻ New
            </button>
          </div>
          {event.token_expires_at && (
            <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: new Date(event.token_expires_at) < new Date() ? 'var(--red-600)' : 'var(--slate-500)' }}>
              {new Date(event.token_expires_at) < new Date() ? '⚠ Expired ' : 'Expires '}
              {new Date(event.token_expires_at).toLocaleString()}
              {' · '}policy: <code>{event.token_policy || 'never'}</code>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
