// FL-6: links for teams that are missing player names. The organizer copies
// them and sends them however they like; Fairways Live sends nothing.
import { publicOrigin } from '../area.js';
import React, { useState } from 'react';
import { api } from '../api';
import { rosterUrl, teamNames, missingNames, hasScores, copyAllText } from '../lib/roster';

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { window.prompt('Copy this', text); return false; }
}

export default function RosterLinks({ eventId, event, teams, onUpdate, showToast, onFail }) {
  const [busy, setBusy] = useState(false);
  if (!event || event.status === 'completed') return null;
  const origin = publicOrigin();
  const shown = teams.filter((t) => t.roster_token || (missingNames(event, t) && !hasScores(t)));
  const toMake = teams.filter((t) => !t.roster_token && missingNames(event, t) && !hasScores(t));
  const withLinks = teams.filter((t) => t.roster_token && missingNames(event, t));
  if (shown.length === 0) return null;
  const size = Number(event.team_size) || null;

  const run = async (fn, done) => {
    setBusy(true);
    try { await fn(); if (done) showToast?.(done); await onUpdate?.(); }
    catch (e) { if (e?.planLimit && onFail) onFail(e); else showToast?.(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };

  return (
    <div className="roster-links" style={{ border: '1px solid var(--slate-200, #e2e8f0)', borderRadius: 8, padding: '0.75rem', marginBottom: '1rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <strong>📝 Roster links</strong>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {toMake.length > 0 && (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy}
              onClick={() => run(() => api.makeRosterLinks(eventId), 'Links made')}>
              Make links for incomplete teams ({toMake.length})
            </button>
          )}
          {withLinks.length > 1 && (
            <button type="button" className="btn btn-secondary btn-sm"
              onClick={async () => { if (await copyText(copyAllText(origin, withLinks))) showToast?.('All links copied'); }}>
              Copy all
            </button>
          )}
        </div>
      </div>
      <p style={{ fontSize: '0.8rem', color: 'var(--slate-500)', margin: '0.4rem 0 0.6rem' }}>
        Send a team its link and the captain types the player names. Links only fill in names, never scores, and close once the team starts scoring.
      </p>
      {shown.map((t) => {
        const have = teamNames(t).length;
        const url = t.roster_token ? rosterUrl(origin, t.roster_token) : null;
        return (
          <div key={t.id} className="roster-link-row" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', padding: '0.35rem 0', borderTop: '1px solid var(--slate-100, #f1f5f9)' }}>
            <span style={{ fontWeight: 600 }}>{t.team_name}</span>
            <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>{size ? `${have} of ${size} names` : `${have} names`}</span>
            {missingNames(event, t) && <span className="tag" style={{ fontSize: '0.7rem', background: '#fef3c7', color: '#92400e', borderRadius: 4, padding: '0.1rem 0.4rem' }}>Missing names</span>}
            {hasScores(t) && t.roster_token && <span style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>closed, scoring started</span>}
            <span style={{ flex: 1 }} />
            {url ? (
              <>
                <button type="button" className="btn btn-secondary btn-sm" onClick={async () => { if (await copyText(url)) showToast?.('Link copied'); }}>Copy</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                  onClick={() => window.confirm('Make a new link? The old one will stop working.') && run(() => api.makeRosterLink(eventId, t.id), 'New link made')}>New link</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                  onClick={() => run(() => api.stopRosterLink(eventId, t.id), 'Link turned off')}>Turn off</button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
                onClick={() => run(() => api.makeRosterLink(eventId, t.id), 'Link made')}>Roster link</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
